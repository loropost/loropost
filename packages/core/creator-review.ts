import { first, pool, transaction, type Db } from "../db/index";
import { accessToken } from "../providers/tokens";
import { creatorInfo } from "../providers/tiktok";
import { ensure, lockGrant, type Actor } from "./security";
import type { preview } from "./posts";
import { cloud } from "./deployment";

type Review = Awaited<ReturnType<typeof preview>>;
type CreatorRow = { id: string; grant_id: string; duration_ms: number; account_id: string };
export async function reviewCreators(actor: Actor, brandId: string, result: Review, retry = false) {
  const targets = result.variants.filter((v) => v.network === "tiktok");
  const verified: CreatorRow[] = [];
  for (const target of targets) {
    const row = await first<CreatorRow>(
      pool(),
      `
    SELECT t.id,a.grant_id,t.account_id,m.duration_ms FROM post_targets t
    JOIN social_accounts a ON a.id=t.account_id AND a.state='active' AND a.network='tiktok'
    JOIN media_assets m ON m.brand_id=t.brand_id AND m.id=$6 AND m.status='ready'
    WHERE t.workspace_id=$1 AND t.brand_id=$2 AND t.post_id=$3 AND t.revision=$4 AND t.account_id=$5`,
      [
        actor.workspaceId,
        brandId,
        result.postId,
        result.revision,
        target.accountId,
        target.mediaIds[0],
      ],
    );
    ensure(row?.grant_id, "account_unavailable", 409);
    const issue = (code: string) => result.issues.push({ accountId: target.accountId, code });
    try {
      const token = await accessToken({
        network: "tiktok",
        workspaceId: actor.workspaceId,
        brandId,
        grantId: row.grant_id,
        accountId: target.accountId,
      });
      const info = await creatorInfo(token);
      target.account = info.nickname + " · @" + info.username;
      if (!info.options.length) issue("creator_unavailable");
      else if (
        !target.privacy ||
        !info.options.includes(target.privacy) ||
        (target.allowComment && !info.comments) ||
        (target.allowStitch && !info.stitch) ||
        (target.allowDuet && !info.duet)
      )
        issue("creator_settings_changed");
      if (!row.duration_ms || row.duration_ms > info.maxDuration * 1000) issue("invalid_duration");
      verified.push(row);
    } catch {
      issue("creator_unavailable");
    }
  }
  result.valid = !result.issues.length;
  await transaction(async (db) => {
    await lockGrant(db, actor, brandId);
    await consumeReviews(
      db,
      actor,
      result.postId,
      result.revision,
      targets.map((t) => t.accountId),
      actor.grantId,
    );
    if (result.valid)
      for (const row of verified)
        await db.query(
          `INSERT INTO creator_reviews(grant_id,target_id,account_grant_id,retry,expires_at)
   VALUES($1,$2,$3,$4,now()+interval '10 minutes') ON CONFLICT(grant_id,target_id)
   DO UPDATE SET account_grant_id=excluded.account_grant_id,retry=excluded.retry,expires_at=excluded.expires_at`,
          [actor.grantId, row.id, row.grant_id, retry],
        );
  });
  return result;
}
// Discard every review for the affected destinations after an approval, including
// approvals from another open session. A later retry is a new human decision.
export async function consumeReviews(
  db: Db,
  actor: Actor,
  postId: string,
  revision: number,
  only?: string[],
  session?: string,
) {
  if (!cloud()) return;
  await db.query(
    `DELETE FROM creator_reviews c USING post_targets t
 WHERE t.id=c.target_id AND t.workspace_id=$1 AND t.post_id=$2 AND t.revision=$3
 AND ($4::uuid[] IS NULL OR t.account_id=ANY($4)) AND ($5::uuid IS NULL OR c.grant_id=$5)`,
    [actor.workspaceId, postId, revision, only, session],
  );
}
export async function requireReview(
  db: Db,
  actor: Actor,
  postId: string,
  revision: number,
  only?: string[],
) {
  if (!cloud()) return;
  ensure(actor.kind === "session", "consent_required", 422);
  const missing = await first(
    db,
    `
 SELECT 1 FROM post_targets t JOIN social_accounts a ON a.id=t.account_id AND a.network='tiktok'
 WHERE t.workspace_id=$1 AND t.post_id=$2 AND t.revision=$3 AND ($4::uuid[] IS NULL OR t.account_id=ANY($4))
 AND NOT EXISTS(SELECT 1 FROM creator_reviews c WHERE c.grant_id=$5 AND c.target_id=t.id
 AND c.retry=($4::uuid[] IS NOT NULL) AND c.account_grant_id=a.grant_id AND c.expires_at>clock_timestamp())`,
    [actor.workspaceId, postId, revision, only, actor.grantId],
  );
  ensure(!missing, "review_required", 422);
}
