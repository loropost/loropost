import { type Db, first, pool, transaction } from "../db/index";
import { digest, ensure, liveNetworks, unseal, seal, nonce } from "../core/security";
import {
  type Credentials,
  credentials,
  tokenResponse,
  request,
  query,
  client,
  instagramConfigId,
  tiktok,
  form,
  remote,
  responseText,
  ProviderError,
} from "./http";
import { accountPermissions } from "./permissions";
import type { Network } from "./contract";
const linkedinToken = "https://www.linkedin.com/oauth/v2/accessToken";
// Some grants cannot be renewed in the background. Show their real deadline to the owner.
export function renewalDeadline(network: Network, auth: Credentials) {
  const fixed = !!auth.instagram || (network === "linkedin" && !auth.refresh);
  const at = auth.renewBy ?? (fixed ? auth.expires : undefined);
  return at ? new Date(at) : null;
}
type Principal = {
  remoteId?: string;
  authorizationVersion?: number;
  grantId: string | null;
  workspaceId: string;
  brandId: string;
  accountId: string;
  network: Network;
};
export async function freshCredentials(network: Network, auth: Credentials) {
  if (network === "instagram") {
    if (auth.instagram || instagramConfigId()) throw new ProviderError("reconnect");
    const token = await request(
      tokenResponse,
      query("https://graph.instagram.com/refresh_access_token", {
        grant_type: "ig_refresh_token",
        access_token: auth.token,
      }),
    );
    return credentials(token, auth.scopes, auth);
  }
  if (!auth.refresh || network === "facebook") throw new ProviderError("reconnect");
  const app = client(network);
  const token = await request(
    tokenResponse,
    network === "youtube"
      ? "https://oauth2.googleapis.com/token"
      : network === "linkedin"
        ? linkedinToken
        : tiktok("oauth/token"),
    form({
      grant_type: "refresh_token",
      client_secret: app.secret,
      [network === "tiktok" ? "client_key" : "client_id"]: app.id,
      refresh_token: auth.refresh,
    }),
  );
  return credentials(token, auth.scopes, auth);
}
import { approvedNetworks } from "../core/cloud/networks";
import { cloud, selfHosted } from "../core/deployment";
export async function accessToken(
  who: Principal,
  rejected?: string,
  intent: "read" | "publish" | "native" = "read",
): Promise<string> {
  if (!who.grantId || !liveNetworks().includes(who.network)) throw new ProviderError("reconnect");
  if (!cloud() && !selfHosted()) throw new ProviderError("reconnect");
  const read = async (db: Db, rotate: boolean) => {
    // Match the account before the grant, like disconnect and reconnect.
    // Re-check the version after waiting on either row. The common path
    // needs just a shared lock for the duration of a single statement.
    const row = await first<{ credentials: string }>(
      db,
      `SELECT g.credentials FROM social_accounts a JOIN oauth_grants g ON a.grant_id=g.id AND a.workspace_id=g.workspace_id AND a.brand_id=g.brand_id AND a.network=g.provider
 WHERE g.id=$1 AND g.workspace_id=$2 AND g.brand_id=$3 AND a.id=$4 AND g.provider=$5 AND a.state='active' AND g.revoked_at IS NULL
 AND ($6::text IS NULL OR a.remote_id=$6) AND ($7::int IS NULL OR a.authorization_version=$7)
 AND workspace_available(a.workspace_id,$8)
 AND ($9::boolean OR EXISTS(SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=a.workspace_id AND c.status IN ('internal','review')))
 FOR SHARE OF a FOR ${rotate ? "UPDATE" : "SHARE"} OF g`,
      [
        who.grantId,
        who.workspaceId,
        who.brandId,
        who.accountId,
        who.network,
        who.remoteId,
        who.authorizationVersion,
        cloud(),
        !cloud() || approvedNetworks().includes(who.network),
      ],
    );
    if (!row) throw new ProviderError("reconnect");
    const context = "grant:" + who.grantId;
    const current = unseal<Credentials>(row.credentials, context);
    if (who.network === "instagram" && (current.instagram || instagramConfigId())) {
      if (
        !current.instagram ||
        current.instagram.configId !== instagramConfigId() ||
        current.instagram.appId !== client("instagram").id ||
        !current.expires ||
        current.expires - Date.now() <= 180000 ||
        current.token === rejected
      )
        throw new ProviderError("reconnect");
      return current;
    }
    const margin = who.network === "instagram" ? 7 * 86400000 : 180000;
    if (current.token !== rejected && (!current.expires || current.expires - Date.now() > margin))
      return current;
    if (!rotate) return;
    const fresh = await freshCredentials(who.network, current);
    await db.query(
      "UPDATE oauth_grants SET credentials=$2,expires_at=$3,refreshed_at=now(),scopes=$4,scopes_verified=$5,renew_by=$6 WHERE id=$1",
      [
        who.grantId,
        seal(fresh, context),
        fresh.expires ? new Date(fresh.expires) : null,
        fresh.scopes,
        !!fresh.scopesVerified,
        renewalDeadline(who.network, fresh),
      ],
    );
    return fresh;
  };
  const valid = rejected ? undefined : await read(pool(), false);
  // Only an expired or rejected credential requires an exclusive refresh.
  // Read again under that lock in case another caller finished first.
  const auth = valid ?? (await transaction((db) => read(db, true)));
  if (!auth) throw new ProviderError("reconnect");
  // Persist the provider's rotated refresh token before applying a potentially reduced scope list.
  if (intent !== "read") {
    const state = accountPermissions(
      {
        network: who.network,
        state: "active",
        scopes: auth.scopes,
        verified: !!auth.scopesVerified,
        remoteId: who.remoteId,
      },
      false,
    );
    if (state.publishPermission === "missing" || (intent === "native" && !state.nativeSchedule))
      throw new ProviderError("permission_denied");
  }
  return auth.token;
}
// TikTok only revokes with a token that still works.
const lapsed = (network: Network, auth: Credentials) =>
  network === "tiktok" && !!auth.expires && auth.expires - Date.now() < 60000;
async function revoke(network: Network, auth: Credentials) {
  if (network === "youtube") {
    const res = await remote(
      "https://oauth2.googleapis.com/revoke",
      form({ token: auth.refresh || auth.token }),
      8000,
    );
    if (res.status === 400 && res.body)
      return JSON.parse(await responseText(res))?.error === "invalid_token";
    await res.body?.cancel().catch(() => {});
    return res.ok;
  }
  if (network === "tiktok") {
    const app = client(network);
    const res = await remote(
      tiktok("oauth/revoke"),
      form({ client_key: app.id, client_secret: app.secret, token: auth.token }),
      8000,
    );
    // A refusal is only described in the body. A success leaves it empty.
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return false;
    }
    const body = res.body ? (await responseText(res)).trim() : "";
    if (!body) return true;
    const result = JSON.parse(body);
    return (
      result?.error?.code === "ok" ||
      (!!result && typeof result === "object" && !Array.isArray(result) && !result.error)
    );
  }
  return true;
}
export const connectionKey = (workspace: string, network: Network, remoteId: string) =>
  digest(JSON.stringify([workspace, network, remoteId]));
export async function disconnect(
  db: Db,
  id: string,
  external = false,
  scope?: { workspaceId: string; brandId: string },
) {
  const row = await first(
    db,
    "SELECT a.id,a.grant_id,a.network,a.workspace_id,a.remote_id FROM social_accounts a WHERE a.id=$1 AND ($2::uuid IS NULL OR (a.workspace_id=$2 AND a.brand_id=$3)) FOR UPDATE",
    [id, scope?.workspaceId, scope?.brandId],
  );
  ensure(row);
  const key = connectionKey(row.workspace_id, row.network, row.remote_id);
  let pending = false;
  let immediate: string | undefined;
  if (row.grant_id) {
    const grant = await first(
      db,
      "SELECT credentials FROM oauth_grants WHERE id=$1 AND revoked_at IS NULL FOR UPDATE",
      [row.grant_id],
    );
    if (grant) {
      if (!external && ["youtube", "tiktok"].includes(row.network)) {
        const auth = unseal<Credentials>(grant.credentials, "grant:" + row.grant_id);
        // Revoke only after commit. If the process stops after disconnect,
        // the worker still has the encrypted outbox item. A rollback must
        // leave the remote credentials untouched.
        pending = true;
        if (!lapsed(row.network, auth)) immediate = row.grant_id;
        await db.query(
          "INSERT INTO pending_revocations(grant_id,provider,credentials) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
          [row.grant_id, row.network, seal(auth, "revoke:" + row.grant_id)],
        );
      }
      await db.query(
        "UPDATE oauth_grants SET credentials='',identity=$2,subject_fingerprint=NULL,revoked_at=clock_timestamp(),revocation_key=$3,scopes='{}',scopes_verified=false,expires_at=NULL,renew_by=NULL WHERE id=$1",
        [row.grant_id, "revoked-" + nonce(), key],
      );
    }
  }
  const tombstone = "disconnected-" + nonce();
  await db.query(
    "UPDATE social_accounts SET state='disconnected',remote_id=$2,name='Disconnected',grant_id=NULL,sync_error=NULL,last_synced_at=NULL,next_sync_at=NULL,profile_checked_at=NULL,profile_handle=NULL,profile_image=NULL,profile_image_at=NULL,sync_lease_id=NULL,sync_lease_until=NULL,posts_from=NULL,posts_checked_at=NULL WHERE id=$1",
    [id, tombstone],
  );
  await db.query("DELETE FROM metric_samples WHERE account_id=$1", [id]);
  await db.query("DELETE FROM remote_posts WHERE account_id=$1", [id]);
  await db.query(
    // A post with a receipt is already public and was only waiting for its first comment.
    `WITH stopped AS (
 UPDATE post_targets SET state=CASE WHEN state='queued' THEN 'cancelled' WHEN state NOT IN ('sending','processing') THEN state
  WHEN remote_id IS NOT NULL THEN 'published' ELSE 'uncertain' END,
 error_code=CASE WHEN state IN ('sending','processing') AND remote_id IS NOT NULL THEN 'comment_failed' ELSE error_code END,
 checkpoint=NULL,remote_url=NULL,remote_id=NULL,remote_checked_at=NULL,
 remote_erased_at=CASE WHEN state='published' OR (state IN ('sending','processing') AND remote_id IS NOT NULL) THEN now() END,
 lease_id=NULL,lease_until=NULL,run_at=NULL WHERE account_id=$1
 AND (state IN ('queued','sending','processing') OR checkpoint IS NOT NULL OR remote_url IS NOT NULL OR remote_id IS NOT NULL OR remote_checked_at IS NOT NULL)
 RETURNING id,state,error_code
 ) UPDATE delivery_attempts d SET finished_at=clock_timestamp(),outcome=s.state,
 error_code=coalesce(s.error_code,'account_disconnected') FROM stopped s
 WHERE d.target_id=s.id AND d.finished_at IS NULL`,
    [id],
  );
  // Free the queue slots of posts that no longer have anywhere to go.
  await db.query(
    `UPDATE posts p SET queue_id=NULL,queue_slot=NULL WHERE p.queue_slot>now()
      AND p.id IN (SELECT post_id FROM post_targets WHERE account_id=$1)
      AND NOT EXISTS(SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.revision=p.revision AND t.state<>'cancelled')`,
    [id],
  );
  await db.query(
    "DELETE FROM auth_flows WHERE workspace_id=$1 AND purpose='selection' AND (related_accounts IS NULL OR $2=ANY(related_accounts))",
    [row.workspace_id, key],
  );
  return { id, state: "disconnected", revocationPending: pending, immediate };
}
export async function retryRevocation() {
  return (await revokeQueued()) !== "idle";
}

export async function revokeQueued(grantId?: string) {
  const row = await first(
    pool(),
    `WITH claim AS (SELECT grant_id FROM pending_revocations WHERE next_attempt<=now() AND ($1::uuid IS NULL OR grant_id=$1) ORDER BY next_attempt FOR UPDATE SKIP LOCKED LIMIT 1)
 UPDATE pending_revocations r SET attempts=attempts+1,next_attempt=now()+least(60,1+attempts*5)*interval '1 minute' FROM claim WHERE claim.grant_id=r.grant_id RETURNING r.*`,
    [grantId],
  );
  if (!row) return "idle";
  const context = "revoke:" + row.grant_id;
  let auth = unseal<Credentials>(row.credentials, context);
  let done = false;
  try {
    if (lapsed(row.provider, auth)) {
      auth = await freshCredentials(row.provider, auth);
      // The network replaces the refresh token too. Without it, a later attempt could not continue.
      const refreshed = await pool().query(
        "UPDATE pending_revocations SET credentials=$2 WHERE grant_id=$1 AND attempts=$3",
        [row.grant_id, seal(auth, context), row.attempts],
      );
      if (!refreshed.rowCount) return "pending";
    }
    done = await revoke(row.provider, auth);
  } catch (error) {
    // The network no longer accepts this grant, so there is nothing left to revoke.
    if (!(error instanceof ProviderError) || error.oauthIssue !== "grant") throw error;
    done = true;
  }
  if (!done) return "pending";
  const removed = await pool().query(
    `WITH removed AS (DELETE FROM pending_revocations WHERE grant_id=$1 AND attempts=$2 RETURNING grant_id)
    UPDATE oauth_grants SET revoked_at=clock_timestamp() WHERE id IN (SELECT grant_id FROM removed) AND revoked_at IS NOT NULL`,
    [row.grant_id, row.attempts],
  );
  return removed.rowCount ? "revoked" : "pending";
}
export async function expireProviderData() {
  // Bound locks and writes on a cold start or after a long outage. Each
  // statement commits independently before proceeding to another family.
  const batch = 5000;
  let more = false;
  async function expire(sql: string) {
    const { rowCount } = await pool().query(sql, [batch]);
    if (rowCount === batch) more = true;
  }
  await expire(`UPDATE social_accounts SET profile_image=NULL,profile_image_at=NULL
    WHERE ctid=ANY(ARRAY(SELECT ctid FROM social_accounts WHERE profile_image_at < now()-interval '29 days'
    LIMIT $1 FOR UPDATE SKIP LOCKED))`);
  await expire(`UPDATE social_accounts SET profile_handle=NULL WHERE ctid=ANY(ARRAY(
    SELECT ctid FROM social_accounts WHERE profile_handle IS NOT NULL AND profile_checked_at < now()-interval '29 days'
    LIMIT $1 FOR UPDATE SKIP LOCKED))`);
  await expire(`DELETE FROM metric_samples WHERE ctid=ANY(ARRAY(SELECT ctid FROM metric_samples
    WHERE source='youtube' AND collected_at<now()-interval '29 days' LIMIT $1 FOR UPDATE SKIP LOCKED))`);
  await expire(`DELETE FROM remote_posts WHERE ctid=ANY(ARRAY(
    SELECT p.ctid FROM remote_posts p JOIN social_accounts a ON a.id=p.account_id JOIN brands b ON b.id=a.brand_id
    WHERE a.network='youtube' AND NOT b.simulated AND p.seen_at<now()-interval '29 days'
    LIMIT $1 FOR UPDATE OF p SKIP LOCKED))`);
  await expire(`UPDATE remote_posts SET thumbnail=NULL,thumbnail_at=NULL WHERE ctid=ANY(ARRAY(
    SELECT ctid FROM remote_posts WHERE thumbnail_at<now()-interval '29 days' LIMIT $1 FOR UPDATE SKIP LOCKED))`);
  await expire(`DELETE FROM pending_revocations WHERE ctid=ANY(ARRAY(
    SELECT ctid FROM pending_revocations WHERE created_at<now()-interval '6 days'
    LIMIT $1 FOR UPDATE SKIP LOCKED))`);
  await expire(`UPDATE oauth_grants SET revocation_key=NULL WHERE ctid=ANY(ARRAY(
    SELECT g.ctid FROM oauth_grants g WHERE g.revocation_key IS NOT NULL
    AND g.revoked_at<now()-interval '30 minutes' AND NOT EXISTS(SELECT 1 FROM pending_revocations p WHERE p.grant_id=g.id)
    LIMIT $1 FOR UPDATE OF g SKIP LOCKED))`);
  await expire(`UPDATE post_targets SET remote_erased_at=now(),remote_id=NULL,remote_url=NULL,checkpoint=NULL,remote_checked_at=NULL
  WHERE ctid=ANY(ARRAY(SELECT t.ctid FROM post_targets t JOIN social_accounts a ON t.account_id=a.id JOIN brands b ON b.id=a.brand_id
  WHERE a.network='youtube' AND NOT b.simulated AND t.state='published'
    AND t.remote_id IS NOT NULL AND coalesce(t.remote_checked_at,t.published_at)<now()-interval '29 days'
    LIMIT $1 FOR UPDATE OF t SKIP LOCKED))`);
  // A stale upload checkpoint can include a private session URL or video ID.
  // Destroy it while keeping a confirmed publication distinct from a lost reply.
  const cleared = await first<{ count: number }>(
    pool(),
    `WITH expired AS (
    UPDATE post_targets SET checkpoint=NULL,
    state=CASE WHEN remote_id IS NOT NULL AND published_at IS NOT NULL THEN 'published' ELSE 'uncertain' END,
    error_code=CASE WHEN remote_id IS NOT NULL AND published_at IS NOT NULL THEN 'comment_unconfirmed' ELSE 'stale_remote_data' END,
    remote_erased_at=CASE WHEN remote_id IS NOT NULL AND published_at IS NOT NULL THEN now() END,
    run_at=NULL,lease_id=NULL,lease_until=NULL,remote_id=NULL,remote_url=NULL,remote_checked_at=NULL
    WHERE ctid=ANY(ARRAY(SELECT t.ctid FROM post_targets t JOIN social_accounts a ON a.id=t.account_id JOIN brands b ON b.id=a.brand_id
    WHERE a.network='youtube' AND NOT b.simulated AND (t.checkpoint IS NOT NULL OR t.remote_id IS NOT NULL)
    AND t.state<>'published' AND t.started_at<now()-interval '29 days'
    AND (t.lease_until IS NULL OR t.lease_until<clock_timestamp())
    LIMIT $1 FOR UPDATE OF t SKIP LOCKED))
    RETURNING id,state,error_code
  ), finished AS (
    UPDATE delivery_attempts d SET finished_at=clock_timestamp(),outcome=e.state,error_code=e.error_code
    FROM expired e WHERE d.target_id=e.id AND d.finished_at IS NULL
  ) SELECT count(*)::int AS count FROM expired`,
    [batch],
  );
  const stale = `FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id JOIN brands b ON b.id=a.brand_id
     WHERE a.network='youtube' AND NOT b.simulated AND a.state IN ('paused','reconnect','active')
     AND coalesce(a.profile_checked_at,a.created_at)<now()-interval '29 days'
     AND coalesce(g.refreshed_at,a.created_at)<now()-interval '29 days'`;
  const rows = await pool().query("SELECT a.id " + stale + " ORDER BY a.created_at LIMIT 20");
  for (const row of rows.rows)
    await transaction(async (db) => {
      if (await first(db, "SELECT a.id " + stale + " AND a.id=$1 FOR UPDATE OF a,g", [row.id]))
        await disconnect(db, row.id);
    });
  return more || cleared?.count === batch || rows.rows.length === 20;
}
