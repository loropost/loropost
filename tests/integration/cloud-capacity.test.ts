import { test, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { fixture, localOnly } from "./fixture";
import { closeDb, first, pool, transaction } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { nonce, seal, digest } from "../../packages/core/security";
import { reserveProviderSlots, type Destination } from "../../packages/core/cloud/provider-capacity";
import { instagramCapacity } from "../../packages/providers/instagram-capacity";
import { live } from "../../packages/providers/live";
import { deliverOne } from "../../apps/worker/queue";
import { repeatOne } from "../../packages/core/planning";

const original = process.env,
  realFetch = globalThis.fetch;
const targets: string[] = [];
beforeEach(() => {
  localOnly();
  process.env = {
    ...original,
    DEPLOYMENT_MODE: "cloud",
    TIKTOK_MODE: "direct",
    TIKTOK_AUDITED: "false",
  };
  globalThis.fetch = async () => {
    throw new Error("unexpected request");
  };
});
afterEach(async () => {
  process.env = original;
  globalThis.fetch = realFetch;
  await pool().query("DELETE FROM cloud_provider_slots WHERE target_id=ANY($1::uuid[])", [
    targets.splice(0),
  ]);
});
after(closeDb);

function slot(
  network: Destination["network"],
  at: number | string,
  remoteId: string = randomUUID(),
): Destination {
  const id = randomUUID();
  targets.push(id);
  return {
    id,
    network,
    remoteId,
    simulated: false,
    runAt: new Date(at),
    accountId: randomUUID(),
    brandId: randomUUID(),
    workspaceId: randomUUID(),
    grantId: randomUUID(),
  };
}
const book = (...slots: Destination[]) => transaction((db) => reserveProviderSlots(db, slots));
const base = Date.parse("2030-01-02T00:00:00Z");
const hour = 3600000;
test("a single YouTube project guards concurrent workspaces and 23/25 hour Pacific days", async () => {
  process.env.CLOUD_YOUTUBE_DAILY_UPLOADS = "1";
  for (const [start, last, next] of [
    ["2027-03-14T08:00:00Z", "2027-03-15T06:59:59Z", "2027-03-15T07:00:00Z"],
    ["2027-11-07T07:00:00Z", "2027-11-08T07:59:59Z", "2027-11-08T08:00:00Z"],
  ]) {
    const results = await Promise.allSettled([
      book(slot("youtube", start)),
      book(slot("youtube", last)),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const rejected = results.find((r) => r.status === "rejected");
    assert(rejected && rejected.reason.code === "youtube_capacity");
    await book(slot("youtube", next));
  }
});
test("LinkedIn uses independent UTC app and account limits and rolls back an entire batch", async () => {
  process.env.CLOUD_LINKEDIN_MEMBER_POSTS = "1";
  process.env.CLOUD_LINKEDIN_APP_POSTS = "2";
  const alias = randomUUID();
  await book(slot("linkedin", base, alias));
  await assert.rejects(book(slot("linkedin", base + 23 * hour, alias)), /linkedin_capacity/);
  await assert.rejects(book(slot("linkedin", base), slot("linkedin", base)), /linkedin_capacity/);
  await book(slot("linkedin", base));
  await assert.rejects(book(slot("linkedin", base)), /linkedin_capacity/);
  await book(slot("linkedin", base + 24 * hour, alias));
});
test("Reels protect a later booking, aliases and the exact 24-hour boundary without charging simulations", async () => {
  const alias = randomUUID();
  await book(...Array.from({ length: 30 }, () => slot("facebook", base + 23 * hour, alias)));
  await assert.rejects(book(slot("facebook", base, alias)), /facebook_capacity/);
  await book(slot("facebook", base - hour, alias), {
    ...slot("facebook", base, alias),
    simulated: true,
  });
  await book(slot("facebook", base));
  process.env.DEPLOYMENT_MODE = "self-hosted";
  const skipped = slot("facebook", base, alias);
  await book(skipped);
  assert.equal(
    await first(pool(), "SELECT 1 FROM cloud_provider_slots WHERE target_id=$1", [skipped.id]),
    undefined,
  );
});
test("TikTok enforces distinct rolling creators across both sides of a booking and a per-profile ceiling", async () => {
  process.env.CLOUD_TIKTOK_POSTS = "2";
  process.env.CLOUD_TIKTOK_CREATOR_LIMIT = "2";
  const alias = randomUUID();
  await book(
    slot("tiktok", base - hour, alias),
    slot("tiktok", base + hour, alias),
    slot("tiktok", base),
  );
  await assert.rejects(book(slot("tiktok", base, alias)), /tiktok_capacity/);
  await assert.rejects(book(slot("tiktok", base + 22 * hour)), /tiktok_creator_capacity/);
  // These two creators never overlap each other. A third can sit between them.
  await book(
    slot("tiktok", base + 50 * hour),
    slot("tiktok", base + 92 * hour),
    slot("tiktok", base + 71 * hour),
  );
  process.env.CLOUD_TIKTOK_CREATOR_LIMIT = "100";
  await book(...Array.from({ length: 3 }, () => slot("tiktok", base)));
  await assert.rejects(book(slot("tiktok", base)), /tiktok_creator_capacity/);
  process.env.TIKTOK_AUDITED = "true";
  await book(slot("tiktok", base));
});
test("the SQL creator peak matches all candidate windows across aliases, gaps and tied events", async () => {
  process.env.TIKTOK_AUDITED = "true";
  process.env.CLOUD_TIKTOK_POSTS = "100";
  let seed = 19315;
  function choose(max: number) {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed % max;
  }
  for (let n = 0; n < 40; n++) {
    const at = base + (n + 1) * 96 * hour;
    const offsets = [-24, -23, -16, -12, -8, -4, -1, 0, 1, 4, 8, 12, 16, 23, 24];
    const proposed = slot("tiktok", at, "same");
    const rows = Array.from({ length: 6 + choose(24) }, () =>
      slot(
        "tiktok",
        at + hour * offsets[choose(offsets.length)],
        ["same", "a", "b", "c", "d", "e", "f", "g"][choose(8)],
      ),
    );
    await pool().query(
      `INSERT INTO cloud_provider_slots(target_id,subject,network,slot_at)
       SELECT id,subject,'tiktok',instant FROM jsonb_to_recordset($1::jsonb) AS r(id uuid,subject text,instant timestamptz)`,
      [
        JSON.stringify(
          rows.map((r) => ({ id: r.id, subject: digest("tiktok:" + r.remoteId), instant: r.runAt })),
        ),
      ],
    );
    // Independent reference: enumerate every possible right endpoint in the
    // newly covered day and count unique profiles in its trailing 24 hours.
    const all = [proposed, ...rows];
    const peak = Math.max(
      ...all
        .map((r) => r.runAt.getTime())
        .filter((end) => end >= at && end < at + 24 * hour)
        .map(
          (end) =>
            new Set(
              all
                .filter((r) => r.runAt.getTime() <= end && r.runAt.getTime() > end - 24 * hour)
                .map((r) => r.remoteId),
            ).size,
        ),
    );
    if (peak > 1) {
      process.env.CLOUD_TIKTOK_CREATOR_LIMIT = String(peak - 1);
      await assert.rejects(book(proposed), /tiktok_creator_capacity/);
    }
    process.env.CLOUD_TIKTOK_CREATOR_LIMIT = String(peak);
    await book(proposed);
  }
});

test("Instagram validates both documented field names, adaptive periods and missing data", async () => {
  const requests: URL[] = [];
  globalThis.fetch = async (input, params) => {
    const url = new URL(String(input));
    requests.push(url);
    assert.equal(url.hostname, "graph.instagram.com");
    assert(!url.searchParams.has("access_token"));
    assert(new Headers(params?.headers).get("authorization")?.startsWith("Bearer "));
    if (url.searchParams.get("fields") === "quota_usage,config")
      return Response.json({ error: { code: 100 } }, { status: 400 });
    return Response.json({
      data: [{ quota_usage: 3, rate_limit_settings: { quota_total: 17, quota_duration: 3600 } }],
    });
  };
  const reading = await instagramCapacity("creator", nonce(), new Date());
  assert.equal(requests.length, 3);
  assert.equal(reading.max, 17);
  assert.equal(reading.usage, 3);
  assert(Math.abs(reading.observed - reading.since - 3600000) < 1500);
  globalThis.fetch = async () => Response.json({ data: [{ quota_usage: 0 }] });
  await assert.rejects(instagramCapacity("creator", nonce(), new Date()), /invalid_response/);
});

test("Instagram reserves on approval, rechecks before writing, releases refusals and counts confirmed posts once", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  process.env.LIVE_PROVIDERS = "instagram";
  const { workspaceId, brandId, actor } = room;
  const accountId = await room.addAccount("success", "instagram");
  const asset = randomUUID(),
    gid = randomUUID(),
    token = nonce();
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  await pool().query(
    `INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime,status,duration_ms,width,height)
    VALUES($1,$2,$3,'test.jpg',$4,5120,'image/jpeg','ready',0,1080,1080)`,
    [asset, workspaceId, brandId, workspaceId + "/" + asset],
  );
  await pool().query(
    `WITH auth AS (
    INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,scopes_verified)
    VALUES($1,$2,$3,'instagram','test',$4,'{instagram_business_content_publish}',true) RETURNING id)
    UPDATE social_accounts SET grant_id=(SELECT id FROM auth) WHERE id=$5`,
    [
      gid,
      workspaceId,
      brandId,
      seal(
        { token, scopes: ["instagram_business_content_publish"], scopesVerified: true },
        "grant:" + gid,
      ),
      accountId,
    ],
  );
  let onReading: (() => Promise<void>) | undefined;
  let lockCheck = Promise.resolve();
  let max = 2,
    usage = 2,
    reads = 0,
    writes = 0,
    offline = false;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.instagram.com");
    if (url.pathname.endsWith("/content_publishing_limit")) {
      reads++;
      // Concurrent mock requests must not compete with each other's own
      // exclusive probes. Keep NOWAIT for every application lock.
      lockCheck = lockCheck.then(async () => {
        await pool().query("SELECT 1 FROM cloud_workspaces WHERE workspace_id=$1 FOR UPDATE NOWAIT", [
          workspaceId,
        ]);
        await pool().query("SELECT 1 FROM oauth_grants WHERE id=$1 FOR UPDATE NOWAIT", [gid]);
        await pool().query("SELECT 1 FROM social_accounts WHERE id=$1 FOR UPDATE NOWAIT", [accountId]);
      });
      await lockCheck;
      if (offline) throw new Error("offline");
      await onReading?.();
      return Response.json({
        data: [{ quota_usage: usage, config: { quota_total: max, quota_duration: 86400 } }],
      });
    }
    if (url.pathname.endsWith("/container")) return Response.json({ status_code: "FINISHED" });
    if (url.pathname.endsWith("/media_publish")) {
      writes++;
      return Response.json({ id: "approved" });
    }
    assert(url.pathname.endsWith("/approved"));
    return Response.json({ permalink: "https://www.instagram.com/test" });
  };
  const draft = async () => {
    const post = await execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { text: "Sunlight", mediaIds: [asset], targets: [{ accountId }] },
    });
    return { brandId, requestId: randomUUID(), postId: post.postId, revision: 1 };
  };
  const one = await draft();
  await assert.rejects(execute(actor, "publish_now", one), /instagram_capacity/);
  offline = true;
  await assert.rejects(execute(actor, "publish_now", one), /instagram_capacity_unavailable/);
  assert.equal(
    (await pool().query("SELECT * FROM cloud_usage WHERE workspace_id=$1", [workspaceId])).rowCount,
    0,
  );
  offline = false;
  usage = 0;
  await execute(actor, "publish_now", one);
  const target = await first(pool(), "SELECT id FROM post_targets WHERE post_id=$1", [one.postId]);
  const finish = async () => {
    await pool().query(
      "UPDATE post_targets SET state='processing',checkpoint=$2,run_at=now() WHERE id=$1",
      [target!.id, seal({ step: "container", id: "container" }, "delivery:" + target!.id)],
    );
    assert(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 2000) }));
    return first(pool(), "SELECT state,error_code FROM post_targets WHERE id=$1", [target!.id]);
  };
  usage = 2;
  assert.equal((await finish())?.error_code, "instagram_capacity");
  assert.equal(writes, 0);
  assert.equal(
    (await pool().query("SELECT * FROM cloud_provider_slots WHERE target_id=$1", [target!.id]))
      .rowCount,
    0,
  );
  usage = 0;
  await execute(actor, "retry_failed_targets", {
    ...one,
    requestId: randomUUID(),
    accountIds: [accountId],
  });
  assert.equal((await finish())?.state, "published");
  assert.equal(writes, 1);
  assert.equal(reads, 6);
  usage = 1;
  await execute(actor, "publish_now", await draft());
  await assert.rejects(execute(actor, "publish_now", await draft()), /instagram_capacity/);
  assert.equal(writes, 1);

  max = 12;
  const time = (hours: number) => new Date(Date.now() + hours * 3600000).toISOString().slice(11, 16);
  const cadence = { timezone: "UTC", days: [1, 2, 3, 4, 5, 6, 7] };
  const recurrence = await execute(actor, "save_recurrence", {
    ...(await draft()),
    ...cadence,
    time: time(1),
  });
  const shifted = new Date(Date.now() + 2 * 3600000);
  onReading = async () => {
    await pool().query("UPDATE recurrences SET next_at=$2 WHERE id=$1", [recurrence.id, shifted]);
  };
  await repeatOne();
  assert.deepEqual(
    await first(pool(), "SELECT next_at,last_error,last_post_id FROM recurrences WHERE id=$1", [
      recurrence.id,
    ]),
    { next_at: shifted, last_error: null, last_post_id: null },
  );
  onReading = undefined;

  const queue = await execute(actor, "save_queue", {
    brandId,
    requestId: randomUUID(),
    name: "Later",
    ...cadence,
    times: [time(4), time(12)],
    spreadMinutes: 240,
  });
  const rows = await Promise.all([draft(), draft()]);
  const before = reads;
  const approval = {
    brandId,
    queueId: queue.id,
    requestId: randomUUID(),
    rows: rows.map(({ postId, revision }) => ({ postId, revision })),
  };
  const statements = t.mock.method(pg.Client.prototype, "query");
  const scheduled = await execute(actor, "add_to_queue", approval);
  const credentials = statements.mock.calls.filter((call) =>
    String(call.arguments[0]).includes("SELECT g.credentials FROM"),
  );
  statements.mock.restore();
  assert.equal(credentials.length, 1, "share the credential across windows for the same profile");
  assert.equal(scheduled.scheduled.length, 2);
  assert.deepEqual(await execute(actor, "add_to_queue", approval), scheduled);
  assert.equal(reads - before, 2);
});

test("LinkedIn is never dispatched from internal Cloud workspaces without scheduling authorization", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  const { actor, brandId, workspaceId } = room;
  const accountId = await room.addAccount("success", "linkedin");
  const post = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Hello", targets: [{ accountId }] },
  });
  const piece = { brandId, postId: post.postId, revision: 1, requestId: randomUUID() };
  await execute(actor, "publish_now", piece);
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  Object.assign(process.env, {
    LIVE_PROVIDERS: "linkedin",
    DISABLE_DELIVERIES: "false",
    CLOUD_LINKEDIN_SCHEDULING_APPROVED: "false",
  });
  const send = async () => ({ state: "published" as const, remoteId: "test" });
  const options = { live: { send, reconcile: send }, workspaceId, now: new Date(Date.now() + 2000) };
  assert.equal(await deliverOne(options), false);
  assert.equal((await execute(actor, "get_capabilities", { brandId })).items[0].enabled, false);
  process.env.CLOUD_LINKEDIN_SCHEDULING_APPROVED = "true";
  assert.equal(await deliverOne(options), true);
});

test("internal worker coverage is not shown to paid customers for an unapproved network", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  const { actor, brandId, workspaceId } = room;
  const accountId = await room.addAccount("success", "instagram");
  const post = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Hello", targets: [{ accountId }] },
  });
  await execute(actor, "publish_now", {
    brandId,
    postId: post.postId,
    revision: 1,
    requestId: randomUUID(),
  });
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  Object.assign(process.env, {
    LIVE_PROVIDERS: "instagram",
    CLOUD_PUBLIC_PROVIDERS: "",
    DISABLE_DELIVERIES: "false",
  });
  const worker = randomUUID();
  await pool().query(
    "INSERT INTO worker_heartbeats(id,last_seen_at,version,delivery_enabled,live_networks) VALUES($1,now(),'test',true,'{instagram}')",
    [worker],
  );
  t.after(async () => {
    await pool().query("DELETE FROM worker_heartbeats WHERE id=$1", [worker]);
  });
  const coverage = async () => {
    const [cap] = (await execute(actor, "get_capabilities", { brandId })).items;
    const overview = await execute(actor, "get_overview", { brandId });
    const { networks, enabled } = await execute(actor, "get_operations", { brandId });
    const { items } = await execute(actor, "get_calendar", { brandId, state: "blocked" });
    return [
      cap.enabled,
      overview.deliveryEnabled,
      overview.blockedDeliveries,
      networks[0].available,
      enabled,
      items.length,
    ];
  };
  const yes = [true, true, 0, true, 1, 0];
  assert.deepEqual(await coverage(), yes);
  await pool().query(
    "UPDATE cloud_workspaces SET status='active',paid_until=now()+interval '1 month' WHERE workspace_id=$1",
    [workspaceId],
  );
  assert.deepEqual(await coverage(), [false, false, 1, false, 0, 1]);
  process.env.CLOUD_PUBLIC_PROVIDERS = "instagram";
  // A web deployment alone cannot activate a worker.
  assert.deepEqual(await coverage(), [true, false, 1, false, 0, 1]);
  await pool().query("UPDATE worker_heartbeats SET public_networks='{instagram}' WHERE id=$1", [
    worker,
  ]);
  assert.deepEqual(await coverage(), yes);
});
