import type { Input } from "../contracts/index";
import { pool, transaction, first, type Db } from "../db/index";
import { checkAccounts, ensure, liveNetworks, demoEnabled, type Actor } from "./security";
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
  state: string;
};
export type Collection = {
  samples: Observation[];
  warning?: string;
  profileName?: string;
  profileHandle?: string;
  profileImage?: Buffer | null;
  checkedVideos?: { available: string[]; missing: string[] };
};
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
  await db.query(
    `UPDATE post_targets SET remote_id=NULL,remote_url=NULL,remote_checked_at=NULL,remote_erased_at=now(),checkpoint=NULL
   WHERE account_id=$1 AND remote_id=ANY($2) AND state='published' AND published_at<=now()-interval '1 day'`,
    [account.id, checked.missing],
  );
}

export async function syncOne(collect?: Collect) {
  const account = await first<SyncAccount & { syncLease: string }>(
    pool(),
    `WITH claim AS (SELECT a.id,b.simulated FROM social_accounts a JOIN brands b ON b.id=a.brand_id
 WHERE a.state='active' AND ((a.next_sync_at<=now() AND a.sync_lease_id IS NULL) OR a.sync_lease_until<=now())
 AND ((b.simulated AND $1) OR (NOT b.simulated AND a.network=ANY($2)))
 ORDER BY coalesce(a.next_sync_at,a.sync_lease_until),a.id FOR UPDATE OF a SKIP LOCKED LIMIT 1)
 UPDATE social_accounts a SET next_sync_at=NULL,sync_lease_id=gen_random_uuid(),sync_lease_until=clock_timestamp()+interval '10 minutes'
 FROM claim WHERE a.id=claim.id RETURNING a.id,a.state,a.network,a.name,claim.simulated,a.workspace_id AS "workspaceId",a.brand_id AS "brandId",a.remote_id AS "remoteId",a.grant_id AS "grantId",a.sync_lease_id AS "syncLease"`,
    [demoEnabled(), collect ? liveNetworks() : []],
  );
  if (!account) return false;
  try {
    const posts = await postsToCheck(account);
    const report: Collection = account.simulated
      ? { samples: await demoSamples(account, posts) }
      : await collect!(account, posts);
    const { samples, warning } = report;
    await transaction(async (db) => {
      if (
        !(await first(
          db,
          "SELECT 1 FROM social_accounts WHERE id=$1 AND state='active' AND grant_id IS NOT DISTINCT FROM $2 AND sync_lease_id=$3 AND sync_lease_until>clock_timestamp() FOR UPDATE",
          [account.id, account.grantId, account.syncLease],
        ))
      )
        return;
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
              report.profileName?.trim().slice(0, 128) || null,
              report.profileHandle ?? null,
              report.profileImage !== undefined,
              report.profileImage ?? null,
            ],
          );
        }
        if (account.network === "youtube") await confirmYouTube(db, account, report);
      }
      await saveMetrics(db, account, samples);
      await db.query(
        `UPDATE social_accounts SET last_synced_at=now(),sync_error=$2,next_sync_at=least(next_sync_at,now()+interval '6 hours'),
        sync_lease_id=NULL,sync_lease_until=NULL WHERE id=$1`,
        [account.id, warning || (samples.length ? null : "unavailable")],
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
    await pool().query(
      `UPDATE social_accounts SET sync_error=$2,next_sync_at=now()+$5*interval '1 second',
      state=CASE WHEN $2='reconnect' THEN 'reconnect' ELSE state END,
      sync_lease_id=NULL,sync_lease_until=NULL WHERE id=$1 AND state='active' AND grant_id IS NOT DISTINCT FROM $3
      AND sync_lease_id=$4 AND sync_lease_until>clock_timestamp()`,
      [account.id, reason, account.grantId, account.syncLease, retry],
    );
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
  const lastDay = `CASE WHEN m.source='youtube' AND m.timezone='America/Los_Angeles' THEN (now() AT TIME ZONE 'America/Los_Angeles')::date-1 ELSE current_date END`;
  const where = ` FROM metric_samples m WHERE m.workspace_id=$1 AND m.brand_id=$2 AND m.account_id=$3
 AND m.period>=current_date-($4::int+1) AND m.period<=current_date
 AND m.period BETWEEN (${lastDay})-($4::int-1) AND (${lastDay})
 AND (m.source<>'youtube' OR m.collected_at>=now()-interval '29 days')
 AND ($6::text IS NULL OR m.metric=$6)
 AND ($7::text IS NULL OR m.format=$7 OR EXISTS(SELECT 1 FROM post_targets t WHERE t.account_id=m.account_id AND t.remote_id=m.remote_id AND
 CASE WHEN EXISTS(SELECT 1 FROM post_media pm JOIN media_assets a ON pm.media_id=a.id WHERE pm.post_id=t.post_id AND pm.revision=t.revision AND a.mime='video/mp4') THEN 'video'
 WHEN EXISTS(SELECT 1 FROM post_media pm WHERE pm.post_id=t.post_id AND pm.revision=t.revision) THEN 'image' ELSE 'text' END=$7))`;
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
