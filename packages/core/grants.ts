import { first, type Db } from "../db/index";
import { ensure, type Actor } from "./security";
import { cloud } from "./deployment";

// A Cloud session in any workspace can switch to another membership of the
// same person. Always serialize this with login and switching on the user row.
export async function endOtherBrowsers(db: Db, actor: Actor) {
  ensure(actor.kind === "session", "forbidden", 403);
  const ended = await db.query(
    `UPDATE access_grants SET revoked_at=clock_timestamp()
     WHERE user_id=$1 AND id<>$2 AND ($3::uuid IS NULL OR workspace_id=$3)
       AND kind='session' AND revoked_at IS NULL AND expires_at>clock_timestamp()`,
    [actor.userId, actor.grantId, cloud() ? null : actor.workspaceId],
  );
  return { ended: ended.rowCount ?? 0 };
}

// Both owner revocation and detected refresh-token reuse must stop queued work.
// Expiration alone intentionally preserves an earlier scheduling approval.
export async function revokeMachineGrant(
  db: Db,
  owner: Pick<Actor, "userId" | "workspaceId">,
  grantId: string,
) {
  const row = await first(
    db,
    `UPDATE access_grants SET revoked_at=coalesce(revoked_at,clock_timestamp()) WHERE id=$1 AND workspace_id=$2 AND user_id=$3 AND kind<>'session' RETURNING id`,
    [grantId, owner.workspaceId, owner.userId],
  );
  ensure(row);
  // Lock posts before targets to match the editor and batch scheduler. Never
  // rewrite provider work already in progress or awaiting reconciliation.
  const posts = await db.query(
    `SELECT p.id FROM approvals ok JOIN posts p ON p.id=ok.post_id AND p.revision=ok.revision
      WHERE ok.invalidated_at IS NULL AND p.status='scheduled'
      AND (ok.grant_id=$1 OR p.id IN (SELECT post_id FROM post_targets WHERE retry_grant_id=$1 AND state='queued'))
      AND EXISTS(SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.revision=p.revision AND t.state='queued'
      AND (ok.grant_id=$1 OR t.retry_grant_id=$1))
      ORDER BY p.id FOR UPDATE OF p`,
    [row.id],
  );
  if (posts.rows.length) {
    const ids = posts.rows.map((post) => post.id);
    await db.query(
      `UPDATE post_targets t SET state='cancelled',error_code='approval_revoked',run_at=NULL,native_at=NULL
        FROM approvals ok WHERE ok.post_id=ANY($1) AND (ok.grant_id=$2 OR t.retry_grant_id=$2) AND ok.invalidated_at IS NULL
        AND ok.post_id=t.post_id AND ok.revision=t.revision AND t.state='queued' AND t.checkpoint IS NULL`,
      [ids, row.id],
    );
    await db.query(
      `UPDATE posts p SET updated_at=clock_timestamp(),status=CASE WHEN NOT EXISTS(
        SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.revision=p.revision AND t.state<>'cancelled'
      ) THEN 'cancelled' ELSE p.status END WHERE p.id=ANY($1)`,
      [ids],
    );
    await db.query(
      "UPDATE posts SET queue_id=NULL,queue_slot=NULL WHERE id=ANY($1) AND status='cancelled'",
      [ids],
    );
    await db.query(
      `UPDATE approvals SET invalidated_at=now() WHERE post_id=ANY($1) AND invalidated_at IS NULL
          AND (grant_id=$2 OR EXISTS (SELECT 1 FROM posts p WHERE p.id=approvals.post_id AND p.status='cancelled'))`,
      [ids, row.id],
    );
  }
  // Repeating posts and feeds act on this approval, so they stop with it.
  await db.query(
    "UPDATE recurrences SET state='paused',next_at=NULL,last_error='approval_revoked' WHERE grant_id=$1 AND state='active'",
    [row.id],
  );
  await db.query(
    "UPDATE rss_feeds SET state='paused',lease_until=NULL,last_error='approval_revoked' WHERE grant_id=$1 AND state='active'",
    [row.id],
  );
  return { id: row.id, revoked: true };
}
