import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { closeDb, pool, first, transaction } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { savePublished, syncOne, type Collection } from "../../packages/core/analytics";
import { expireProviderData } from "../../packages/providers/tokens";
import { ProviderError } from "../../packages/providers/http";
import { Temporal } from "@js-temporal/polyfill";
after(closeDb);

async function channel(network: "youtube" | "facebook" = "youtube") {
  const context = await fixture();
  const previous = { ...process.env };
  const { actor, brandId, workspaceId } = context;
  const accountId = await context.addAccount("success", network);
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  await pool().query(
    `WITH added AS (INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes)
      VALUES ($1,$2,$4,'channel','fixture','{}') RETURNING id)
    UPDATE social_accounts SET grant_id=(SELECT id FROM added),profile_checked_at=now() WHERE id=$3`,
    [workspaceId, brandId, accountId, network],
  );
  process.env.LIVE_PROVIDERS = network;
  return {
    ...context,
    accountId,
    schedule: () =>
      pool().query("UPDATE social_accounts SET next_sync_at=now() WHERE id=$1", [accountId]),
    current: () => first(pool(), "SELECT * FROM social_accounts WHERE id=$1", [accountId]),
    dispose: async () => {
      process.env = previous;
      await context.dispose();
    },
    async delivered(remoteId: string, days: number) {
      const result = await execute(actor, "create_draft", {
        brandId,
        requestId: randomUUID(),
        content: { text: "Local copy", targets: [{ accountId }] },
      });
      await pool().query(
        `UPDATE post_targets SET state='published',published_at=now()-$2*interval '1 day',remote_id=$3,remote_url='https://example.invalid/item' WHERE post_id=$1`,
        [result.postId, days, remoteId],
      );
      return result.postId;
    },
  };
}

test("a concurrent sync request is preserved, and an obsolete claim cannot replace a new connection", async (t) => {
  const target = await channel();
  t.after(target.dispose);
  const { actor, accountId, brandId } = target;
  let nested = false;
  await syncOne(async () => {
    await execute(actor, "sync_account", { brandId, accountId, requestId: randomUUID() });
    nested = await syncOne(async () => ({ samples: [] }));
    return { samples: [{ metric: "views", value: 12 }] };
  });
  assert.equal(nested, false);
  assert.equal(
    await syncOne(async () => {
      // Reauthorization can replace credentials under the same grant ID.
      await pool().query(
        "UPDATE social_accounts SET sync_lease_id=NULL,sync_lease_until=NULL,next_sync_at=now(),sync_error=NULL WHERE id=$1",
        [accountId],
      );
      throw new ProviderError("reconnect");
    }),
    true,
  );
  const current = await target.current();
  assert.equal(current?.state, "active");
  assert.equal(current?.sync_error, null);
  await syncOne(async () => {
    await pool().query(
      "UPDATE social_accounts SET sync_lease_until=now()-interval '1 second' WHERE id=$1",
      [accountId],
    );
    await syncOne(async () => ({ samples: [{ metric: "views", value: 0 }] }));
    return { samples: [{ metric: "views", value: 88 }] };
  });
  const report = await execute(actor, "get_analytics", { brandId, accountId });
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].value, 0);
  await target.schedule();
  await syncOne(async () => {
    throw new ProviderError("rate_limited", 7200);
  });
  assert.equal((await target.current())?.sync_error, "rate_limited");
  await assert.rejects(
    execute(actor, "sync_account", { brandId, accountId, requestId: randomUUID() }),
    /rate_limited/,
  );
  assert.equal(await syncOne(async () => ({ samples: [] })), false);
});

test("YouTube checks age, receipt expiry and Pacific reporting days independently of delivery history", async (t) => {
  const target = await channel();
  t.after(target.dispose);
  const { actor, brandId, accountId } = target;
  const available = await target.delivered("available", 65);
  const expired = await target.delivered("expired", 32);
  const missing = await target.delivered("missing", 2);
  const recent = await target.delivered("recent", 0);
  const today = Temporal.Now.plainDateISO("America/Los_Angeles");
  const daily = Array.from({ length: 10 }, (_, i) => ({
    metric: "daily_views",
    period: today.subtract({ days: i }).toString(),
    timezone: "America/Los_Angeles",
    value: i,
  }));
  let requested: string[] = [];
  await syncOne(async (_account, posts) => {
    requested = posts;
    return {
      profileName: "Updated name",
      profileHandle: "@new-name",
      profileImage: Buffer.from("photo"),
      checkedVideos: { available: ["available"], missing: ["missing", "recent"] },
      samples: [
        ...daily,
        { remoteId: "available", metric: "views", value: 42 },
        { remoteId: "expired", metric: "views", value: 11 },
      ],
    };
  });
  assert.deepEqual(new Set(requested), new Set(["available", "expired", "missing", "recent"]));
  assert.equal((await target.current())?.name, "Updated name");
  const synced = await target.current();
  assert.equal(synced?.profile_handle, "@new-name");
  assert.equal(synced?.profile_image.toString(), "photo");
  const account = (await execute(actor, "list_accounts", { brandId })).items[0];
  assert(account.avatarVersion && account.handle === "@new-name");
  assert(!("profile_image" in account));
  await pool().query(
    "UPDATE social_accounts SET profile_image_at=now()-interval '30 days' WHERE id=$1",
    [accountId],
  );
  assert.equal((await execute(actor, "list_accounts", { brandId })).items[0].avatarVersion, null);
  const report = await execute(actor, "get_timeseries", {
    brandId,
    accountId,
    days: 7,
    metric: "daily_views",
  });
  assert.deepEqual(
    report.items.map((row: { value: number }) => row.value),
    [7, 6, 5, 4, 3, 2, 1],
  );
  const receipt = async (postId: string) =>
    (await execute(actor, "get_post_results", { brandId, postId })).targets[0];
  assert.equal((await receipt(missing)).remoteId, null);
  assert.equal((await receipt(recent)).remoteId, "recent");
  await pool().query(
    "UPDATE metric_samples SET collected_at=now()-interval '30 days' WHERE account_id=$1 AND remote_id='expired'",
    [accountId],
  );
  assert.equal((await receipt(expired)).metrics.length, 0);
  await expireProviderData();
  assert.equal((await target.current())?.profile_image, null);
  const preserved = await receipt(available);
  assert.equal(preserved.remoteId, "available");
  assert.equal(preserved.metrics[0].value, 42);
  const erased = await receipt(expired);
  assert.equal(erased.state, "published");
  assert.equal(erased.remoteId, null);
  assert.equal(erased.remoteUrl, null);
  assert.equal(
    (
      await pool().query(
        "SELECT remote_id FROM metric_samples WHERE account_id=$1 AND remote_id='expired'",
        [accountId],
      )
    ).rowCount,
    0,
  );
  await assert.rejects(execute(actor, "export_analytics", { brandId, accountId }), /export_restricted/);
});

test("dashboard filters channels inside a brand, snapshots once per post and compares equal periods", async (t) => {
  const ctx = await fixture(),
    other = await fixture();
  t.after(ctx.dispose);
  t.after(other.dispose);
  const { actor, brandId, workspaceId } = ctx;
  const one = await ctx.addAccount(),
    two = await ctx.addAccount(),
    three = await ctx.addAccount("success", "tiktok");
  const outside = await other.addAccount();
  for (const id of [one, two, three]) {
    await pool().query(
      `INSERT INTO metric_samples(workspace_id,brand_id,account_id,remote_id,metric,period,value,source)
      SELECT $1,$2,$3,remote,metric,current_date-age,value,'demo' FROM
       (VALUES ('','followers',0,0),('','followers',6,12),('','followers',7,8),('','followers',13,10),('','followers',14,3),
       ('same','likes',0,3),('same','likes',1,1),('same','views',1,24),('older','views',7,25)) v(remote,metric,age,value)`,
      [workspaceId, brandId, id],
    );
    await pool().query(
      `INSERT INTO remote_posts(workspace_id,brand_id,account_id,remote_id,published_at,title)
      VALUES ($1,$2,$3,'same',now()-interval '2 days','Recent'),($1,$2,$3,'older',now()-interval '9 days','Older'),
       ($1,$2,$3,'ancient',now()-interval '40 days','Ancient')`,
      [workspaceId, brandId, id],
    );
  }
  const query = { brandId, days: 7 };
  const all = await execute(actor, "get_analytics_dashboard", query);
  assert.equal(all.items.length, 12);
  assert.equal(all.published.length, 6);
  const filtered = await execute(actor, "get_analytics_dashboard", { ...query, network: "instagram" });
  assert.deepEqual(
    new Set(filtered.published.map((row: { accountId: string }) => row.accountId)),
    new Set([one, two]),
  );
  const single = await execute(actor, "get_analytics_dashboard", {
    ...query,
    accountId: one,
    network: "instagram",
  });
  assert.deepEqual(
    single.items.map((row: { value: number; previous: boolean }) => [row.value, row.previous]),
    [
      [10, true],
      [8, true],
      [12, false],
      [0, false],
    ],
  );
  assert.deepEqual(
    single.published.map((row: { title: string; metrics: object }) => [row.title, row.metrics]),
    [
      ["Recent", { likes: 3, views: 24 }],
      ["Older", { views: 25 }],
    ],
  );
  // Likes rose from 1 to 3 today. A first reading counts only for a post from the last day.
  const today = single.gains.filter((row: { period: string }) => row.period === single.end);
  assert.deepEqual(
    today.map((row: { metric: string; value: number }) => [row.metric, row.value]),
    [["likes", 2]],
  );
  assert.equal(single.coverage.length, 1);
  const earlier = await execute(actor, "get_analytics_dashboard", {
    ...query,
    offsetDays: 7,
    accountId: one,
  });
  assert.equal(
    earlier.published.find((row: { title: string }) => row.title === "Older")?.remoteId,
    "older",
  );
  const history = await execute(actor, "get_analytics_dashboard", {
    ...query,
    accountId: two,
    remoteId: "same",
  });
  assert.equal(history.items.length, 3);
  assert.equal(history.published.length + history.gains.length + history.coverage.length, 0);
  const exported = await execute(actor, "export_analytics_dashboard", { ...query, accountId: one });
  assert.equal(exported.items.length, 2);
  for (const input of [
    { accountId: outside },
    { accountId: two, network: "tiktok" },
    { remoteId: "same" },
    { days: 91 },
    { offsetDays: -1 },
  ]) {
    await assert.rejects(execute(actor, "get_analytics_dashboard", { ...query, ...input }));
  }
  await assert.rejects(
    execute({ ...actor, kind: "token" }, "get_analytics_dashboard", query),
    /forbidden/,
  );
  await pool().query("UPDATE social_accounts SET state='disconnected' WHERE id=$1", [one]);
  assert.equal((await execute(actor, "get_analytics_dashboard", query)).published.length, 4);
});

test("dashboard uses completed Pacific dates and excludes live YouTube from mixed exports", async (t) => {
  const ctx = await channel();
  t.after(ctx.dispose);
  const { actor, brandId, accountId } = ctx;
  const other = await ctx.addAccount();
  const day = Temporal.Now.plainDateISO("America/Los_Angeles");
  await syncOne(async () => ({
    samples: [
      { metric: "views", value: 93 },
      { metric: "views", remoteId: "video", value: 64 },
      ...[0, 1, 7, 8].map((i) => ({
        metric: "daily_views",
        timezone: "America/Los_Angeles",
        period: day.subtract({ days: i }).toString(),
        value: i,
      })),
    ],
    published: [{ id: "video", publishedAt: new Date().toISOString(), title: "Clip" }],
  }));
  const query = { brandId, days: 7 };
  const report = await execute(actor, "get_analytics_dashboard", query);
  assert.equal(report.pacificEnd, day.subtract({ days: 1 }).toString());
  const exact = await execute(actor, "get_analytics_dashboard", {
    brandId,
    days: 1,
    through: day.subtract({ days: 7 }).toString(),
  });
  assert.equal(exact.items.length, 1);
  assert.equal(exact.items[0].value, 7);
  await assert.rejects(
    execute(actor, "get_analytics_dashboard", { ...query, through: "2099-12-24" }),
    /invalid_input/,
  );
  assert.deepEqual(
    report.items.map((row: { value: number }) => row.value),
    [7, 1, 93],
  );
  assert.deepEqual(
    report.published.map((row: { metrics: object }) => row.metrics),
    [{ views: 64 }],
  );
  await assert.rejects(
    execute(actor, "export_analytics_dashboard", { ...query, accountId }),
    /export_restricted/,
  );
  await pool().query(
    `INSERT INTO metric_samples(workspace_id,brand_id,account_id,metric,period,value,source) VALUES($1,$2,$3,'followers',current_date,2,'instagram')`,
    [ctx.workspaceId, brandId, other],
  );
  const csv = await execute(actor, "export_analytics_dashboard", query);
  assert.equal(csv.items.length, 1);
  assert.equal(csv.items[0].accountId, other);
  assert.equal(csv.published.length + csv.gains.length, 0);
  await pool().query(
    "UPDATE metric_samples SET collected_at=now()-interval '30 days' WHERE account_id=$1",
    [accountId],
  );
  const expired = await execute(actor, "get_analytics_dashboard", query);
  assert.equal(expired.items.length, 1);
  assert.deepEqual(expired.published[0].metrics, {});
});

test("published posts keep one identity, lose removed ones and give daily gains", async (t) => {
  const ctx = await fixture();
  t.after(ctx.dispose);
  const { actor, brandId, workspaceId } = ctx;
  const accountId = await ctx.addAccount("success", "facebook");
  const account = {
    id: accountId,
    network: "facebook" as const,
    name: "Page",
    simulated: false,
    workspaceId,
    brandId,
    remoteId: "page",
    grantId: "",
    state: "active",
  };
  const ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
  const post = (id: string, days: number) => ({ id, publishedAt: ago(days), title: "Post " + id });
  const save = (report: Partial<Collection>) =>
    transaction((db) => savePublished(db, account, { samples: [], ...report }));
  const known = async () =>
    (
      await pool().query("SELECT remote_id FROM remote_posts WHERE account_id=$1 ORDER BY 1", [
        accountId,
      ])
    ).rows.map((row) => row.remote_id);
  // A partial listing never removes anything nor claims to be complete.
  await save({ published: [post("a", 1), { ...post("b", 3), thumbnail: Buffer.from("image") }] });
  // PostgreSQL rejects half an emoji and NUL. One such caption used to undo the whole save.
  await save({ published: [{ ...post("a", 1), title: "\0" + "a".repeat(199) + "😀" }] });
  assert.deepEqual(await known(), ["a", "b"]);
  const read = () => execute(actor, "get_analytics_dashboard", { brandId, days: 7 });
  let report = await read();
  assert.equal(report.coverage[0].listedFrom, null);
  assert(report.published.find((row: { remoteId: string }) => row.remoteId === "b").thumbnail > 0);
  // A complete one removes what is gone inside its range and keeps what is older.
  await save({ published: [post("old", 30)] });
  await save({ published: [post("a", 1)], listedFrom: ago(10) });
  assert.deepEqual(await known(), ["a", "old"]);
  assert((await read()).coverage[0].listedFrom);
  await save({ published: [], listedFrom: ago(90) });
  assert.deepEqual(await known(), ["a", "old"]);
  // The first reading only counts as gained for a post from that day or the day before.
  await pool().query(
    `INSERT INTO metric_samples(workspace_id,brand_id,account_id,remote_id,metric,period,value,source)
    SELECT $1,$2,$3,remote,'views',(now() AT TIME ZONE 'UTC')::date-age,value,'facebook' FROM
     (VALUES ('a',1,40),('a',0,100),('old',2,5000),('old',0,5030)) v(remote,age,value)`,
    [workspaceId, brandId, accountId],
  );
  report = await read();
  assert.deepEqual(
    report.gains.map((row: { value: number }) => row.value),
    [40, 90],
  );
  assert.deepEqual(report.published[0].metrics, { views: 100 });
});

test("a Reel measured under its Page post moves to the video without losing or doubling readings", async (t) => {
  const ctx = await channel("facebook");
  t.after(ctx.dispose);
  const { actor, brandId, accountId, workspaceId } = ctx;
  await pool().query(
    `INSERT INTO metric_samples(workspace_id,brand_id,account_id,remote_id,metric,period,value,source)
    SELECT $1,$2,$3,remote,metric,current_date-age,value,'facebook' FROM
     (VALUES ('page_1','views',2,10),('page_1','views',1,20),('page_1','reactions',1,3),('111','views',1,20),
     ('second','views',2,10),('second','reactions',1,3)) v(remote,metric,age,value)`,
    [workspaceId, brandId, accountId],
  );
  await pool().query(
    `INSERT INTO remote_posts(workspace_id,brand_id,account_id,remote_id,published_at)
    VALUES ($1,$2,$3,'page_1',now()-interval '2 days')`,
    [workspaceId, brandId, accountId],
  );
  await syncOne(async () => ({
    samples: [{ remoteId: "111", metric: "views", value: 35 }],
    published: [{ id: "111", publishedAt: new Date(Date.now() - 2 * 86400000).toISOString() }],
    merged: [
      { from: "page_1", to: "111" },
      { from: "second", to: "111" },
      { from: "111", to: "111" },
    ],
  }));
  const report = await execute(actor, "get_analytics_dashboard", { brandId, days: 7 });
  assert.deepEqual(
    report.published.map((row: { remoteId: string; metrics: object }) => [row.remoteId, row.metrics]),
    [["111", { views: 35, reactions: 3 }]],
  );
  const { rows } = await pool().query(
    "SELECT value::int AS value FROM metric_samples WHERE account_id=$1 AND metric='views' ORDER BY period",
    [accountId],
  );
  assert.deepEqual(
    rows.map((row) => row.value),
    [10, 20, 35],
  );
});

test("provider retention drains bounded batches and keeps proof of a published video awaiting a comment", async (t) => {
  const target = await channel();
  t.after(target.dispose);
  const { workspaceId, brandId, accountId } = target;
  const postId = await target.delivered("published", 31);
  const unknown = await target.delivered("unknown", 33);
  await pool().query(
    `WITH expired AS (
    UPDATE post_targets SET state='sending',started_at=now()-interval '31 days',checkpoint='old',
      lease_id=gen_random_uuid(),lease_until=now()-interval '30 days',
      remote_id=CASE WHEN post_id=$1 THEN remote_id END, published_at=CASE WHEN post_id=$1 THEN published_at END
    WHERE post_id=ANY($2) RETURNING id,lease_id
  ) INSERT INTO delivery_attempts(id,target_id,operation)
  SELECT lease_id,id,'send' FROM expired`,
    [postId, [postId, unknown]],
  );
  await pool().query(
    `INSERT INTO metric_samples(workspace_id,brand_id,account_id,remote_id,metric,period,value,source,collected_at)
    SELECT $1,$2,$3,'expired-'||n,'views',current_date,1,'youtube',now()-interval '30 days'
    FROM generate_series(1,5001) n`,
    [workspaceId, brandId, accountId],
  );
  const remaining = async () =>
    (await first(pool(), "SELECT count(*)::int AS n FROM metric_samples WHERE account_id=$1", [
      accountId,
    ]))!.n;
  assert.equal(await expireProviderData(), true);
  assert.equal(await remaining(), 1);
  assert.equal(await expireProviderData(), false);
  assert.equal(await remaining(), 0);
  const result = async (id: string) =>
    await first(
      pool(),
      `SELECT t.state, t.checkpoint,t.remote_id,t.remote_url,t.remote_erased_at IS NOT NULL erased, t.error_code,d.outcome,d.finished_at IS NOT NULL finished
 FROM post_targets t JOIN delivery_attempts d ON d.target_id=t.id WHERE t.post_id=$1`,
      [id],
    );
  assert.deepEqual(await result(postId), {
    state: "published",
    checkpoint: null,
    remote_id: null,
    remote_url: null,
    erased: true,
    error_code: "comment_unconfirmed",
    outcome: "published",
    finished: true,
  });
  assert.deepEqual(await result(unknown), {
    state: "uncertain",
    checkpoint: null,
    remote_id: null,
    remote_url: null,
    erased: false,
    error_code: "stale_remote_data",
    outcome: "uncertain",
    finished: true,
  });
});
