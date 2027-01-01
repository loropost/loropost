import type { Db } from "../db/index";
import { first } from "../db/index";
import { workerNetworks } from "./cloud/networks";
import type { Actor } from "./security";
import type { Brand, Network } from "../contracts/index";

type NetworkReport = {
  network: Network;
  accounts: number;
  reconnect: number;
  syncErrors: number;
  lastSync: string | null;
  due: number;
  failed: number;
  review: number;
  processing: number;
  completed: number;
  limited: number;
  samples: number;
  medianSeconds: number | null;
  p95Seconds: number | null;
  available: boolean;
};
type NativeReservation = {
  postId: string;
  brandId: string;
  brandName: string;
  account: string;
  nativeAt: string;
  state: string;
  started: boolean;
};
export type Monitoring = {
  workers: number;
  enabled: number;
  pendingRevocations: number;
  usedBytes: number;
  reservedBytes: number;
  pending: number;
  budgetBytes: number | null;
  monthlyStorageUSD: number | null;
  latestHeartbeat: string | null;
  networks: NetworkReport[];
  native: NativeReservation[];
  nativeCount: number;
};

export async function monitor(db: Db, actor: Actor, brand: Brand): Promise<Monitoring> {
  const params = [actor.workspaceId, brand.id];
  const system = await first<
    Pick<Monitoring, "workers" | "enabled" | "latestHeartbeat" | "pendingRevocations">
  >(
    db,
    `SELECT
   count(*) FILTER(WHERE last_seen_at>now()-interval '45 seconds')::int AS workers,
   count(*) FILTER(WHERE delivery_enabled AND last_seen_at>now()-interval '45 seconds'
    AND CASE WHEN $2::boolean THEN demo_enabled ELSE cardinality(${workerNetworks})>0 END)::int AS enabled,
   max(last_seen_at) AS "latestHeartbeat",
   (SELECT count(*)::int FROM pending_revocations r JOIN oauth_grants g ON g.id=r.grant_id WHERE g.workspace_id=$1) AS "pendingRevocations"
   FROM worker_heartbeats worker LEFT JOIN cloud_workspaces coverage ON coverage.workspace_id=$1`,
    [actor.workspaceId, brand.simulated],
  );
  const space = await first<Pick<Monitoring, "usedBytes" | "reservedBytes" | "pending">>(
    db,
    `SELECT
   coalesce(sum(size_bytes) FILTER(WHERE status='ready'),0)::float8 AS "usedBytes",
   coalesce(sum(size_bytes),0)::float8 AS "reservedBytes",
   count(*) FILTER(WHERE status IN ('uploading','verifying'))::int AS pending
   FROM media_assets WHERE workspace_id=$1 AND status!='deleted'`,
    [actor.workspaceId],
  );
  const networks = await db.query<NetworkReport>(
    `WITH accounts AS (
   SELECT id,network,state,sync_error,last_synced_at
   FROM social_accounts WHERE workspace_id=$1 AND brand_id=$2 AND state<>'disconnected'
 ), destinations AS (
   SELECT network,count(*)::int AS accounts,count(*) FILTER(WHERE state='reconnect')::int AS reconnect,
    count(*) FILTER(WHERE sync_error IS NOT NULL)::int AS "syncErrors",max(last_synced_at) AS "lastSync"
   FROM accounts GROUP BY network
 ), targets AS (
   SELECT a.network,t.id,t.state,t.run_at,t.published_at,
    CASE WHEN t.native_at IS NULL AND p.scheduled_at>=now()-interval '24 hours' AND t.started_at IS NOT NULL THEN
     greatest(0,extract(epoch from t.started_at-p.scheduled_at)) END AS lag
   FROM post_targets t JOIN posts p ON p.id=t.post_id AND p.revision=t.revision JOIN accounts a ON t.account_id=a.id
   WHERE t.workspace_id=$1 AND t.brand_id=$2 AND (t.state IN ('queued','sending','processing','failed','action_required','uncertain') OR
    t.started_at>=now()-interval '24 hours' OR (t.state='published' AND t.published_at>=now()-interval '24 hours'))
 ), limits AS (
    SELECT a.network,count(*)::int AS hits
    FROM delivery_attempts d JOIN post_targets t ON t.id=d.target_id JOIN accounts a ON a.id=t.account_id
    WHERE d.error_code='rate_limited' AND d.started_at>=now()-interval '24 hours' GROUP BY a.network
 )
 SELECT d.*,
    count(*) FILTER(WHERE t.state='queued' AND t.run_at<=now())::int AS due,
    count(*) FILTER(WHERE t.state='failed')::int AS failed,
    count(*) FILTER(WHERE t.state IN ('uncertain','action_required'))::int AS review,
    count(*) FILTER(WHERE t.state IN ('sending','processing'))::int AS processing,
    count(*) FILTER(WHERE t.state='published' AND t.published_at>=now()-interval '24 hours')::int AS completed,
    count(t.lag)::int AS samples,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY t.lag) AS "medianSeconds",
    percentile_cont(0.95) WITHIN GROUP (ORDER BY t.lag) AS "p95Seconds",coalesce(l.hits,0) AS limited,
    EXISTS(SELECT 1 FROM worker_heartbeats worker LEFT JOIN cloud_workspaces coverage ON coverage.workspace_id=$1
     WHERE worker.delivery_enabled AND worker.last_seen_at>now()-interval '45 seconds'
     AND CASE WHEN $3::boolean THEN worker.demo_enabled ELSE d.network=ANY(${workerNetworks}) END) AS available
 FROM destinations d LEFT JOIN targets t ON d.network=t.network LEFT JOIN limits l ON l.network=d.network
 GROUP BY d.network,d.accounts,d.reconnect,d."syncErrors",d."lastSync",l.hits ORDER BY d.network`,
    [...params, brand.simulated],
  );
  // Pausing a workspace cannot undo a publication already entrusted to a provider.
  const native = await db.query<NativeReservation & { total: number }>(
    `SELECT b.name AS "brandName",t.brand_id AS "brandId",t.post_id AS "postId",
    a.name AS account,t.native_at AS "nativeAt",t.state,(t.checkpoint IS NOT NULL OR t.state='sending') AS started,count(*) OVER()::int AS total
   FROM post_targets t JOIN brands b ON t.brand_id=b.id JOIN social_accounts a ON t.account_id=a.id
   WHERE t.workspace_id=$1 AND t.native_at IS NOT NULL AND t.state NOT IN ('cancelled','published','failed')
   ORDER BY t.native_at,t.id LIMIT 30`,
    [actor.workspaceId],
  );
  const limit = Number(process.env.MAX_STORAGE_MB);
  const price = Number(process.env.STORAGE_USD_PER_GB_MONTH);
  return {
    ...system!,
    ...space!,
    networks: networks.rows,
    nativeCount: native.rows[0]?.total || 0,
    native: native.rows.map(({ total, ...item }) => item),
    budgetBytes: Number.isSafeInteger(limit) && limit > 0 ? limit * 1048576 : null,
    monthlyStorageUSD: Number.isFinite(price) && price > 0 ? (price * space!.usedBytes) / 1e9 : null,
  };
}
