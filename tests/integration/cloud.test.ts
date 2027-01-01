import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { pool, closeDb, first } from "../../packages/db/index";
import { signIn, authenticate, grant } from "../../packages/core/security";
import { execute } from "../../packages/core/operations";
import { monthOf, usageFor, inventory } from "../../packages/core/cloud/quotas";
import { drain } from "../../apps/worker/queue";
import { accountOverview, openWorkspace, team } from "../../packages/core/cloud/workspaces";
import { transaction } from "../../packages/db/index";
process.env.DEPLOYMENT_MODE = "cloud";
after(closeDb);

test("Cloud closes password setup and keeps disabled workspaces out of the web, API and worker", async (t) => {
  await assert.rejects(signIn({}, true), /not_found/);
  await assert.rejects(signIn({}, false), /not_found/);
  const space = await fixture(true),
    other = await fixture(true);
  t.after(space.dispose);
  t.after(other.dispose);
  const { actor, brandId, workspaceId } = space;
  const accountId = await space.addAccount();
  const machine = await grant(pool(), actor, {
    kind: "token",
    label: "test",
    scopes: ["read"],
    audience: "api",
    seconds: 3600,
    brandId,
  });
  const api = await authenticate(machine.token, "api");
  await assert.rejects(execute(actor, "list_accounts", { brandId: other.brandId }), /not_found/);
  await assert.rejects(execute(api, "list_accounts", { brandId: other.brandId }), /forbidden/);
  const draft = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "One publication", targets: [{ accountId }] },
  });
  const now = new Date(Date.now() + 300000);
  const input = {
    requestId: randomUUID(),
    brandId,
    postId: draft.postId,
    revision: 1,
    timezone: "UTC",
    at: now.toISOString(),
  };
  await execute(actor, "schedule_post", input);
  await execute(actor, "schedule_post", input);
  assert.equal((await usageFor(pool(), workspaceId, monthOf(now))).sends, 1);
  await pool().query(
    "UPDATE cloud_workspaces SET status='active',paid_until=now()-interval '1 second' WHERE workspace_id=$1",
    [workspaceId],
  );
  await assert.rejects(execute(actor, "schedule_post", input), /subscription_required/);
  await assert.rejects(execute(api, "list_brands", {}), /subscription_required/);
  assert.equal(await drain(1, { workspaceId, now }), 0);
  await pool().query("UPDATE cloud_workspaces SET status='internal' WHERE workspace_id=$1", [
    workspaceId,
  ]);
  assert.equal(await drain(2, { workspaceId, now }), 1);
  assert.equal((await usageFor(pool(), workspaceId, monthOf(now))).sends, 1);
  assert.equal((await usageFor(pool(), other.workspaceId, monthOf(now))).sends, 0);
});

test("monthly capacity survives simultaneous writes and a cancellation releases its exact reservation", async (t) => {
  const space = await fixture(true);
  t.after(space.dispose);
  const { actor, brandId, workspaceId } = space;
  const attempts = await Promise.allSettled(
    Array.from({ length: 8 }, (_, index) =>
      execute(actor, "create_brand", {
        requestId: randomUUID(),
        name: "Brand " + index,
        timezone: "UTC",
        simulated: true,
      }),
    ),
  );
  assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 4);
  for (const result of attempts)
    if (result.status === "rejected") assert.match(result.reason.message, /brands_quota/);
  assert.equal((await inventory(pool(), workspaceId)).brands, 5);
  const accountId = await space.addAccount();
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Busy", targets: [{ accountId }] },
  });
  const at = new Date(Date.now() + 900000);
  const usage = () => usageFor(pool(), workspaceId, monthOf(at));
  await pool().query(
    "INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes) SELECT $1,gen_random_uuid(),$2,'delivery',0 FROM generate_series(1,1000)",
    [workspaceId, monthOf(at)],
  );
  const input = {
    requestId: randomUUID(),
    brandId,
    postId,
    revision: 1,
    timezone: "UTC",
    at: at.toISOString(),
  };
  await assert.rejects(execute(actor, "schedule_post", input), /send_quota/);
  assert.equal(
    (await first(pool(), "SELECT status FROM posts WHERE id=$1", [postId]))?.status,
    "draft",
  );
  await pool().query("DELETE FROM cloud_usage WHERE workspace_id=$1", [workspaceId]);
  await execute(actor, "schedule_post", input);
  assert.equal((await usage()).sends, 1);
  await execute(actor, "cancel_schedule", { brandId, postId, revision: 1, requestId: randomUUID() });
  assert.equal((await usage()).sends, 0);
});

test("a trial has one reservation allowance across calendar months and upgrades only after payment", async (t) => {
  const space = await fixture(true);
  t.after(space.dispose);
  const { actor, brandId, workspaceId } = space;
  const accountId = await space.addAccount();
  await pool().query(
    "UPDATE cloud_workspaces SET plan='agency',status='trialing',paid_until=now()+interval '3 days' WHERE workspace_id=$1",
    [workspaceId],
  );
  const extra = { requestId: randomUUID(), name: "Other", timezone: "UTC", simulated: true };
  await assert.rejects(execute(actor, "create_brand", extra), /brands_quota/);
  const post = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "One allowance", targets: [{ accountId }] },
  });
  const at = new Date(Date.now() + 3600000);
  await pool().query(
    "INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes) SELECT $1,gen_random_uuid(),($2::date+interval '1 month')::date,'delivery',0 FROM generate_series(1,10)",
    [workspaceId, monthOf(at)],
  );
  const input = {
    requestId: randomUUID(),
    brandId,
    postId: post.postId,
    revision: 1,
    timezone: "UTC",
    at: at.toISOString(),
  };
  await assert.rejects(execute(actor, "schedule_post", input), /trial_send_quota/);
  assert.equal((await usageFor(pool(), workspaceId, monthOf(at), true)).sends, 10);
  assert.equal((await usageFor(pool(), workspaceId, monthOf(at))).sends, 0);
  await pool().query("UPDATE cloud_workspaces SET status='active' WHERE workspace_id=$1", [
    workspaceId,
  ]);
  await execute(actor, "create_brand", extra);
  await execute(actor, "schedule_post", input);
  assert.equal((await usageFor(pool(), workspaceId, monthOf(at))).sends, 1);
});

test("my browser sessions span all my memberships, even if a plan lapses, and never include a teammate's", async (t) => {
  const own = await fixture(true),
    other = await fixture(true);
  t.after(async () => {
    await other.dispose();
    await own.dispose();
  });
  const actor = own.actor;
  await pool().query(
    "INSERT INTO memberships(workspace_id,user_id,role,brand_id) VALUES($1,$2,'viewer',$3)",
    [other.workspaceId, actor.userId, other.brandId],
  );
  const login = () => transaction((db) => openWorkspace(db, actor.userId, other.workspaceId));
  const firstLogin = await login();
  const machine = await grant(pool(), actor, {
    kind: "token",
    label: "Personal API",
    audience: "api",
    scopes: ["read"],
    seconds: 900,
  });
  const list = await execute(actor, "list_sessions", {});
  assert.deepEqual(
    new Set(list.items.map((g: { id: string }) => g.id)),
    new Set([firstLogin.id, actor.grantId]),
  );
  await assert.rejects(
    execute(actor, "end_session", { grantId: other.actor.grantId, requestId: randomUUID() }),
    /not_found/,
  );
  await execute(actor, "end_session", { grantId: firstLogin.id, requestId: randomUUID() });
  await assert.rejects(authenticate(firstLogin.token, "web"), /unauthorized/);
  const old = await login();
  const { ended } = await execute(actor, "end_other_sessions", { requestId: randomUUID() });
  assert.equal(ended, 1);
  await assert.rejects(authenticate(old.token, "web"), /unauthorized/);
  const viewer = await login();
  const member = await authenticate(viewer.token, "web");
  await pool().query("UPDATE cloud_workspaces SET status='ended' WHERE workspace_id=$1", [
    other.workspaceId,
  ]);
  await assert.rejects(
    team(await authenticate(machine.token, "api"), { action: "end_other_sessions" }),
    /forbidden/,
  );
  assert.deepEqual(await team(member, { action: "end_other_sessions" }), { ended: 1 });
  await assert.rejects(authenticate(own.token, "web"), /unauthorized/);
  assert.equal((await authenticate(viewer.token, "web")).role, "viewer");
  assert.equal((await authenticate(other.token, "web")).userId, other.actor.userId);
  assert.equal((await authenticate(machine.token, "api")).grantId, machine.id);
});

test("abandoned and explicitly canceled uploads release transfer reservations, deletion of a verified file does not reset usage", async (t) => {
  const f = await fixture(true);
  t.after(f.dispose);
  const { actor, brandId, workspaceId } = f;
  const current = async () =>
    Number(
      (await first(
        pool(),
        "SELECT coalesce(sum(bytes),0) AS total FROM cloud_usage WHERE workspace_id=$1",
        [workspaceId],
      ))!.total,
    );
  const create = async () =>
    execute(actor, "create_upload", {
      brandId,
      requestId: randomUUID(),
      name: "video.mp4",
      size: 500,
      mime: "video/mp4",
    });
  const [a, b, c] = await Promise.all([create(), create(), create()]);
  assert.equal(await current(), 1500);
  await execute(actor, "delete_media", { brandId, mediaId: a.mediaId, requestId: randomUUID() });
  assert.equal(await current(), 1000);
  await pool().query("UPDATE media_assets SET status='deleting' WHERE id=$1", [b.mediaId]);
  assert.equal(await current(), 500);
  await pool().query("UPDATE media_assets SET status='ready' WHERE id=$1", [c.mediaId]);
  await execute(actor, "delete_media", { brandId, mediaId: c.mediaId, requestId: randomUUID() });
  assert.equal(await current(), 500);
});

test("owner overview reuses the visible inventory and separates lifetime trial sends from monthly bytes", async (t) => {
  const space = await fixture(true);
  t.after(space.dispose);
  const { actor, workspaceId } = space;
  await space.addAccount();
  await pool().query(
    "UPDATE cloud_workspaces SET plan='creator',status='trialing',paid_until=now()+interval '3 days' WHERE workspace_id=$1",
    [workspaceId],
  );
  const month = monthOf(new Date());
  await pool().query(
    `INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes) VALUES
    ($1,gen_random_uuid(),$2,'upload',80),
    ($1,gen_random_uuid(),$2,'delivery',30),
    ($1,gen_random_uuid(),($2::date+interval '1 month')::date,'delivery',55)`,
    [workspaceId, month],
  );
  const view = await accountOverview(actor);
  assert.deepEqual(view.usage, { ...(await inventory(pool(), workspaceId)), sends: 2, transfer: 110 });
  assert.equal(view.usage?.members, view.members.length);
  assert.equal(view.usage?.brands, view.brands.length);
  assert.deepEqual(await usageFor(pool(), workspaceId, month, true), { sends: 2, transfer: 110 });
  assert.deepEqual(await usageFor(pool(), workspaceId, month), { sends: 1, transfer: 110 });
});
