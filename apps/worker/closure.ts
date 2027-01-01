import { transaction, first, pool } from "../../packages/db/index";
import { cloud } from "../../packages/core/deployment";
import { seal, unseal } from "../../packages/core/security";
import type { Credentials } from "../../packages/providers/http";

// Claim one workspace per transaction. Keep object references until the existing
// media cleaners have confirmed every deletion, including late signed uploads.
// Provider requests run on the separate revocation queue outside this lock.
export async function closeWorkspace() {
  if (!cloud()) return false;
  // Commit the retry time first. A failed cleanup must keep its own data
  // intact without monopolizing the front of the queue.
  const claim = await first<{ id: string; version: string }>(
    pool(),
    `UPDATE cloud_workspaces SET purge_after=clock_timestamp()+interval '1 minute'
     WHERE workspace_id=(SELECT workspace_id FROM cloud_workspaces WHERE closing_at IS NOT NULL
       AND (purge_after IS NULL OR purge_after<=now()) ORDER BY purge_after NULLS FIRST,closing_at
       FOR UPDATE SKIP LOCKED LIMIT 1)
     RETURNING workspace_id AS id,xmin::text AS version`,
  );
  if (!claim) return false;
  const { id } = claim;
  return transaction(async (db) => {
    const current = await first(
      db,
      "SELECT 1 FROM cloud_workspaces WHERE workspace_id=$1 AND closing_at IS NOT NULL AND xmin::text=$2 FOR UPDATE SKIP LOCKED",
      [id, claim.version],
    );
    if (!current) return true;
    const grants = await db.query(
      "SELECT id,provider,credentials FROM oauth_grants WHERE workspace_id=$1 AND revoked_at IS NULL FOR UPDATE",
      [id],
    );
    for (const grant of grants.rows) {
      if (grant.credentials && ["youtube", "tiktok"].includes(grant.provider)) {
        const secret = unseal<Credentials>(grant.credentials, "grant:" + grant.id);
        await db.query(
          "INSERT INTO pending_revocations(grant_id,provider,credentials) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [grant.id, grant.provider, seal(secret, "revoke:" + grant.id)],
        );
      }
    }
    await db.query(
      "UPDATE oauth_grants SET credentials='',revoked_at=now(),renew_by=NULL,subject_fingerprint=NULL WHERE workspace_id=$1 AND revoked_at IS NULL",
      [id],
    );
    await db.query("DELETE FROM webhooks WHERE workspace_id=$1", [id]);
    // Once the owner has confirmed closure no queued post may retain an object
    // reference. Removing a local receipt does not delete a public social post.
    // Each post can cascade into multiple revisions, destinations, receipts,
    // approvals and alerts. Bound the lock duration for a large workspace.
    const batch = 500;
    const posts = await db.query(
      "DELETE FROM posts WHERE workspace_id=$1 AND id IN (SELECT id FROM posts WHERE workspace_id=$1 LIMIT $2)",
      [id, batch],
    );
    if (posts.rowCount === batch) {
      await db.query(
        "UPDATE cloud_workspaces SET purge_after=clock_timestamp() WHERE workspace_id=$1",
        [id],
      );
      return true;
    }
    await db.query(
      `UPDATE media_assets SET status='deleting',lease_id=NULL,lease_until=NULL
   WHERE workspace_id=$1 AND status NOT IN ('deleting','deleted') AND (lease_until IS NULL OR lease_until<now())`,
      [id],
    );
    const pending = await first(
      db,
      `SELECT 1 WHERE EXISTS(SELECT 1 FROM media_assets WHERE workspace_id=$1 AND (status<>'deleted' OR purge_incoming_at IS NOT NULL))
    OR EXISTS(SELECT 1 FROM media_staging s JOIN media_assets a ON a.id=s.media_id WHERE a.workspace_id=$1)
    OR EXISTS(SELECT 1 FROM pending_revocations p JOIN oauth_grants g ON p.grant_id=g.id WHERE g.workspace_id=$1)`,
      [id],
    );
    if (pending) return true;
    const members = await db.query(
      "SELECT u.id FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.workspace_id=$1 ORDER BY u.id FOR UPDATE OF u",
      [id],
    );
    await db.query("INSERT INTO cloud_erased(workspace_id) VALUES($1) ON CONFLICT DO NOTHING", [id]);
    // Sent messages consumed the shared delivery budget. Preserve the
    // anonymous count until normal retention, never a body or billing key.
    await db.query(
      "UPDATE cloud_mail SET workspace_id=NULL,message='',dedupe=NULL WHERE workspace_id=$1 AND sent_at IS NOT NULL",
      [id],
    );
    await db.query("DELETE FROM workspaces WHERE id=$1", [id]);
    await db.query(
      `DELETE FROM users u WHERE u.id=ANY($1::uuid[]) AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id)
     AND NOT EXISTS(SELECT 1 FROM installation i WHERE i.owner_id=u.id)`,
      [members.rows.map((row) => row.id)],
    );
    return true;
  });
}
