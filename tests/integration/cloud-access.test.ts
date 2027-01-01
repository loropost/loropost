import { test, after, type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GET as download } from "../../apps/web/app/api/export/[brandId]/route";
import { cookieName } from "../../apps/web/server/http";
import { competingSession, fixture, localOnly } from "./fixture";
import { execute } from "../../packages/core/operations";
import { accountOverview, team, openWorkspace } from "../../packages/core/cloud/workspaces";
import { authenticate, nonce, seal } from "../../packages/core/security";
import { sendAlert } from "../../packages/core/alerts";
import { first, closeDb, transaction, pool } from "../../packages/db/index";

localOnly();
Object.assign(process.env, {
  DEPLOYMENT_MODE: "cloud",
  CLOUD_REGISTRATION: "closed",
  CLOUD_EMAIL: "true",
  APP_URL: "https://studio.example.org",
});
after(closeDb);

async function staff(t: TestContext, role = "admin") {
  const company = await fixture(true),
    member = await fixture(true);
  t.after(async () => {
    await company.dispose();
    await member.dispose();
  });
  const { workspaceId, actor: owner, brandId } = company;
  const session = await transaction(async (db) => {
    await db.query("UPDATE cloud_workspaces SET plan='agency' WHERE workspace_id=$1", [workspaceId]);
    await db.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,$3)", [
      workspaceId,
      member.actor.userId,
      role,
    ]);
    return openWorkspace(db, member.actor.userId, workspaceId);
  });
  const admin = await authenticate(session.token, "web");
  const remove = () => team(owner, { action: "remove", id: admin.userId });
  return { company, member, owner, brandId, workspaceId, admin, session, remove };
}
test("a removed administrator's endpoints stop along with pending alerts, without disabling the owner's webhooks", async (t) => {
  const { brandId, admin, owner, remove } = await staff(t);
  const register = async (actor: typeof owner) =>
    execute(actor, "create_webhook", {
      name: actor.userId,
      url: "https://receiver.example.org/" + actor.userId,
      brandId,
      events: ["delivery.failed"],
    });
  const mine = await register(owner),
    theirs = await register(admin);
  for (const hook of [mine, theirs])
    await execute(owner, "test_webhook", { brandId, webhookId: hook.id, requestId: randomUUID() });
  await remove();
  const outgoing: string[] = [];
  const deliver = () =>
    sendAlert(
      async (url) => {
        outgoing.push(url.pathname);
        return { status: 200, body: "", headers: {} };
      },
      new Date(Date.now() + 1000),
    );
  assert.equal(await deliver(), true);
  assert.equal(await deliver(), false);
  assert.deepEqual(outgoing, ["/" + owner.userId]);
  const list = await execute(owner, "list_webhooks", { brandId });
  assert.deepEqual(
    list.items.map((row: { active: boolean; pending: number }) => [row.active, row.pending]),
    [
      [true, 0],
      [false, 0],
    ],
  );
});
test("an expired plan preserves the owner's export but not an administrator's", async (t) => {
  const { company, session, workspaceId, brandId } = await staff(t);
  const get = async (token: string) => {
    const req = new NextRequest("https://studio.example.org/api/export/" + brandId, {
      headers: { cookie: cookieName() + "=" + token },
    });
    const reply = await download(req, { params: Promise.resolve({ brandId }) });
    await reply.text();
    return reply.status;
  };
  assert.equal(await get(session.token), 200);
  await pool().query("UPDATE cloud_workspaces SET status='ended' WHERE workspace_id=$1", [workspaceId]);
  assert.equal(await get(company.token), 200);
  assert.equal(await get(session.token), 402);
});
test("withdrawn invitations are removed from the outgoing mail queue", async (t) => {
  const { owner, workspaceId } = await staff(t);
  const invite = {
    action: "invite",
    email: randomUUID() + "@example.org",
    role: "viewer",
    locale: "en",
  };
  const pending = async () =>
    Number(
      (await first(
        pool(),
        "SELECT count(*) AS n FROM cloud_mail WHERE workspace_id=$1 AND purpose='invitation' AND sent_at IS NULL",
        [workspaceId],
      ))!.n,
    );
  await team(owner, invite);
  await team(owner, { ...invite, role: "editor" });
  assert.equal(await pending(), 1);
  const address = (await accountOverview(owner)).members.find((m) => m.pending)!;
  await team(owner, { action: "revoke_invite", id: address.id });
  assert.equal(await pending(), 0);
});
test("a delivery pause or a revoked session while reading a comment prevents the external reply", async (t) => {
  const { company, brandId, workspaceId, admin, remove } = await staff(t);
  const original = globalThis.fetch,
    env = { ...process.env };
  t.after(() => {
    globalThis.fetch = original;
    process.env = env;
  });
  Object.assign(process.env, {
    LIVE_PROVIDERS: "instagram",
    ENGAGEMENT_PROVIDERS: "instagram",
    DISABLE_DELIVERIES: "true",
  });
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  const accountId = await company.addAccount(),
    grantId = randomUUID();
  const scopes = [
    "instagram_business_basic",
    "instagram_business_content_publish",
    "instagram_business_manage_comments",
  ];
  await pool().query(
    `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,scopes_verified)
      VALUES($1,$2,$3,'instagram',$4,$5,$6,true)`,
    [
      grantId,
      workspaceId,
      brandId,
      nonce(),
      seal({ token: nonce(), scopes, scopesVerified: true }, "grant:" + grantId),
      scopes,
    ],
  );
  await pool().query("UPDATE social_accounts SET grant_id=$1,remote_id='12' WHERE id=$2", [
    grantId,
    accountId,
  ]);
  let reads = 0,
    writes = 0;
  globalThis.fetch = async (input) => {
    if (new URL(String(input)).pathname.endsWith("/replies")) {
      writes++;
      return Response.json({ id: "88" });
    }
    reads++;
    await remove();
    return Response.json({
      username: "test",
      media: {
        data: [
          {
            id: "11",
            comments: {
              data: [
                { id: "21", text: "hello", username: "test2", timestamp: "2026-12-20T10:00:00+0000" },
              ],
            },
          },
        ],
      },
    });
  };
  const submit = () =>
    execute(admin, "reply_to_comment", {
      accountId,
      brandId,
      commentId: "21",
      text: "Hi!",
      requestId: randomUUID(),
    });
  await assert.rejects(submit(), /delivery_disabled|provider_disabled/);
  assert.equal(reads, 0);
  process.env.DISABLE_DELIVERIES = "false";
  await assert.rejects(submit(), /unauthorized|forbidden/);
  assert.equal(reads, 1);
  assert.equal(writes, 0);
});

test("suspension in the middle of analytics discards late results and reconnect failures", async (t) => {
  const room = await fixture(true);
  const original = process.env;
  t.after(async () => {
    process.env = original;
    await room.dispose();
  });
  const accountId = await room.addAccount();
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [room.brandId]);
  process.env = { ...original, LIVE_PROVIDERS: "instagram" };
  const { syncOne } = await import("../../packages/core/analytics");
  for (const failure of [false, true]) {
    await pool().query("UPDATE cloud_workspaces SET suspended_at=NULL WHERE workspace_id=$1", [
      room.workspaceId,
    ]);
    await pool().query("UPDATE social_accounts SET next_sync_at=now() WHERE id=$1", [accountId]);
    const handled = await syncOne(async (a) => {
      assert.equal(a.id, accountId);
      await pool().query("UPDATE cloud_workspaces SET suspended_at=now() WHERE workspace_id=$1", [
        room.workspaceId,
      ]);
      if (failure) throw new Error("reconnect");
      return { profileName: "Stale name", samples: [] };
    });
    assert(handled);
    const account = await first(
      pool(),
      "SELECT state,name,last_synced_at,sync_error,sync_lease_id FROM social_accounts WHERE id=$1",
      [accountId],
    );
    assert.deepEqual(account, {
      state: "active",
      name: "instagram success",
      last_synced_at: null,
      sync_error: null,
      sync_lease_id: null,
    });
    assert.equal(await syncOne(async () => ({ samples: [] })), false);
  }
});

test("a closing workspace cannot race a fresh login, even if a stale browser grant was not yet withdrawn", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  const { workspaceId, actor, token } = room;
  const owner = competingSession();
  try {
    await owner.connect();
    await owner.query("BEGIN");
    await owner.query("UPDATE cloud_workspaces SET closing_at=now() WHERE workspace_id=$1", [
      workspaceId,
    ]);
    const login = transaction(async (db) => {
      await db.query("SET LOCAL lock_timeout='250ms'");
      return openWorkspace(db, actor.userId, workspaceId);
    });
    await assert.rejects(login, (error: { code: string }) => error.code === "55P03");
    await owner.query("COMMIT");
  } finally {
    await owner.end();
  }
  await assert.rejects(
    transaction((db) => openWorkspace(db, actor.userId, workspaceId)),
    /workspace_unavailable/,
  );
  await assert.rejects(authenticate(token, "web"), /unauthorized/);
  await assert.rejects(accountOverview(actor), /unauthorized|workspace_unavailable/);
});

test("read-only sessions see only the origin of a private RSS URL", async (t) => {
  const { company, admin: viewer, owner, brandId } = await staff(t, "viewer");
  const url = "https://example.org/private/secret?key=" + nonce();
  await execute(owner, "save_feed", {
    brandId,
    requestId: randomUUID(),
    name: "Blog",
    url,
    accountIds: [await company.addAccount()],
  });
  assert.equal((await execute(owner, "list_feeds", { brandId })).items[0].url, url);
  assert.equal((await execute(viewer, "list_feeds", { brandId })).items[0].url, "https://example.org/");
});

test("a late failed webhook attempt cannot overwrite an accepted retry", async (t) => {
  const { owner, brandId } = await staff(t);
  const hook = await execute(owner, "create_webhook", {
    brandId,
    name: "Delivery",
    url: "https://receiver.example.org/notify",
    events: ["delivery.failed"],
  });
  await execute(owner, "test_webhook", { brandId, webhookId: hook.id, requestId: randomUUID() });
  const now = Date.now() + 1000;
  let retried = false;
  await sendAlert(async () => {
    retried = await sendAlert(
      async () => ({ status: 200, body: "", headers: {} }),
      new Date(now + 61000),
    );
    return { status: 500, body: "", headers: {} };
  }, new Date(now));
  assert(retried);
  const [item] = (await execute(owner, "list_webhooks", { brandId })).items;
  assert.equal(item.pending, 0);
  assert.equal(item.lastError, null);
});

test("switching away cannot tell the previous team's audit which other company the user joined", async (t) => {
  const { workspaceId, admin, member, owner } = await staff(t);
  const switched = await team(admin, { action: "switch", id: member.workspaceId });
  assert.ok(switched.token);
  const event = await first(
    pool(),
    "SELECT subject_id FROM audit_events WHERE workspace_id=$1 AND action='workspace_switch'",
    [workspaceId],
  );
  assert.equal(event!.subject_id, null);
  await pool().query(
    "INSERT INTO audit_events(workspace_id,action,subject_id,outcome) VALUES ($1,'workspace_accept',$2,'success')",
    [workspaceId, member.workspaceId],
  );
  const log = await execute(owner, "get_audit", {});
  assert.ok(log.items.some((entry: { action: string }) => entry.action === "workspace_accept"));
  assert.ok(!JSON.stringify(log).includes(member.workspaceId));
});

test("aborting an export records exactly one interruption", async (t) => {
  const { workspaceId, brandId, session } = await staff(t);
  const req = new NextRequest("https://studio.example.org/api/export/" + brandId, {
    headers: { cookie: cookieName() + "=" + session.token },
  });
  const reply = await download(req, { params: Promise.resolve({ brandId }) });
  const stream = reply.body!.getReader();
  assert.equal((await stream.read()).done, false);
  await stream.cancel();
  const events = await pool().query(
    "SELECT outcome FROM audit_events WHERE workspace_id=$1 AND action='export_brand' AND outcome='incomplete'",
    [workspaceId],
  );
  assert.equal(events.rowCount, 1);
});
