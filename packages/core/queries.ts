import type { Content, Input, Target } from "../contracts/index";
import { workerNetworks } from "./cloud/networks";
import { displayState } from "../contracts/index";
import { first, type Db } from "../db/index";
import { ensure, checkAccounts, type Actor } from "./security";

export async function accountList(db: Db, actor: Actor, brandId: string) {
  return (
    await db.query(
      `SELECT id,name,network,state,behavior,last_synced_at AS "lastSyncedAt",sync_error AS "syncError",
 (SELECT g.renew_by FROM oauth_grants g WHERE g.id=grant_id AND g.revoked_at IS NULL) AS "renewBy"
 ${
   actor.kind === "session"
     ? `, CASE WHEN state<>'disconnected' AND profile_checked_at>now()-interval '29 days' THEN profile_handle END AS handle,
   CASE WHEN state<>'disconnected' AND profile_image_at>now()-interval '29 days' THEN profile_image_at END AS "avatarVersion"`
     : ""
 }
 FROM social_accounts WHERE workspace_id=$1 AND brand_id=$2 AND ($3::uuid[] IS NULL OR id=ANY($3))
 AND ($4 OR state<>'disconnected') ORDER BY created_at,id`,
      // The dashboard needs disconnected accounts to remove them from old drafts.
      [actor.workspaceId, brandId, actor.accountIds, actor.kind === "session"],
    )
  ).rows;
}
type StoredPost = {
  id: string;
  brandId: string;
  revision: number;
  content: Content;
  status: string;
  scheduledAt?: Date;
  timezone: string;
  createdAt: Date;
  updatedAt: Date;
  videoId: string | null;
};
const columns = `p.id,p.brand_id AS "brandId",p.revision,p.status,p.timezone,p.scheduled_at AS "scheduledAt",p.created_at AS "createdAt",p.updated_at AS "updatedAt",r.content,
 (SELECT a.id FROM post_media pm JOIN media_assets a ON a.id=pm.media_id WHERE pm.post_id=p.id AND pm.revision=p.revision
  AND a.mime='video/mp4' AND a.status='ready' ORDER BY a.created_at,a.id LIMIT 1) AS "videoId"`;
const common = `FROM posts p JOIN post_revisions r ON p.id=r.post_id AND p.revision=r.revision
 WHERE p.workspace_id=$1 AND p.brand_id=$2 AND ($3::uuid[] IS NULL OR NOT EXISTS(
 SELECT 1 FROM post_targets hidden WHERE hidden.post_id=p.id AND hidden.revision=p.revision AND NOT (hidden.account_id=ANY($3))))`;
export async function findPost(db: Db, actor: Actor, brandId: string, postId: string, lock = false) {
  const post = await first<StoredPost>(
    db,
    `SELECT ${columns} ${common} AND p.id=$4 ${lock ? "FOR UPDATE OF p" : ""}`,
    [actor.workspaceId, brandId, actor.accountIds, postId],
  );
  ensure(post);
  checkAccounts(
    actor,
    post.content.targets.map((t) => t.accountId),
  );
  return post;
}
// Diagnose each queued destination without changing its durable state. The same
// expression powers the overview, calendar filter and post detail.
const coverageJoin = "LEFT JOIN cloud_workspaces coverage ON coverage.workspace_id=w.id";
const readinessJoins = `JOIN brands b ON b.id=t.brand_id JOIN workspaces w ON w.id=t.workspace_id ${coverageJoin}`;
const readiness = `CASE
  WHEN w.paused THEN 'workspace_paused'
  WHEN a.state='paused' THEN 'account_paused'
  WHEN a.state='reconnect' THEN 'account_reconnect'
  WHEN a.state='disconnected' THEN 'account_disconnected'
  WHEN NOT EXISTS (
    SELECT 1 FROM worker_heartbeats worker
    WHERE worker.delivery_enabled AND worker.last_seen_at>now()-interval '45 seconds'
      AND CASE WHEN b.simulated THEN worker.demo_enabled ELSE a.network=ANY(${workerNetworks}) END
  ) THEN 'worker_unavailable'
END`;
const blockedReason = `CASE WHEN t.state='queued' THEN ${readiness} END`;
// Tell the caller before scheduling when nothing would currently deliver the post.
export async function deliveryWarnings(db: Db, accountIds: string[]) {
  const rows = await db.query<{ accountId: string; code: string }>(
    `SELECT * FROM (SELECT a.id AS "accountId",${readiness} AS code
     FROM social_accounts a JOIN brands b ON b.id=a.brand_id JOIN workspaces w ON w.id=a.workspace_id ${coverageJoin}
     WHERE a.id=ANY($1) ORDER BY a.created_at,a.id) checked
     WHERE code IN ('workspace_paused','worker_unavailable')`,
    [accountIds],
  );
  return rows.rows;
}
async function withTargets(db: Db, posts: StoredPost[], history = false, metrics = false) {
  if (!posts.length) return [];
  const targets = await db.query<Target & { postId: string; revision: number }>(
    `SELECT t.id,t.post_id AS "postId",t.revision,t.account_id AS "accountId",a.network,a.name,t.state,t.attempt,${blockedReason} AS "blockedReason",
 t.error_code AS "errorCode",t.remote_id AS "remoteId",t.remote_url AS "remoteUrl",t.native_at AS "nativeAt",t.published_at AS "publishedAt"
 ${
   history
     ? `,COALESCE((SELECT jsonb_agg(jsonb_build_object('operation',d.operation,'startedAt',d.started_at,'outcome',d.outcome,'errorCode',d.error_code) ORDER BY d.started_at)
 FROM delivery_attempts d WHERE d.target_id=t.id),'[]') AS attempts`
     : ""
 }
 ${metrics ? `,COALESCE((SELECT jsonb_agg(sample) FROM (SELECT DISTINCT ON (m.metric) m.metric,m.value::float8 AS value,m.unit,m.source,m.period::text,m.collected_at AS "collectedAt" FROM metric_samples m WHERE m.account_id=t.account_id AND m.remote_id=t.remote_id AND (m.source<>'youtube' OR m.collected_at>=now()-interval '29 days') ORDER BY m.metric,m.period DESC) sample),'[]') AS metrics` : ""}
 FROM post_targets t JOIN social_accounts a ON a.id=t.account_id ${readinessJoins}
 JOIN unnest($1::uuid[],$2::integer[]) selected(id,revision) ON selected.id=t.post_id AND selected.revision=t.revision
 ORDER BY a.created_at,a.id`,
    [posts.map((p) => p.id), posts.map((p) => p.revision)],
  );
  const grouped = new Map<string, Target[]>();
  for (const target of targets.rows) {
    let rows = grouped.get(target.postId);
    if (!rows) grouped.set(target.postId, (rows = []));
    rows.push(target);
  }
  const labels = await db.query<{ postId: string; id: string; name: string; color: string }>(
    `SELECT p.post_id AS "postId",l.id,l.name,l.color FROM post_labels p JOIN labels l ON l.id=p.label_id
     WHERE p.post_id=ANY($1) ORDER BY lower(l.name),l.id`,
    [posts.map((p) => p.id)],
  );
  return posts.map((post) => {
    const targets = grouped.get(post.id) ?? [];
    return {
      ...post,
      state: displayState(targets, post.status),
      targets,
      labels: labels.rows
        .filter((row) => row.postId === post.id)
        .map(({ id, name, color }) => ({ id, name, color })),
    };
  });
}
export async function postDetail(db: Db, actor: Actor, brandId: string, postId: string) {
  const row = await findPost(db, actor, brandId, postId);
  const [post] = await withTargets(db, [row], true, actor.scopes.includes("analytics"));
  return post;
}
export async function calendar(db: Db, actor: Actor, input: Input<"get_calendar">) {
  if (input.accountId) checkAccounts(actor, [input.accountId]);
  const { brandId, limit, offset, from, to, accountId, labelId, network, state, order, search } = input;
  if (from && to) ensure(Date.parse(from) < Date.parse(to), "invalid_range", 422);
  const values: unknown[] = [actor.workspaceId, brandId, actor.accountIds];
  const add = (value: unknown) => {
    values.push(value);
    return "$" + values.length;
  };
  let where = "";
  if (from) where += " AND p.scheduled_at>=" + add(from);
  if (to) where += " AND p.scheduled_at<" + add(to);
  if (labelId)
    where += ` AND EXISTS(SELECT 1 FROM post_labels l WHERE l.post_id=p.id AND l.label_id=${add(labelId)})`;
  if (network || accountId || state || search) {
    let filter = "";
    if (accountId) filter += " AND t.account_id=" + add(accountId);
    if (network) filter += " AND a.network=" + add(network);
    if (search) {
      // Literal substrings, even for %, underscores and backslashes. Match a
      // channel or override only on the destination selected by the other filters.
      const term = "lower(" + add(search) + "::text)";
      filter += ` AND (strpos(lower(r.content->>'title'),${term})>0
        OR strpos(lower(r.content->>'text'),${term})>0 OR strpos(lower(a.name),${term})>0
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(r.content->'targets') v
          WHERE v->>'accountId'=a.id::text AND
          (strpos(lower(v->>'text'),${term})>0 OR strpos(lower(v->>'title'),${term})>0)))`;
    }
    if (state === "issues") filter += " AND t.state IN ('failed','action_required','uncertain')";
    else if (state === "blocked") filter += ` AND ${blockedReason} IS NOT NULL`;
    else if (state === "scheduled") filter += " AND t.state IN ('queued','sending','processing')";
    else if (state === "delivered")
      filter +=
        " AND t.state='published' AND NOT EXISTS(SELECT 1 FROM post_targets s WHERE s.post_id=p.id AND s.revision=p.revision AND s.state!='published')";
    else if (state === "partial")
      filter += ` AND EXISTS(SELECT 1 FROM post_targets s WHERE s.post_id=p.id AND s.revision=p.revision AND s.state='published') AND EXISTS(SELECT 1 FROM post_targets s WHERE s.post_id=p.id AND s.revision=p.revision AND s.state<>'published')`;
    else if (state) filter += " AND t.state=" + add(state);
    const readiness = state === "blocked" ? readinessJoins : "";
    where += ` AND EXISTS(SELECT 1 FROM post_targets t JOIN social_accounts a ON a.id=t.account_id ${readiness} WHERE t.post_id=p.id AND t.revision=p.revision ${filter})`;
  }
  const result = await db.query<StoredPost>(
    `SELECT ${columns} ${common} ${where} ORDER BY ${order === "recent" ? "p.updated_at DESC" : "p.scheduled_at ASC NULLS LAST"},p.id LIMIT ${add(limit + 1)} OFFSET ${add(offset)}`,
    values,
  );
  return {
    items: await withTargets(db, result.rows.slice(0, limit)),
    hasMore: result.rows.length > limit,
  };
}
export async function overview(db: Db, actor: Actor, brandId: string) {
  const counts = await first(
    db,
    `WITH by_post AS (
      SELECT p.id,p.scheduled_at,
       bool_and(t.state='published') AS delivered,
       bool_or(t.state IN ('queued','sending','processing')) AS scheduled,
       bool_or(t.state IN ('action_required','failed','uncertain')) AS issues,
       bool_or(t.state='draft') AS draft,
       count(*) FILTER(WHERE t.state='published') AS published_count,
       count(*) FILTER(WHERE t.state IN ('queued','sending','processing')) AS scheduled_count,
       count(${blockedReason}) AS blocked_count,
       min(t.run_at) FILTER(WHERE t.state='queued' AND t.run_at<=now()) AS oldest
      FROM posts p JOIN post_targets t ON p.id=t.post_id AND t.revision=p.revision
      JOIN social_accounts a ON a.id=t.account_id
      ${readinessJoins}
      WHERE p.workspace_id=$1 AND p.brand_id=$2
      GROUP BY p.id HAVING $3::uuid[] IS NULL OR bool_and(t.account_id=ANY($3))
    ) SELECT count(*) FILTER(WHERE delivered)::int AS published,
     count(*) FILTER(WHERE scheduled)::int AS scheduled,
     count(*) FILTER(WHERE issues)::int AS issues,count(*) FILTER(WHERE draft)::int AS drafts,
     coalesce(sum(published_count),0)::int AS "publishedDeliveries",
     coalesce(sum(scheduled_count),0)::int AS "scheduledDeliveries",
     coalesce(sum(blocked_count),0)::int AS "blockedDeliveries",
     coalesce(array_agg(DISTINCT scheduled_at) FILTER (WHERE scheduled AND scheduled_at BETWEEN now()-interval '1 day' AND now()+interval '8 days'),'{}') AS "upcomingDates",
     coalesce(extract(epoch from now()-min(oldest)),0)::int AS "queueAgeSeconds" FROM by_post`,
    [actor.workspaceId, brandId, actor.accountIds],
  );
  const status = await first(
    db,
    `SELECT w.paused, EXISTS(SELECT 1 FROM worker_heartbeats WHERE last_seen_at>now()-interval '45 seconds') AS "workerOnline",
       EXISTS(SELECT 1 FROM worker_heartbeats worker WHERE last_seen_at>now()-interval '45 seconds'
         AND delivery_enabled AND CASE WHEN b.simulated THEN demo_enabled ELSE cardinality(${workerNetworks})>0 END) AS "deliveryEnabled"
       FROM workspaces w JOIN brands b ON b.workspace_id=w.id ${coverageJoin} WHERE w.id=$1 AND b.id=$2`,
    [actor.workspaceId, brandId],
  );
  return { ...counts, ...status };
}
