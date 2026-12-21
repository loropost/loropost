import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { authenticate, grant } from "../../packages/core/security";
import { simulated } from "../../packages/providers/simulated";
import { drain } from "../../apps/worker/queue";
import type { Post } from "../../packages/contracts/index";
after(closeDb);

async function prepare(context: Awaited<ReturnType<typeof fixture>>, accountIds: string[]) {
  const { actor, brandId } = context;
  const draft = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: {
      text: "Recover only the requested destination",
      targets: accountIds.map((accountId) => ({ accountId })),
    },
  });
  const piece = { brandId, postId: draft.postId, revision: 1 };
  await execute(actor, "publish_now", { ...piece, requestId: randomUUID() });
  return {
    piece,
    get: (): Promise<Post> => execute(actor, "get_post", { brandId, postId: draft.postId }),
    retry: (accountId: string, user = actor) =>
      execute(user, "retry_failed_targets", {
        ...piece,
        requestId: randomUUID(),
        accountIds: [accountId],
      }),
  };
}

test("automatic backoff cannot renew the time the owner approved", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { workspaceId, addAccount } = context;
  const plan = await prepare(context, [await addAccount()]);
  const first = new Date(Date.now() + 500);
  const send = t.mock.method(simulated, "send", async () => ({
    state: "retry",
    reason: "rate_limited",
    waitSeconds: 7200,
  }));
  assert.equal(await drain(1, { workspaceId, now: first }), 1);
  assert.equal((await plan.get()).targets[0].state, "queued");
  assert.equal(await drain(1, { workspaceId, now: new Date(first.valueOf() + 7201000) }), 1);
  const target = (await plan.get()).targets[0];
  assert.equal(target.errorCode, "too_late");
  assert.equal(target.state, "action_required");
  assert.equal(target.attempt, 1);
  assert.equal(send.mock.calls.length, 1);
});

test("an explicit retry gets a fresh start time without changing the historical post time", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { workspaceId, addAccount } = context;
  const accountId = await addAccount("fail_once");
  const plan = await prepare(context, [accountId]);
  await drain(1, { workspaceId, now: new Date(Date.now() + 1000) });
  assert.equal((await plan.get()).state, "failed");
  const past = new Date(Date.now() - 86400000);
  await pool().query("UPDATE posts SET scheduled_at=$2 WHERE id=$1", [plan.piece.postId, past]);
  await pool().query("UPDATE approvals SET scheduled_at=$2 WHERE post_id=$1", [
    plan.piece.postId,
    past,
  ]);
  await plan.retry(accountId);
  await drain(1, { workspaceId, now: new Date(Date.now() + 1000) });
  const result = await plan.get();
  assert.equal(new Date(result.scheduledAt!).getTime(), past.getTime());
  assert.equal(result.targets[0].state, "published");
  assert.equal(result.targets[0].attempt, 2);
});

test("revoking a retry-only key preserves the other destinations of an owner-approved post", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { workspaceId, brandId, actor, addAccount } = context;
  const accounts = await Promise.all([
    addAccount(),
    addAccount("fail_once"),
    addAccount("fail_once", "facebook"),
  ]);
  const plan = await prepare(context, accounts);
  const options = { workspaceId, now: new Date(Date.now() + 5000) };
  assert.equal(await drain(2, options), 3);
  const issued = await grant(pool(), actor, {
    kind: "token",
    brandId,
    label: "Recovery",
    audience: "mcp",
    scopes: ["publish"],
    seconds: 600,
  });
  const agent = await authenticate(issued.token, "mcp");
  await plan.retry(accounts[1], agent);
  await plan.retry(accounts[2]);
  const grants = await execute(actor, "list_access", {});
  assert.equal(grants.items.find((row: { id: string }) => row.id === issued.id).pending, 1);
  await execute(actor, "revoke_access", { grantId: issued.id, requestId: randomUUID() });
  assert.equal(await drain(2, options), 1);
  const targets = (await plan.get()).targets;
  const ordered = accounts.map((id) => targets.find((target) => target.accountId === id)!);
  assert.deepEqual(
    ordered.map((target) => target.state),
    ["published", "cancelled", "published"],
  );
  assert.deepEqual(
    ordered.map((target) => target.attempt),
    [1, 1, 2],
  );
  assert.equal(ordered[1].errorCode, "approval_revoked");
  const receipts = await pool().query(
    "SELECT count(*)::int AS receipts,sum(requests)::int AS sends FROM simulation_receipts WHERE target_id=ANY($1)",
    [ordered.map((t) => t.id)],
  );
  assert.deepEqual(receipts.rows[0], { receipts: 2, sends: 2 });
});
