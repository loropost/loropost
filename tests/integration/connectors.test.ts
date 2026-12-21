import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { fixture } from "./fixture";
import { first, pool, closeDb } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { nonce, unseal } from "../../packages/core/security";
import { startConnection, callback, selectConnection } from "../../packages/providers/accounts";
import { accessToken } from "../../packages/providers/tokens";
import { live } from "../../packages/providers/live";
import { receiveEvent } from "../../packages/providers/webhooks";
import { deliverOne } from "../../apps/worker/queue";
after(closeDb);
test("OAuth state is single use, encrypted refreshes serialize and disconnect removes remote data", async (t) => {
  const context = await fixture();
  const oldEnv = { ...process.env },
    fetchOriginal = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = fetchOriginal;
    process.env = oldEnv;
    await context.dispose();
  });
  const token = nonce(),
    newToken = nonce(),
    appSecret = nonce();
  Object.assign(process.env, {
    LIVE_PROVIDERS: "facebook,instagram",
    FACEBOOK_CLIENT_ID: "example",
    FACEBOOK_CLIENT_SECRET: appSecret,
    INSTAGRAM_CLIENT_ID: "example",
    INSTAGRAM_CLIENT_SECRET: appSecret,
  });
  const { actor, workspaceId } = context;
  const brandId = (
    await execute(actor, "create_brand", {
      requestId: randomUUID(),
      name: "Provider fixture",
      timezone: "UTC",
      simulated: false,
    })
  ).id;
  const start = await startConnection(actor, { brandId, network: "instagram" });
  const state = new URL(start.url).searchParams.get("state")!;
  const params = new URLSearchParams({ code: nonce(), state });
  const routes: unknown[] = [
    { access_token: nonce() },
    { access_token: token, expires_in: 30 },
    { user_id: "account", username: "studio" },
    { access_token: newToken, expires_in: 5184000 },
  ];
  let calls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert(["graph.instagram.com", "api.instagram.com"].includes(url.hostname));
    calls++;
    assert(routes.length);
    return Response.json(routes.shift());
  };
  const pending = await callback(actor, "instagram", params);
  await assert.rejects(callback(actor, "instagram", params), /invalid_state/);
  assert.equal(calls, 3);
  const choices = await selectConnection(actor, { pending, brandId }, false);
  assert.deepEqual(choices, { items: [{ id: "account", name: "@studio" }] });
  const { accountId } = await selectConnection(actor, { pending, brandId, identity: "account" }, true);
  await assert.rejects(
    selectConnection(actor, { pending, brandId, identity: "account" }, true),
    /invalid_state/,
  );
  const stateRow = await first(
    pool(),
    "SELECT a.grant_id,g.credentials FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id WHERE a.id=$1",
    [accountId],
  );
  assert(stateRow && !stateRow.credentials.includes(token));
  const who = {
    network: "instagram" as const,
    grantId: stateRow.grant_id,
    brandId,
    workspaceId,
    accountId,
  };
  assert.deepEqual(await Promise.all([accessToken(who), accessToken(who)]), [newToken, newToken]);
  assert.equal(calls, 4);
  const updated = await first(pool(), "SELECT credentials FROM oauth_grants WHERE id=$1", [
    who.grantId,
  ]);
  assert.equal(unseal<{ token: string }>(updated!.credentials, "grant:" + who.grantId).token, newToken);
  const payload = Buffer.from(
    JSON.stringify({
      user_id: "account",
      issued_at: Math.floor(Date.now() / 1000),
      algorithm: "HMAC-SHA256",
    }),
  ).toString("base64url");
  const body =
    "signed_request=" +
    createHmac("sha256", appSecret).update(payload).digest("base64url") +
    "." +
    payload;
  await Promise.all([
    receiveEvent("instagram", body, new Headers()),
    receiveEvent("instagram", body, new Headers()),
  ]);
  const row = await first(pool(), "SELECT state,remote_id,grant_id FROM social_accounts WHERE id=$1", [
    accountId,
  ]);
  assert.equal(row?.state, "disconnected");
  assert.notEqual(row?.remote_id, "account");
  assert.equal(row?.grant_id, null);
  await assert.rejects(accessToken(who), /reconnect/);
});
test("a real adapter with mock transport checkpoints a page receipt without retrying its feed", async (t) => {
  const context = await fixture(),
    oldEnv = { ...process.env },
    fetchOriginal = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = fetchOriginal;
    process.env = oldEnv;
    await context.dispose();
  });
  const { actor, workspaceId } = context;
  Object.assign(process.env, {
    LIVE_PROVIDERS: "facebook",
    FACEBOOK_CLIENT_ID: "example",
    FACEBOOK_CLIENT_SECRET: nonce(),
  });
  const brandId = (
    await execute(actor, "create_brand", {
      requestId: randomUUID(),
      name: "Local transport",
      timezone: "UTC",
      simulated: false,
    })
  ).id;
  const start = await startConnection(actor, { brandId, network: "facebook" });
  const params = new URLSearchParams({
    code: nonce(),
    state: new URL(start.url).searchParams.get("state")!,
  });
  const routes = [
    { access_token: nonce() },
    { access_token: nonce() },
    { id: "owner" },
    {
      data: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"].map((permission) => ({
        permission,
        status: "granted",
      })),
    },
    { data: [{ id: "page", name: "Test page", access_token: nonce(), tasks: ["CREATE_CONTENT"] }] },
    { id: "receipt" },
    { id: "receipt", is_published: false },
    { id: "receipt", is_published: true },
    { id: "second" },
    { id: "second", is_published: false },
  ];
  let sent = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/feed")) sent++;
    if (url.pathname.endsWith("/second") && routes.length === 0)
      return Response.json({ error: { code: 190 } }, { status: 401 });
    assert(routes.length);
    return Response.json(routes.shift());
  };
  const pending = await callback(actor, "facebook", params);
  const { accountId } = await selectConnection(actor, { pending, brandId, identity: "page" }, true);
  const {
    items: [permissions],
  } = await execute(actor, "get_capabilities", { brandId, accountId });
  assert.equal(permissions.publishPermission, "granted");
  assert.equal(permissions.analyticsPermission, "missing");
  assert.equal(permissions.nativeSchedule, false);
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "test", targets: [{ accountId }] },
  });
  await execute(actor, "publish_now", { brandId, postId, revision: 1, requestId: randomUUID() });
  await deliverOne({ live, workspaceId });
  assert.equal((await execute(actor, "get_post", { postId, brandId })).state, "processing");
  await deliverOne({ live, workspaceId, now: new Date(Date.now() + 61000) });
  assert.equal((await execute(actor, "get_post", { postId, brandId })).state, "published");
  assert.equal(sent, 1);
  const second = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "One more", targets: [{ accountId }] },
  });
  const piece = { brandId, postId: second.postId, revision: 1 };
  await execute(actor, "publish_now", { ...piece, requestId: randomUUID() });
  await deliverOne({ live, workspaceId });
  await deliverOne({ live, workspaceId, now: new Date(Date.now() + 61000) });
  const uncertain = await execute(actor, "get_post", { postId: second.postId, brandId });
  assert.equal(uncertain.state, "uncertain");
  assert.equal(uncertain.targets[0].errorCode, "reconnect");
  assert.equal((await execute(actor, "list_accounts", { brandId })).items[0].state, "reconnect");
  const saved = await first(pool(), "SELECT checkpoint FROM post_targets WHERE id=$1", [
    uncertain.targets[0].id,
  ]);
  assert.ok(saved?.checkpoint);
  assert.equal(
    unseal<{ remoteId: string }>(saved!.checkpoint, "delivery:" + uncertain.targets[0].id).remoteId,
    "second",
  );
  await pool().query("UPDATE social_accounts SET state='active' WHERE id=$1", [accountId]);
  await assert.rejects(
    execute(actor, "retry_failed_targets", {
      ...piece,
      accountIds: [accountId],
      requestId: randomUUID(),
    }),
    /not_retryable/,
  );
  assert.equal(sent, 2);
  await execute(actor, "disconnect_account", { brandId, accountId, requestId: randomUUID() });
  const result = await execute(actor, "get_post_results", { postId, brandId });
  assert(!JSON.stringify(result).includes('"receipt"'));
});
