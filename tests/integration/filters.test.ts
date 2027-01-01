import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { grant, authenticate } from "../../packages/core/security";
import { drain } from "../../apps/worker/queue";
import type { Asset, Post } from "../../packages/contracts/index";
after(closeDb);

test("calendar search is literal and combines only visible posts and matching channel variants", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const { actor, brandId, addAccount } = f;
  const first = await addAccount(),
    second = await addAccount("success", "facebook");
  const create = (title: string, both = false) =>
    execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: {
        title,
        text: "Weekend at the lake",
        targets: [
          { accountId: first },
          ...(both ? [{ accountId: second, text: "Secret summer", title: "Palm 50%_off" }] : []),
        ],
      },
    });
  const one = await create("First 50%"),
    two = await create("Multi", true);
  const find = (
    args: Record<string, unknown>,
    user = actor,
  ): Promise<{ items: Post[]; hasMore: boolean }> =>
    execute(user, "get_calendar", { brandId, ...args });
  assert.equal((await find({ search: " first 50% " })).items[0].id, one.postId);
  assert.equal((await find({ search: "%_" })).items[0].id, two.postId);
  assert.equal((await find({ search: "%" })).items.length, 2);
  assert.equal((await find({ search: "%", accountId: first })).items.length, 1);
  assert.equal((await find({ search: "secret", network: "instagram" })).items.length, 0);
  assert.equal((await find({ search: "SECRET", network: "facebook", state: "draft" })).items.length, 1);
  assert.equal((await find({ search: "FACEBOOK success" })).items[0].id, two.postId);
  assert.equal((await find({ search: "' OR 1=1" })).items.length, 0);
  assert.equal((await find({ search: "weekend", limit: 1 })).hasMore, true);
  assert.equal((await find({ search: "weekend", limit: 1, offset: 1 })).hasMore, false);
  const key = await grant(pool(), actor, {
    kind: "token",
    brandId,
    label: "Limited",
    audience: "api",
    scopes: ["read"],
    accountIds: [first],
    seconds: 600,
  });
  const reader = await authenticate(key.token, "api");
  assert.equal((await find({ search: "weekend" }, reader)).items.length, 1);
  assert.equal((await find({ search: "Secret" }, reader)).items.length, 0);
  const date = new Date().toISOString();
  await assert.rejects(find({ from: date, to: date }), /invalid_range/);
  for (const search of [" ", "a".repeat(121), "a\0b"])
    await assert.rejects(find({ search }), /invalid_input/);
});

test("media search, format, verification state and size sorting are applied before pagination", async (t) => {
  const f = await fixture(),
    other = await fixture();
  t.after(f.dispose);
  t.after(other.dispose);
  const { actor, brandId } = f;
  for (const [name, mime, size, status] of [
    ["Palm_50%.jpeg", "image/jpeg", 100, "ready"],
    ["palm_video.mp4", "video/mp4", 200, "verifying"],
    ["Beach.png", "image/png", 300, "invalid"],
    ["Deleted.png", "image/png", 500, "deleted"],
  ]) {
    for (const context of [f, other])
      await pool().query(
        "INSERT INTO media_assets(workspace_id,brand_id,name,object_key,mime,size_bytes,status) VALUES($1,$2,$3,$4,$5,$6,$7)",
        [context.workspaceId, context.brandId, name, randomUUID(), mime, size, status],
      );
  }
  const list = (args: Record<string, unknown>): Promise<{ items: Asset[]; hasMore: boolean }> =>
    execute(actor, "list_media", { brandId, ...args });
  assert.deepEqual(
    (await list({ order: "largest" })).items.map((item) => item.size),
    [300, 200, 100],
  );
  assert.equal((await list({ search: "%", format: "image" })).items.length, 1);
  assert.equal((await list({ format: "video", status: "ready" })).items.length, 0);
  assert.equal((await list({ status: "invalid" })).items[0].name, "Beach.png");
  const page = await list({ search: "PALM", order: "oldest", limit: 1 });
  assert.equal(page.items[0].name, "Palm_50%.jpeg");
  assert(page.hasMore);
  const second = await list({ search: "Palm", order: "oldest", limit: 1, offset: 1 });
  assert.equal(second.items[0].name, "palm_video.mp4");
  assert(!second.hasMore);
  await assert.rejects(list({ order: "invalid" }), /invalid_input/);
});

test("readiness separates heartbeat, worker capabilities and paused accounts without sending", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const { actor, brandId, workspaceId } = f;
  const accountId = await f.addAccount(),
    worker = randomUUID();
  t.after(async () => {
    await pool().query("DELETE FROM worker_heartbeats WHERE id=$1", [worker]);
  });
  await pool().query(
    "INSERT INTO worker_heartbeats(id,last_seen_at,version,delivery_enabled,demo_enabled) VALUES($1,now(),'test',false,true)",
    [worker],
  );
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Queue", targets: [{ accountId }] },
  });
  await execute(actor, "publish_now", { brandId, postId, revision: 1, requestId: randomUUID() });
  const status = async (enabled: boolean, blocked: number, reason?: string) => {
    const overview = await execute(actor, "get_overview", { brandId });
    assert.equal(overview.workerOnline, true);
    assert.equal(overview.deliveryEnabled, enabled);
    assert.equal(overview.blockedDeliveries, blocked);
    const results = await execute(actor, "get_calendar", {
      brandId,
      state: "blocked",
      search: "queue",
    });
    assert.equal(results.items.length, blocked);
    if (blocked) assert.equal(results.items[0].targets[0].blockedReason, reason);
  };
  await status(false, 1, "worker_unavailable");
  await pool().query("UPDATE worker_heartbeats SET delivery_enabled=true WHERE id=$1", [worker]);
  await status(true, 0);
  const lease = randomUUID();
  await pool().query(
    "UPDATE social_accounts SET sync_lease_id=$1,sync_lease_until=now()+interval '10 minutes' WHERE id=$2",
    [lease, accountId],
  );
  await execute(actor, "pause_account", { brandId, accountId, paused: false, requestId: randomUUID() });
  assert.equal(
    (await pool().query("SELECT sync_lease_id FROM social_accounts WHERE id=$1", [accountId])).rows[0]
      .sync_lease_id,
    lease,
  );
  await execute(actor, "pause_account", { brandId, accountId, paused: true, requestId: randomUUID() });
  await status(true, 1, "account_paused");
  await execute(actor, "pause_account", { brandId, accountId, paused: false, requestId: randomUUID() });
  await execute(actor, "pause_workspace", { paused: true, requestId: randomUUID() });
  await status(true, 1, "workspace_paused");
  await execute(actor, "pause_workspace", { paused: false, requestId: randomUUID() });
  await pool().query("UPDATE worker_heartbeats SET demo_enabled=false WHERE id=$1", [worker]);
  await status(false, 1, "worker_unavailable");
  const previous = process.env.DEMO_ENABLED;
  try {
    process.env.DEMO_ENABLED = "false";
    assert.equal(await drain(1, { workspaceId, now: new Date(Date.now() + 1000) }), 0);
    assert.equal((await execute(actor, "get_post", { brandId, postId })).state, "queued");
  } finally {
    process.env.DEMO_ENABLED = previous;
  }
  await pool().query(
    "UPDATE worker_heartbeats SET last_seen_at=now()-interval '1 minute',demo_enabled=true WHERE id=$1",
    [worker],
  );
  const offline = await execute(actor, "get_overview", { brandId });
  assert.equal(offline.workerOnline, false);
  assert.equal(offline.deliveryEnabled, false);
  assert.equal(offline.blockedDeliveries, 1);
});
