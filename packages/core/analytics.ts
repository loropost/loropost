import { cloud } from "./deployment";
import { approvedNetworks } from "./cloud/networks";
import type { Input } from "../contracts/index";
import { pool, transaction, first, type Db } from "../db/index";
import { checkAccounts, ensure, liveNetworks, demoEnabled, type Actor } from "./security";
import { excerpt } from "./text";
import type { Network } from "../providers/contract";
export type Observation = {
  metric: string;
  value: number;
  remoteId?: string;
  period?: string;
  unit?: string;
  timezone?: string;
  remoteTitle?: string;
  format?: string;
};
export type SyncAccount = {
  id: string;
  network: Network;
  name: string;
  simulated: boolean;
  workspaceId: string;
  brandId: string;
  remoteId: string;
  grantId: string;
  authorizationVersion?: number;
  state: string;
  // Read the whole recent history once a day, and only the newest page on other passes.
  deep?: boolean;
};
export type PublishedPost = {
  id: string;
  publishedAt: string;
  title?: string;
  format?: string;
  url?: string;
  // Temporary provider address. Only the re-encoded thumbnail is stored.
  image?: string | null;
  thumbnail?: Buffer;
};
export type Collection = {
  samples: Observation[];
  published?: PublishedPost[];
  // Set after a complete pass: every post published since this instant was listed.
  listedFrom?: string;
  // The same post under two identifiers, as Facebook does with Reels.
  merged?: { from: string; to: string }[];
  warning?: string;
  profileName?: string;
  profileHandle?: string;
  profileImage?: Buffer | null;
  checkedVideos?: { available: string[]; missing: string[] };
};
// Marks a listing that reached the first post of the channel.
export const beginning = "1970-01-01T00:00:00.000Z";
export type Collect = (account: SyncAccount, posts: string[]) => Promise<Collection>;
export async function saveMetrics(db: Db, account: SyncAccount, samples: Observation[]) {
  const source = account.simulated ? "demo" : account.network;
  const unique = new Map<string, Observation>();
  for (const sample of samples) {
    if (!Number.isFinite(sample.value) || Math.abs(sample.value) > Number.MAX_SAFE_INTEGER) continue;
    const period = sample.period || new Date().toISOString().slice(0, 10);
    unique.set(JSON.stringify([sample.remoteId || "", sample.metric, period]), { ...sample, period });
  }
  if (!unique.size) return;
  await db.query(
    `INSERT INTO metric_samples(workspace_id,brand_id,account_id,remote_id,metric,period,value,unit,source,remote_title,format,timezone)
 SELECT $1,$2,$3,coalesce(x."remoteId",''),x.metric,x.period,x.value,coalesce(x.unit,'count'),$4,x."remoteTitle",x.format,coalesce(x.timezone,'UTC') FROM jsonb_to_recordset($5) AS x("remoteId" text,metric text,period date,value numeric,unit text,"remoteTitle" text,format text,timezone text)
 ON CONFLICT(account_id,remote_id,metric,period) DO UPDATE SET value=excluded.value,unit=excluded.unit,collected_at=clock_timestamp(),source=excluded.source,remote_title=coalesce(excluded.remote_title,metric_samples.remote_title),format=coalesce(excluded.format,metric_samples.format),timezone=excluded.timezone`,
    [account.workspaceId, account.brandId, account.id, source, JSON.stringify([...unique.values()])],
  );
}
const targetFormat = `CASE WHEN EXISTS(SELECT 1 FROM post_media pm JOIN media_assets a ON pm.media_id=a.id WHERE pm.post_id=t.post_id AND pm.revision=t.revision AND a.mime='video/mp4') THEN 'video'
 WHEN EXISTS(SELECT 1 FROM post_media pm WHERE pm.post_id=t.post_id AND pm.revision=t.revision) THEN 'image' ELSE 'text' END`;

async function mergePosts(db: Db, account: SyncAccount, merged: { from: string; to: string }[]) {
  if (!merged.length) return;
  const aliases = new Map<string, string | null>();
  const targets = new Set<string>();
  for (const { from, to } of merged) {
    if (!from || !to || from === to) continue;
    aliases.set(from, aliases.has(from) && aliases.get(from) !== to ? null : to);
    targets.add(to);
  }
  const pairsToMove = Array.from(aliases, ([from, to]) => ({ from, to })).filter(
    ({ from, to }) => to && !targets.has(from),
  );
  if (!pairsToMove.length) return;
  const values = [account.id, JSON.stringify(pairsToMove)];
  const pairs = `jsonb_to_recordset($2) AS x("from" text,"to" text)`;
  // Preserve the canonical series. Several historical page-post aliases
  // can have the same metric and day for one Reel. Move the newest sample
  // for any missing point without overwriting an existing video reading.
  await db.query(
    `WITH moved AS (
      DELETE FROM metric_samples m USING ${pairs} WHERE m.account_id=$1 AND m.remote_id=x."from"
      RETURNING m.*,x."to" AS canonical
    )
    INSERT INTO metric_samples(workspace_id,brand_id,account_id,remote_id,metric,period,value,unit,source,collected_at,remote_title,format,timezone)
    SELECT workspace_id,brand_id,account_id,canonical,metric,period,value,unit,source,collected_at,remote_title,'video',timezone
    FROM moved ORDER BY collected_at DESC,remote_id
    ON CONFLICT(account_id,remote_id,metric,period) DO NOTHING`,
    values,
  );
  await db.query(
    `DELETE FROM remote_posts p USING ${pairs} WHERE p.account_id=$1 AND p.remote_id=x."from"`,
    values,
  );
}

export async function savePublished(db: Db, account: SyncAccount, report: Collection) {
  const posts = [...new Map((report.published ?? []).map((post) => [post.id, post])).values()];
  if (posts.length)
    await db.query(
      `INSERT INTO remote_posts(workspace_id,brand_id,account_id,remote_id,published_at,title,format,url,thumbnail,thumbnail_at)
      SELECT $1,$2,$3,x.id,x."publishedAt",x.title,x.format,x.url,decode(x.picture,'base64'),
        CASE WHEN x.picture IS NOT NULL THEN clock_timestamp() END
      FROM jsonb_to_recordset($4) AS x(id text,"publishedAt" timestamptz,title text,format text,url text,picture text)
      ON CONFLICT(account_id,remote_id) DO UPDATE SET published_at=excluded.published_at,
        title=coalesce(excluded.title,remote_posts.title),format=coalesce(excluded.format,remote_posts.format),
        url=coalesce(excluded.url,remote_posts.url),thumbnail=coalesce(excluded.thumbnail,remote_posts.thumbnail),
        thumbnail_at=coalesce(excluded.thumbnail_at,remote_posts.thumbnail_at),seen_at=clock_timestamp()`,
      [
        account.workspaceId,
        account.brandId,
        account.id,
        JSON.stringify(
          posts.map(({ id, publishedAt, title, format, url, thumbnail }) => ({
            id,
            publishedAt,
            title: title && excerpt(title, 200),
            format,
            url,
            picture: thumbnail?.toString("base64"),
          })),
        ),
      ],
    );
  // Simulated channels and LinkedIn have no listing. Their local receipts are the inventory.
  if (account.simulated || account.network === "linkedin")
    await db.query(
      `INSERT INTO remote_posts(workspace_id,brand_id,account_id,remote_id,published_at,title,format,url)
      SELECT t.workspace_id,t.brand_id,t.account_id,t.remote_id,t.published_at,
        left(coalesce(nullif(r.content->>'title',''),r.content->>'text'),200),${targetFormat},t.remote_url
      FROM post_targets t JOIN post_revisions r ON r.post_id=t.post_id AND r.revision=t.revision
      WHERE t.account_id=$1 AND t.state='published' AND t.remote_id IS NOT NULL ON CONFLICT DO NOTHING`,
      [account.id],
    );
  if (!report.listedFrom) return;
  // A complete listing also tells which posts were removed from the network.
  if (posts.length && account.network !== "youtube")
    await db.query(
      "DELETE FROM remote_posts WHERE account_id=$1 AND published_at>=$2 AND remote_id<>ALL($3)",
      [account.id, report.listedFrom, posts.map((post) => post.id)],
    );
  await db.query(
    "UPDATE social_accounts SET posts_from=$2,posts_checked_at=clock_timestamp() WHERE id=$1",
    [account.id, report.listedFrom],
  );
}
async function postsToCheck(account: SyncAccount): Promise<string[]> {
  const result = await pool().query<{ remote_id: string }>(
    account.network === "youtube" && !account.simulated
      ? `WITH recent AS (
    SELECT remote_id FROM post_targets WHERE account_id=$1 AND state='published' AND remote_id IS NOT NULL
    ORDER BY published_at DESC LIMIT 20
  ), older AS (
    SELECT remote_id FROM post_targets WHERE account_id=$1 AND state='published' AND remote_id IS NOT NULL
       AND remote_id NOT IN (SELECT remote_id FROM recent)
    ORDER BY coalesce(remote_checked_at,published_at),id LIMIT 30
  )
  SELECT remote_id FROM recent UNION ALL SELECT remote_id FROM older`
      : "SELECT remote_id FROM post_targets WHERE account_id=$1 AND state='published' AND remote_id IS NOT NULL ORDER BY published_at DESC LIMIT 50",
    [account.id],
  );
  return result.rows.map((row) => row.remote_id);
}

async function confirmYouTube(db: Db, account: SyncAccount, report: Collection) {
  const checked = report.checkedVideos;
  if (!checked) return;
  if (checked.available.length)
    await db.query(
      "UPDATE post_targets SET remote_checked_at=clock_timestamp() WHERE account_id=$1 AND remote_id=ANY($2) AND state='published'",
      [account.id, checked.available],
    );
  if (!checked.missing.length) return;
  // Give a newly published video time to become readable. Never erase on a failed lookup.
  await db.query(
    `DELETE FROM metric_samples m WHERE m.account_id=$1 AND m.remote_id=ANY($2) AND NOT EXISTS(
   SELECT 1 FROM post_targets t WHERE t.account_id=m.account_id AND t.remote_id=m.remote_id AND t.published_at>now()-interval '1 day')`,
    [account.id, checked.missing],
  );
  await db.query("DELETE FROM remote_posts WHERE account_id=$1 AND remote_id=ANY($2)", [
    account.id,
    checked.missing,
  ]);
  await db.query(
    `UPDATE post_targets SET remote_id=NULL,remote_url=NULL,remote_checked_at=NULL,remote_erased_at=now(),checkpoint=NULL
   WHERE account_id=$1 AND remote_id=ANY($2) AND state='published' AND published_at<=now()-interval '1 day'`,
    [account.id, checked.missing],
  );
}

// Validate the lease on both success and failure. A disabled workspace
// must not acquire fresh profile data or a spurious reconnect requirement.
async function currentSync(db: Db, account: SyncAccount & { syncLease: string }) {
  const available = account.simulated ? demoEnabled() : liveNetworks().includes(account.network);
  const scope = await first(
    db,
    `SELECT a.state='active' AND a.grant_id IS NOT DISTINCT FROM $2
    AND a.sync_lease_until>clock_timestamp() AND a.authorization_version=$4 AND $5::boolean
    AND workspace_available(a.workspace_id,${cloud()})
    AND ($6::boolean OR EXISTS(SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=a.workspace_id AND c.status IN ('internal','review'))) AS allowed
    FROM social_accounts a WHERE a.id=$1 AND a.sync_lease_id=$3 FOR UPDATE OF a`,
    [
      account.id,
      account.grantId,
      account.syncLease,
      account.authorizationVersion,
      available,
      !cloud() || account.simulated || approvedNetworks().includes(account.network),
    ],
  );
  if (scope?.allowed) return true;
  if (scope)
    await db.query(
      `UPDATE social_accounts SET sync_lease_id=NULL,sync_lease_until=NULL,
       next_sync_at=CASE WHEN state='active' THEN coalesce(next_sync_at,now()) ELSE next_sync_at END WHERE id=$1 AND sync_lease_id=$2`,
      [account.id, account.syncLease],
    );
  return false;
}

export async function syncOne(collect?: Collect) {
  const account = await first<SyncAccount & { syncLease: string }>(
    pool(),
    `WITH claim AS (SELECT a.id,b.simulated FROM social_accounts a JOIN brands b ON b.id=a.brand_id
 WHERE workspace_available(a.workspace_id,${cloud()})
 AND (${!cloud()} OR b.simulated OR a.network=ANY($3::text[]) OR EXISTS(SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=a.workspace_id AND c.status IN ('internal','review')))
 AND a.state='active' AND ((a.next_sync_at<=now() AND a.sync_lease_id IS NULL) OR a.sync_lease_until<=now())
 AND ((b.simulated AND $1) OR (NOT b.simulated AND a.network=ANY($2)))
 ORDER BY coalesce(a.next_sync_at,a.sync_lease_until),a.id FOR UPDATE OF a SKIP LOCKED LIMIT 1)
 UPDATE social_accounts a SET next_sync_at=NULL,sync_lease_id=gen_random_uuid(),sync_lease_until=clock_timestamp()+interval '10 minutes'
 FROM claim WHERE a.id=claim.id RETURNING a.id,a.state,a.network,a.name,claim.simulated,a.workspace_id AS "workspaceId",a.brand_id AS "brandId",a.remote_id AS "remoteId",a.grant_id AS "grantId",a.authorization_version AS "authorizationVersion",a.sync_lease_id AS "syncLease",
 (a.posts_checked_at IS NULL OR a.posts_checked_at<now()-interval '20 hours') AS deep`,
    [demoEnabled(), collect ? liveNetworks() : [], approvedNetworks()],
  );
  if (!account) return false;
  try {
    const posts = await postsToCheck(account);
    const report: Collection = account.simulated
      ? { samples: await demoSamples(account, posts), listedFrom: beginning }
      : await collect!(account, posts);
    const { samples, warning } = report;
    await transaction(async (db) => {
      if (!(await currentSync(db, account))) return;
      if (!account.simulated) {
        // The lease above prevents late profile responses undoing a disconnect.
        if (report.profileName || report.profileImage !== undefined) {
          await db.query(
            `UPDATE social_accounts SET name=coalesce($2,name),profile_handle=$3,profile_checked_at=clock_timestamp(),
              profile_image=CASE WHEN $4 THEN $5::bytea ELSE profile_image END,
              profile_image_at=CASE WHEN NOT $4 THEN profile_image_at WHEN $5::bytea IS NOT NULL THEN clock_timestamp() END
             WHERE id=$1`,
            [
              account.id,
              excerpt(report.profileName?.trim() ?? "", 128) || null,
              report.profileHandle ?? null,
              report.profileImage !== undefined,
              report.profileImage ?? null,
            ],
          );
        }
        await mergePosts(db, account, report.merged ?? []);
      }
      await saveMetrics(db, account, samples);
      await savePublished(db, account, report);
      if (account.network === "youtube" && !account.simulated)
        await confirmYouTube(db, account, report);
      await db.query(
        `UPDATE social_accounts SET last_synced_at=now(),sync_error=$2,next_sync_at=least(next_sync_at,now()+interval '6 hours'),
        sync_lease_id=NULL,sync_lease_until=NULL WHERE id=$1`,
        // LinkedIn never measures personal profiles, so an empty result is not a fault there.
        [
          account.id,
          warning ||
            (samples.length ||
            (account.network === "linkedin" && account.remoteId.startsWith("person-"))
              ? null
              : "unavailable"),
        ],
      );
    });
  } catch (error) {
    const reason =
      error instanceof Error &&
      ["permission_denied", "reconnect", "rate_limited", "unavailable"].includes(error.message)
        ? error.message
        : "sync_failed";
    const delay = error instanceof Error && "delay" in error ? Number(error.delay) : 0;
    const retry =
      reason === "rate_limited" && Number.isFinite(delay) && delay > 0
        ? Math.max(30, Math.min(delay, 86400))
        : 3600;
    await transaction(async (db) => {
      if (!(await currentSync(db, account))) return;
      await db.query(
        `UPDATE social_accounts SET sync_error=$2,next_sync_at=now()+$5*interval '1 second',
      state=CASE WHEN $2='reconnect' THEN 'reconnect' ELSE state END,
      sync_lease_id=NULL,sync_lease_until=NULL WHERE id=$1 AND state='active' AND grant_id IS NOT DISTINCT FROM $3
      AND sync_lease_id=$4 AND sync_lease_until>clock_timestamp()`,
        [account.id, reason, account.grantId, account.syncLease, retry],
      );
    });
  }
  return true;
}
async function demoSamples(account: SyncAccount, posts: string[]): Promise<Observation[]> {
  const latest = (
    await pool().query<Observation>(
      `SELECT DISTINCT ON (remote_id,metric) remote_id AS "remoteId",metric,value::float8 AS value,format,remote_title AS "remoteTitle"
    FROM metric_samples WHERE source='demo' AND account_id=$1 AND remote_id=ANY($2)
    ORDER BY remote_id,metric,period DESC`,
      [account.id, ["", ...posts]],
    )
  ).rows;
  const known = new Set(latest.map(({ remoteId }) => remoteId));
  return [
    ...latest,
    ...(known.has("") ? [] : [{ metric: "followers", value: 2854 }]),
    ...posts
      .filter((id) => !known.has(id))
      .flatMap((remoteId, index) => [
        { remoteId, metric: "views", value: 1875 + index * 134 },
        { remoteId, metric: "likes", value: 123 + index * 11 },
        { remoteId, metric: "comments", value: 9 + index },
      ]),
  ];
}
const lastDay = `CASE WHEN m.source='youtube' AND m.timezone='America/Los_Angeles' THEN (now() AT TIME ZONE 'America/Los_Angeles')::date-1 ELSE current_date END`;
export async function analytics(
  db: Db,
  actor: Actor,
  input: Input<"get_analytics">,
  mode: "get_analytics" | "get_timeseries" | "get_top_posts" | "export_analytics",
) {
  checkAccounts(actor, [input.accountId]);
  const { accountId, brandId, days, format } = input;
  const account = await first(
    db,
    `SELECT a.network,a.name,a.sync_error AS "syncError",a.last_synced_at AS "lastSyncedAt",a.state,b.simulated FROM social_accounts a JOIN brands b ON a.brand_id=b.id WHERE a.workspace_id=$1 AND a.brand_id=$2 AND a.id=$3`,
    [actor.workspaceId, brandId, accountId],
  );
  ensure(account);
  ensure(account.state !== "disconnected", "disconnected", 410);
  if (mode === "export_analytics")
    ensure(account.simulated || account.network !== "youtube", "export_restricted", 403);
  const metric = "metric" in input ? input.metric : null;
  const values = [actor.workspaceId, brandId, accountId, days, input.remoteId ?? "", metric, format];
  const where = ` FROM metric_samples m WHERE m.workspace_id=$1 AND m.brand_id=$2 AND m.account_id=$3
 AND m.period>=current_date-($4::int+1) AND m.period<=current_date
 AND m.period BETWEEN (${lastDay})-($4::int-1) AND (${lastDay})
 AND (m.source<>'youtube' OR m.collected_at>=now()-interval '29 days')
 AND ($6::text IS NULL OR m.metric=$6)
 AND ($7::text IS NULL OR m.format=$7 OR EXISTS(SELECT 1 FROM post_targets t WHERE t.account_id=m.account_id AND t.remote_id=m.remote_id AND
 ${targetFormat}=$7))`;
  const fields = `m.remote_title AS "remoteTitle",m.format,m.timezone,m.metric,m.value::float8 AS value,m.period::text AS period,m.unit,m.source,m.remote_id AS "remoteId",m.collected_at AS "collectedAt"`;
  const top = mode === "get_top_posts";
  const query = top
    ? `SELECT * FROM (SELECT DISTINCT ON (m.remote_id) ${fields} ${where} AND m.remote_id<>'' AND ($5::text='' OR m.remote_id=$5) ORDER BY m.remote_id,m.period DESC) latest ORDER BY value DESC,"remoteId" LIMIT 20`
    : `SELECT ${fields} ${where} AND m.remote_id=$5 ORDER BY m.period,m.metric LIMIT 2000`;
  const items = (await db.query(query, values)).rows;
  const availability =
    account.syncError ||
    (!account.lastSyncedAt ? "pending" : items.length ? "available" : "unavailable");
  return { account, availability, items, days };
}

// The owner dashboard reads the selected channels in batches. Keep series, post
// identifiers and permissions scoped to the originating channel throughout.
export async function dashboard(
  db: Db,
  actor: Actor,
  input: Input<"get_analytics_dashboard">,
  exporting: boolean,
) {
  const { brandId, accountId, network, remoteId, days, through } = input;
  // An explicit calendar range uses its literal dates, including for daily reports.
  // Relative periods follow the provider's last completed reporting day instead.
  const offsetDays = through
    ? (Date.parse(new Date().toISOString().slice(0, 10)) - Date.parse(through)) / 86400000
    : input.offsetDays;
  ensure(
    offsetDays >= 0 && offsetDays <= 3650 && (!through || !input.offsetDays),
    "invalid_input",
    422,
  );
  ensure(!remoteId || accountId, "invalid_input", 422);
  if (accountId) checkAccounts(actor, [accountId]);
  const channels = (
    await db.query<{ id: string; restricted: boolean }>(
      `SELECT a.id, (a.network='youtube' AND NOT b.simulated) AS restricted
     FROM social_accounts a JOIN brands b ON a.brand_id=b.id AND a.workspace_id=b.workspace_id
     WHERE a.workspace_id=$1 AND a.brand_id=$2 AND a.state<>'disconnected'
       AND ($3::uuid IS NULL OR a.id=$3) AND ($4::text IS NULL OR a.network=$4)
       AND ($5::uuid[] IS NULL OR a.id=ANY($5)) FOR SHARE OF a`,
      [actor.workspaceId, brandId, accountId, network, actor.accountIds],
    )
  ).rows;
  if (accountId) ensure(channels.length);
  const ids = channels
    .filter((channel) => !exporting || !channel.restricted)
    .map((channel) => channel.id);
  if (exporting) ensure(ids.length, "export_restricted", 403);
  const dates = await first(
    db,
    `SELECT (current_date-$1::int)::text AS "end",
    coalesce($2::date, (now() AT TIME ZONE 'America/Los_Angeles')::date-1-$1::int)::text AS "pacificEnd"`,
    [offsetDays, through],
  );
  const params = [actor.workspaceId, brandId, ids, days, offsetDays, exporting];
  const scope = `m.workspace_id=$1 AND m.brand_id=$2 AND m.account_id=ANY($3::uuid[])
    AND m.period<=current_date-$5::int
    AND (m.source<>'youtube' OR (NOT $6::boolean AND m.collected_at>=now()-interval '29 days'))`;
  const fields = `m.account_id AS "accountId",m.remote_id AS "remoteId",m.remote_title AS "remoteTitle",
    m.format,m.timezone,m.metric,m.value::float8 AS value,m.period::text AS period,m.unit,m.source,m.collected_at AS "collectedAt"`;
  const end = `coalesce($8::date,(${lastDay})-$5::int)`;
  const items = (
    await db.query(
      `SELECT ${fields}, m.period <= ${end}-$4::int AS previous
     FROM metric_samples m WHERE ${scope} AND m.remote_id=$7 AND m.period<=(${lastDay})
       AND m.period>=current_date-$5::int-($4::int*2+1)
       AND m.period BETWEEN ${end}-(CASE WHEN $6 OR m.source='youtube' THEN $4::int ELSE $4::int*2 END-1) AND ${end}
     ORDER BY m.period,m.metric`,
      [...params, remoteId ?? "", through],
    )
  ).rows;
  if (remoteId) return { ...dates, items, published: [], gains: [], coverage: [] };
  const fresh =
    "(m.source<>'youtube' OR (NOT $4::boolean AND m.collected_at>=now()-interval '29 days'))";
  const windows = [ids, dates!.end, days, exporting];
  // Both periods, with a day of margin on each side. The reader groups them by local date.
  const published = (
    await db.query(
      `SELECT p.account_id AS "accountId",p.remote_id AS "remoteId",p.title,p.format,p.url,p.published_at AS "publishedAt",
      extract(epoch FROM p.thumbnail_at)::float8 AS thumbnail,own.media_id AS "mediaId",coalesce(latest.metrics,'{}') AS metrics
    FROM remote_posts p
    LEFT JOIN LATERAL (SELECT jsonb_object_agg(metric,value) AS metrics FROM (
      SELECT DISTINCT ON (m.metric) m.metric,m.value::float8 AS value FROM metric_samples m
      WHERE m.account_id=p.account_id AND m.remote_id=p.remote_id AND ${fresh}
      ORDER BY m.metric,m.period DESC) last) latest ON true
    LEFT JOIN LATERAL (SELECT pm.media_id FROM post_targets t
      JOIN post_revisions r ON r.post_id=t.post_id AND r.revision=t.revision
      JOIN post_media pm ON pm.post_id=t.post_id AND pm.revision=t.revision
      JOIN media_assets a ON a.id=pm.media_id AND a.status='ready'
      WHERE t.account_id=p.account_id AND t.remote_id=p.remote_id
      ORDER BY pm.media_id::text=coalesce(r.content->>'coverId','') DESC LIMIT 1) own ON p.thumbnail IS NULL
    WHERE p.account_id=ANY($1::uuid[]) AND p.published_at>=($2::date-($3::int*2+1))::timestamptz
      AND p.published_at<($2::date+2)::timestamptz
    ORDER BY p.published_at DESC,p.remote_id LIMIT 3000`,
      windows,
    )
  ).rows;
  // What each channel gained per day is the difference between consecutive readings of its
  // posts. A first reading only counts for a post published that day or the day before.
  const gains = (
    await db.query(
      `SELECT "accountId",metric,period::text,sum(gain)::float8 AS value FROM (
      SELECT m.account_id AS "accountId",m.metric,m.period,coalesce(
        m.value-lag(m.value) OVER (PARTITION BY m.account_id,m.remote_id,m.metric ORDER BY m.period),
        CASE WHEN p.published_at>=(m.period-1)::timestamptz THEN m.value END) AS gain
      FROM metric_samples m LEFT JOIN remote_posts p USING(account_id,remote_id)
      WHERE m.account_id=ANY($1::uuid[]) AND m.remote_id<>'' AND ${fresh}
        AND m.metric IN ('views','impressions','likes','reactions','comments','shares','saves')
        AND m.period>$2::date-($3::int*2+15) AND m.period<=$2::date) daily
    WHERE gain IS NOT NULL AND period>$2::date-$3::int*2
    GROUP BY 1,2,3 ORDER BY 3,1,2`,
      windows,
    )
  ).rows;
  const coverage = (
    await db.query(
      `SELECT a.id AS "accountId",a.posts_from AS "listedFrom",
      (SELECT min(m.period)::text FROM metric_samples m WHERE m.account_id=a.id AND m.remote_id<>'') AS "measuredFrom"
    FROM social_accounts a WHERE a.id=ANY($1::uuid[])`,
      [ids],
    )
  ).rows;
  return { ...dates, items, published, gains, coverage };
}
