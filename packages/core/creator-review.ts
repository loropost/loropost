import { first, type Db } from "../db/index";
import { accessToken } from "../providers/tokens";
import { creatorInfo } from "../providers/tiktok";
import type { ReadOutside } from "./checked-transaction";
import { ensure, type Actor } from "./security";
import type { preview } from "./posts";
import { cloud } from "./deployment";

type Review = Awaited<ReturnType<typeof preview>>;
type CreatorRow = {
  id: string;
  grant_id: string;
  duration_ms: number;
  account_id: string;
  authorization_version: number;
  attempt: number;
  state: string;
  retry_at: string | null;
  remote_id: string;
};
async function preferences(rows: CreatorRow[], actor: Actor, brandId: string) {
  const values = new Map<string, Awaited<ReturnType<typeof creatorInfo>>>();
  for (let offset = 0; offset < rows.length; offset += 4) {
    await Promise.all(
      rows.slice(offset, offset + 4).map(async (row) => {
        try {
          const token = await accessToken({
            network: "tiktok",
            workspaceId: actor.workspaceId,
            brandId,
            grantId: row.grant_id,
            accountId: row.account_id,
            remoteId: row.remote_id,
            authorizationVersion: row.authorization_version,
          });
          values.set(row.account_id, await creatorInfo(token));
        } catch {
          // Missing data is a blocking issue on that destination only.
        }
      }),
    );
  }
  return values;
}
export async function reviewCreators(
  db: Db,
  outside: ReadOutside,
  actor: Actor,
  brandId: string,
  result: Review,
  retry = false,
) {
  const targets = result.variants.filter((v) => v.network === "tiktok");
  if (!targets.length) return result;
  const ids = targets.map((t) => t.accountId);
  const rows = (
    await db.query<CreatorRow>(
      `
    SELECT t.id,a.grant_id,a.authorization_version,t.account_id,m.duration_ms,t.attempt,t.state,t.retry_requested_at::text AS retry_at,a.remote_id
    FROM unnest($5::uuid[],$6::uuid[]) WITH ORDINALITY AS v(account_id,media_id,ordinal)
    JOIN post_targets t ON t.account_id=v.account_id
    JOIN posts p ON p.id=t.post_id AND p.revision=t.revision
    JOIN social_accounts a ON a.id=t.account_id AND a.state='active' AND a.network='tiktok'
    JOIN media_assets m ON m.brand_id=t.brand_id AND m.id=v.media_id AND m.status='ready'
    WHERE t.workspace_id=$1 AND t.brand_id=$2 AND t.post_id=$3 AND t.revision=$4 AND a.grant_id IS NOT NULL
    ORDER BY v.ordinal FOR SHARE OF p,t`,
      [
        actor.workspaceId,
        brandId,
        result.postId,
        result.revision,
        ids,
        targets.map((t) => t.mediaIds[0]),
      ],
    )
  ).rows;
  ensure(rows.length === targets.length, "account_unavailable", 409);
  // Bind the reply to the precise attempts and account authorizations that
  // were on screen before the network call. The same grant can reconnect.
  const values = outside(JSON.stringify(rows), () => preferences(rows, actor, brandId));
  for (const [index, target] of targets.entries()) {
    const row = rows[index];
    const issue = (code: string) => result.issues.push({ accountId: target.accountId, code });
    const info = values.get(target.accountId);
    if (!info) {
      issue("creator_unavailable");
      continue;
    }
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
  }
  result.valid = !result.issues.length;
  if (!result.valid)
    await consumeReviews(db, actor, result.postId, result.revision, ids, actor.grantId);
  else
    await db.query(
      `INSERT INTO creator_reviews(grant_id,target_id,account_grant_id,authorization_version,attempt,retry,expires_at)
    SELECT $1,id,grant_id,authorization_version,attempt,$2,now()+interval '10 minutes'
    FROM jsonb_to_recordset($3::jsonb) AS v(id uuid,grant_id uuid,authorization_version integer,attempt integer)
    ON CONFLICT(grant_id,target_id) DO UPDATE SET account_grant_id=excluded.account_grant_id,
    authorization_version=excluded.authorization_version,attempt=excluded.attempt,retry=excluded.retry,expires_at=excluded.expires_at`,
      [actor.grantId, retry, JSON.stringify(rows)],
    );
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
 AND c.authorization_version=a.authorization_version AND c.attempt=t.attempt
 AND c.retry=($4::uuid[] IS NOT NULL) AND c.account_grant_id=a.grant_id AND c.expires_at>clock_timestamp())`,
    [actor.workspaceId, postId, revision, only, actor.grantId],
  );
  ensure(!missing, "review_required", 422);
}
