import { type Db, first, pool, transaction } from "../db/index";
import { ensure, liveNetworks, unseal, seal, nonce } from "../core/security";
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
import { workspaceNetworks } from "../core/cloud/networks";
export async function accessToken(
  who: Principal,
  rejected?: string,
  dbOverride?: Db,
  intent: "read" | "publish" | "native" = "read",
): Promise<string> {
  if (!who.grantId || !liveNetworks().includes(who.network)) throw new ProviderError("reconnect");
  const read = async (db: Db) => {
    if (!(await workspaceNetworks(db, who.workspaceId)).includes(who.network))
      throw new ProviderError("reconnect");
    const row = await first(
      db,
      `SELECT g.credentials FROM oauth_grants g JOIN social_accounts a ON a.grant_id=g.id AND a.workspace_id=g.workspace_id AND a.brand_id=g.brand_id AND a.network=g.provider
 WHERE g.id=$1 AND g.workspace_id=$2 AND g.brand_id=$3 AND a.id=$4 AND g.provider=$5 AND a.state='active' AND g.revoked_at IS NULL FOR UPDATE OF g`,
      [who.grantId, who.workspaceId, who.brandId, who.accountId, who.network],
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
  const auth = dbOverride ? await read(dbOverride) : await transaction(read);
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
    if (res.ok) return true;
    if (res.status === 400) return (await res.json().catch(() => ({}))).error === "invalid_token";
    return false;
  }
  if (network === "tiktok") {
    const app = client(network);
    const res = await remote(
      tiktok("oauth/revoke"),
      form({ client_key: app.id, client_secret: app.secret, token: auth.token }),
      8000,
    );
    // A refusal is only described in the body. A success leaves it empty.
    return res.ok && !(await res.json().catch(() => null))?.error;
  }
  return true;
}
export async function disconnect(db: Db, id: string, external = false) {
  const row = await first(
    db,
    "SELECT a.id,a.grant_id,a.network,a.workspace_id FROM social_accounts a WHERE a.id=$1 FOR UPDATE",
    [id],
  );
  ensure(row);
  let pending = false;
  if (row.grant_id) {
    const grant = await first(
      db,
      "SELECT credentials FROM oauth_grants WHERE id=$1 AND revoked_at IS NULL FOR UPDATE",
      [row.grant_id],
    );
    if (grant) {
      if (!external && ["youtube", "tiktok"].includes(row.network)) {
        const auth = unseal<Credentials>(grant.credentials, "grant:" + row.grant_id);
        // The worker renews an expired token first, outside this transaction.
        pending = lapsed(row.network, auth) || !(await revoke(row.network, auth).catch(() => false));
        if (pending)
          await db.query(
            "INSERT INTO pending_revocations(grant_id,provider,credentials) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            [row.grant_id, row.network, seal(auth, "revoke:" + row.grant_id)],
          );
      }
      await db.query(
        "UPDATE oauth_grants SET credentials='',identity=$2,subject_fingerprint=NULL,revoked_at=now(),scopes='{}',scopes_verified=false,expires_at=NULL,renew_by=NULL WHERE id=$1",
        [row.grant_id, "revoked-" + nonce()],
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
    `UPDATE post_targets SET state=CASE WHEN state='queued' THEN 'cancelled' WHEN state NOT IN ('sending','processing') THEN state
  WHEN remote_id IS NOT NULL THEN 'published' ELSE 'uncertain' END,
 error_code=CASE WHEN state IN ('sending','processing') AND remote_id IS NOT NULL THEN 'comment_failed' ELSE error_code END,
 checkpoint=NULL,remote_url=NULL,remote_id=NULL,remote_checked_at=NULL,
 remote_erased_at=CASE WHEN state='published' OR (state IN ('sending','processing') AND remote_id IS NOT NULL) THEN now() END,
 lease_id=NULL,lease_until=NULL,run_at=NULL WHERE account_id=$1`,
    [id],
  );
  // Free the queue slots of posts that no longer have anywhere to go.
  await db.query(
    `UPDATE posts p SET queue_id=NULL,queue_slot=NULL WHERE p.queue_slot>now()
      AND p.id IN (SELECT post_id FROM post_targets WHERE account_id=$1)
      AND NOT EXISTS(SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.revision=p.revision AND t.state<>'cancelled')`,
    [id],
  );
  await db.query("DELETE FROM auth_flows WHERE workspace_id=$1 AND purpose='selection'", [
    row.workspace_id,
  ]);
  return { id, state: "disconnected", revocationPending: pending };
}
export async function retryRevocation() {
  const row = await first(
    pool(),
    `WITH claim AS (SELECT grant_id FROM pending_revocations WHERE next_attempt<=now() ORDER BY next_attempt FOR UPDATE SKIP LOCKED LIMIT 1)
 UPDATE pending_revocations r SET attempts=attempts+1,next_attempt=now()+least(60,1+attempts*5)*interval '1 minute' FROM claim WHERE claim.grant_id=r.grant_id RETURNING r.*`,
  );
  if (!row) return false;
  const context = "revoke:" + row.grant_id;
  let auth = unseal<Credentials>(row.credentials, context);
  let done = false;
  try {
    if (lapsed(row.provider, auth)) {
      auth = await freshCredentials(row.provider, auth);
      // The network replaces the refresh token too. Without it, a later attempt could not continue.
      await pool().query("UPDATE pending_revocations SET credentials=$2 WHERE grant_id=$1", [
        row.grant_id,
        seal(auth, context),
      ]);
    }
    done = await revoke(row.provider, auth);
  } catch (error) {
    // The network no longer accepts this grant, so there is nothing left to revoke.
    if (!(error instanceof ProviderError) || error.oauthIssue !== "grant") throw error;
    done = true;
  }
  if (done) await pool().query("DELETE FROM pending_revocations WHERE grant_id=$1", [row.grant_id]);
  return true;
}
export async function expireProviderData() {
  await pool().query(`UPDATE social_accounts SET profile_image=NULL,profile_image_at=NULL
    WHERE profile_image_at < now()-interval '29 days'`);
  await pool().query(`UPDATE social_accounts SET profile_handle=NULL WHERE profile_handle IS NOT NULL
    AND profile_checked_at < now()-interval '29 days'`);
  // Never retain unrefreshed YouTube observations past the local retention window.
  await pool().query(
    `DELETE FROM metric_samples WHERE source='youtube' AND collected_at<now()-interval '29 days'`,
  );
  await pool().query(`DELETE FROM remote_posts p USING social_accounts a, brands b
    WHERE a.id=p.account_id AND b.id=a.brand_id AND a.network='youtube' AND NOT b.simulated
      AND p.seen_at<now()-interval '29 days'`);
  await pool().query(`UPDATE remote_posts SET thumbnail=NULL,thumbnail_at=NULL
    WHERE thumbnail_at<now()-interval '29 days'`);
  await pool().query("DELETE FROM pending_revocations WHERE created_at<now()-interval '6 days'");
  await pool()
    .query(`UPDATE post_targets t SET remote_erased_at=now(),remote_id=NULL,remote_url=NULL,checkpoint=NULL,remote_checked_at=NULL
  FROM social_accounts a JOIN brands b ON b.id=a.brand_id
  WHERE t.account_id=a.id AND a.network='youtube' AND NOT b.simulated AND t.state='published'
    AND t.remote_id IS NOT NULL AND coalesce(t.remote_checked_at,t.published_at)<now()-interval '29 days'`);
  // A stale upload checkpoint can include a private session URL or video ID.
  // Destroy it while leaving delivery evidence and requiring manual reconciliation.
  await pool()
    .query(`UPDATE post_targets t SET checkpoint=NULL,state='uncertain',error_code='stale_remote_data',
    run_at=NULL,lease_id=NULL,lease_until=NULL,remote_id=NULL,remote_url=NULL
    FROM social_accounts a JOIN brands b ON b.id=a.brand_id
    WHERE a.id=t.account_id AND a.network='youtube' AND NOT b.simulated
    AND t.checkpoint IS NOT NULL AND t.state<>'published' AND t.started_at<now()-interval '29 days'
    AND (t.lease_until IS NULL OR t.lease_until<clock_timestamp())`);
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
  return rows.rows.length === 20;
}
