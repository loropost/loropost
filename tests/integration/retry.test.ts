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

test("a request to retry now cannot inherit an expired native time or a previous polling budget", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const account = await room.addAccount();
  const plan = await prepare(room, [account]);
  await pool().query(
    "UPDATE post_targets SET state='failed',attempt=1,polls=240,native_at=now()-interval '1 hour' WHERE post_id=$1",
    [plan.piece.postId],
  );
  await plan.retry(account);
  const target = (
    await pool().query("SELECT native_at,polls,attempt FROM post_targets WHERE post_id=$1", [
      plan.piece.postId,
    ])
  ).rows[0];
  assert.deepEqual(target, { native_at: null, polls: 0, attempt: 1 });
  await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 2000) });
  assert.equal((await plan.get()).state, "published");
});

test("a never-started approval can be withdrawn after the time window closes", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const plan = await prepare(room, [await room.addAccount()]);
  await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 86400000) });
  assert.equal((await plan.get()).targets[0].errorCode, "too_late");
  await execute(room.actor, "cancel_schedule", { ...plan.piece, requestId: randomUUID() });
  assert.equal((await plan.get()).status, "cancelled");
});

test("losing approval during a first comment preserves a durable receipt and stops all further requests", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const plan = await prepare(room, [await room.addAccount()]);
  t.mock.method(
    simulated,
    "send",
    async (task: import("../../packages/providers/delivery").Delivery) => {
      await task.save({
        step: "commenting",
        remoteId: "already-live",
        url: "https://example.org/post",
      });
      await pool().query("UPDATE approvals SET invalidated_at=now() WHERE post_id=$1", [
        plan.piece.postId,
      ]);
      await task.check("read");
      throw new Error("should fail");
    },
  );
  const calls = t.mock.method(simulated, "reconcile", async () => ({
    state: "uncertain",
    reason: "no_receipt",
  }));
  await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 1000) });
  const target = (await plan.get()).targets[0];
  assert.equal(target.remoteId, "already-live");
  assert.equal(target.state, "published");
  assert.equal(target.errorCode, "comment_unconfirmed");
  assert.equal(calls.mock.calls.length, 0);
});

test("a serialization failure while recording a receipt retries only the local commit", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const plan = await prepare(room, [await room.addAccount()]);
  // Sequences survive rollbacks, so fail exactly once after the provider has replied.
  await pool().query(`CREATE SEQUENCE receipt_retries;
    CREATE FUNCTION fail_first_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF nextval('receipt_retries')=1 THEN
        RAISE EXCEPTION 'concurrent update' USING ERRCODE='40001';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER fault_in_receipt BEFORE UPDATE ON post_targets
      FOR EACH ROW WHEN(NEW.state='published' AND OLD.state='sending')
      EXECUTE FUNCTION fail_first_receipt()`);
  t.after(async () => {
    await pool().query(
      "DROP TRIGGER fault_in_receipt ON post_targets; DROP FUNCTION fail_first_receipt(); DROP SEQUENCE receipt_retries",
    );
  });
  assert.equal(await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 1000) }), 1);
  const post = await plan.get();
  assert.equal(post.targets[0].state, "published");
  const calls = await pool().query("SELECT requests FROM simulation_receipts WHERE target_id=$1", [
    post.targets[0].id,
  ]);
  assert.equal(calls.rows[0].requests, 1);
});

test("a late conflicting result never replaces an already persisted public receipt", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const plan = await prepare(room, [await room.addAccount()]);
  t.mock.method(
    simulated,
    "send",
    async (task: import("../../packages/providers/delivery").Delivery) => {
      await task.save({ step: "commenting", remoteId: "original" });
      return { state: "published", remoteId: "other" };
    },
  );
  await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 1000) });
  const target = (await plan.get()).targets[0];
  assert.equal(target.remoteId, "original");
  assert.equal(target.errorCode, "receipt_conflict");
});

test("a missing or unreadable comment checkpoint never erases a known live receipt or repeats a send", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const account = await room.addAccount();
  const send = t.mock.method(simulated, "send", async () => {
    throw new Error("unexpected send");
  });
  const lookup = t.mock.method(simulated, "reconcile", async () => {
    throw new Error("unexpected lookup");
  });
  for (const [state, progress] of [
    ["sending", null],
    ["processing", "broken"],
  ] as const) {
    const plan = await prepare(room, [account]);
    const id = randomUUID();
    await pool().query(
      "UPDATE post_targets SET state=$2,attempt=1,checkpoint=$3,remote_id=$4,remote_url='https://example.org/live',published_at=now() WHERE post_id=$1",
      [plan.piece.postId, state, progress, id],
    );
    await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 1000) });
    const target = (await plan.get()).targets[0];
    assert.equal(target.remoteId, id);
    assert.equal(target.state, "published");
    assert.equal(target.errorCode, "comment_unconfirmed");
  }
  assert.equal(send.mock.calls.length, 0);
  assert.equal(lookup.mock.calls.length, 0);
});

test("disconnecting an account settles only its active attempts and preserves a pending comment as published", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const account = await room.addAccount();
  const plan = await prepare(room, [account]);
  t.mock.method(
    simulated,
    "send",
    async (task: import("../../packages/providers/delivery").Delivery) => {
      await task.save({ step: "commenting", remoteId: "known" });
      await execute(room.actor, "disconnect_account", {
        brandId: room.brandId,
        accountId: account,
        requestId: randomUUID(),
      });
      return { state: "published", remoteId: "known" };
    },
  );
  await drain(1, { workspaceId: room.workspaceId, now: new Date(Date.now() + 1000) });
  const target = (await plan.get()).targets[0];
  assert.equal(target.state, "published");
  assert.equal(target.remoteId, null);
  assert.equal(
    (
      await pool().query("SELECT 1 FROM delivery_attempts WHERE target_id=$1 AND finished_at IS NULL", [
        target.id,
      ])
    ).rowCount,
    0,
  );
  assert.equal(target.attempts?.[0].outcome, "published");
});
