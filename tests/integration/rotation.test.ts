import { test, after } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { first, pool, closeDb } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { nonce, seal, unseal, digest } from "../../packages/core/security";
after(closeDb);
test("key rotation preserves pending revocations and delivery checkpoints and waits for active sign-ins", async (t) => {
  const context = await fixture();
  const original = process.env.TOKEN_KEYS!;
  t.after(async () => {
    process.env.TOKEN_KEYS = original;
    await context.dispose();
  });
  const { actor, brandId, workspaceId } = context;
  const accountId = await context.addAccount();
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "test", targets: [{ accountId }] },
  });
  const targetId = (await first(pool(), "SELECT id FROM post_targets WHERE post_id=$1", [postId]))!.id;
  const grantId = randomUUID(),
    credentials = { token: nonce() },
    checkpoint = { step: "processing", id: nonce() };
  await pool().query(
    "INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes) VALUES($1,$2,$3,'youtube',$4,$5,'{}')",
    [grantId, workspaceId, brandId, randomUUID(), seal(credentials, "grant:" + grantId)],
  );
  await pool().query(
    "INSERT INTO pending_revocations(grant_id,provider,credentials) VALUES($1,'youtube',$2)",
    [grantId, seal(credentials, "revoke:" + grantId)],
  );
  await pool().query("UPDATE post_targets SET checkpoint=$2 WHERE id=$1", [
    targetId,
    seal(checkpoint, "delivery:" + targetId),
  ]);
  const seed = { base32: nonce() };
  await pool().query(
    "INSERT INTO authenticators(user_id,secret,last_counter,recovery_hashes) VALUES ($1,$2,100,'{}')",
    [actor.userId, seal(seed, "authenticator:" + actor.userId)],
  );
  const hook = await execute(actor, "create_webhook", {
    brandId,
    name: "Team",
    url: "https://hooks.loropost.com/team",
    events: ["delivery.failed"],
  });
  const id = digest(nonce());
  await pool().query(
    "INSERT INTO auth_flows(digest,workspace_id,user_id,purpose,data,expires_at) VALUES($1,$2,$3,'selection',$4,now()+interval '10 minutes')",
    [id, workspaceId, actor.userId, { sealed: seal({ pending: true }, "flow:" + id) }],
  );
  const next = "2:" + nonce();
  process.env.TOKEN_KEYS = next + "," + original;
  const rotate = () =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/rotate.ts"], { encoding: "utf8" });
  const firstRun = rotate();
  assert.equal(firstRun.status, 2, firstRun.stderr);
  assert(!firstRun.stdout.includes(credentials.token));
  await pool().query("DELETE FROM auth_flows WHERE digest=$1", [id]);
  assert.equal(rotate().status, 0);
  process.env.TOKEN_KEYS = next;
  const row = await first(
    pool(),
    "SELECT g.credentials,r.credentials AS pending,t.checkpoint FROM oauth_grants g JOIN pending_revocations r ON r.grant_id=g.id JOIN post_targets t ON t.id=$2 WHERE g.id=$1",
    [grantId, targetId],
  );
  assert.deepEqual(unseal(row!.credentials, "grant:" + grantId), credentials);
  const factor = await first(pool(), "SELECT secret FROM authenticators WHERE user_id=$1", [
    actor.userId,
  ]);
  assert.match(factor!.secret, /^2\./);
  const webhook = await first(pool(), "SELECT endpoint FROM webhooks WHERE id=$1", [hook.id]);
  assert.deepEqual(unseal(webhook!.endpoint, "webhook:" + hook.id), {
    url: "https://hooks.loropost.com/team",
    secret: hook.secret,
  });
  assert.deepEqual(unseal(factor!.secret, "authenticator:" + actor.userId), seed);
  assert.deepEqual(unseal(row!.pending, "revoke:" + grantId), credentials);
  assert.deepEqual(unseal(row!.checkpoint, "delivery:" + targetId), checkpoint);
});
