import { cancelNative } from "../providers/youtube";
import { randomUUID } from "node:crypto";
import {
  allMedia,
  effectiveContent,
  type Content,
  type Brand,
  type Input,
  type Network,
} from "../contracts/index";
import { first, pool, transaction, type Db } from "../db/index";
import { Deferred } from "./checked-transaction";
import {
  checkAccounts,
  lockGrant,
  ensure,
  requireScope,
  demoEnabled,
  AppError,
  type Actor,
  missingPermission,
} from "./security";
import { accountPermissions, type PermissionSource } from "../providers/permissions";
import { deliveryWarnings, findPost } from "./queries";

import type { Destination as Booking } from "./cloud/provider-capacity";
type Context = { db: Db; actor: Actor; brand: Brand; bookings?: Booking[] };
type Destination = PermissionSource & {
  id: string;
  name: string;
  renewBy: Date | null;
  coverage: string | null;
};
type Finding = { accountId: string; code: string };
type Media = {
  id: string;
  mime: string;
  size_bytes: string;
  duration_ms: number;
  width: number;
  height: number;
  status: string;
};
export function capabilities(network: Network, simulated: boolean, allowed = publishingNetworks()) {
  const formats = {
    instagram: ["reel", "photo", "carousel"],
    facebook: ["text", "photo", "reel"],
    youtube: ["video"],
    tiktok: ["video"],
    linkedin: ["text", "photo", "carousel", "video"],
  };
  return {
    network,
    formats: formats[network],
    enabled: simulated ? demoEnabled() : allowed.includes(network),
    simulated,
    requiresHuman: network === "tiktok" && !simulated,
    mode: simulated
      ? "demo"
      : network === "tiktok" && process.env.TIKTOK_MODE !== "direct"
        ? "inbox"
        : "direct",
  };
}
import { requireReview, consumeReviews } from "./creator-review";
import { workspacePublishing, publishingNetworks } from "./cloud/networks";
import { cloud } from "./deployment";
import { reserveDeliveries, deliveredBytes } from "./cloud/quotas";
async function loadResources({ db, actor, brand }: Context, content: Content) {
  const ids = content.targets.map((target) => target.accountId);
  checkAccounts(actor, ids);
  ensure(new Set(ids).size === ids.length, "duplicate_destination", 422);
  const accounts = (
    await db.query<Destination>(
      `SELECT a.id,a.network,a.name,a.state,a.remote_id AS "remoteId",g.scopes,g.scopes_verified AS verified,g.renew_by AS "renewBy",c.status AS coverage FROM social_accounts a LEFT JOIN oauth_grants g ON g.id=a.grant_id AND g.revoked_at IS NULL LEFT JOIN cloud_workspaces c ON c.workspace_id=a.workspace_id WHERE a.workspace_id=$1 AND a.brand_id=$2 AND a.id=ANY($3) ORDER BY a.id FOR SHARE OF a`,
      [actor.workspaceId, brand.id, ids],
    )
  ).rows;
  ensure(accounts.length === ids.length, "invalid_destination", 422);
  const mediaIds = allMedia(content);
  const assets = mediaIds.length
    ? (
        await db.query<Media>(
          "SELECT id,mime,size_bytes,duration_ms,width,height,status FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND id=ANY($3) ORDER BY id FOR SHARE",
          [actor.workspaceId, brand.id, mediaIds],
        )
      ).rows
    : [];
  ensure(
    assets.length === mediaIds.length && assets.every((asset) => asset.status === "ready"),
    "media_not_ready",
    422,
  );
  return { accounts, assets: new Map(assets.map((asset) => [asset.id, asset])) };
}
const commentLimits: Partial<Record<Network, number>> = {
  instagram: 2200,
  facebook: 8000,
  youtube: 10000,
  linkedin: 1250,
};
// YouTube counts the commas between tags and the quotes it adds around those with spaces.
const tagLength = (tags: string[]) =>
  tags.reduce((sum, tag) => sum + tag.length + (/\s/.test(tag) ? 2 : 0), Math.max(0, tags.length - 1));

export async function validate(context: Context, content: Content, at?: Date) {
  const { accounts, assets } = await loadResources(context, content);
  const allowed = workspacePublishing(accounts[0]?.coverage);
  const issues: Finding[] = [];
  const warnings: Finding[] = await deliveryWarnings(
    context.db,
    accounts.map((account) => account.id),
  );
  const variants = content.targets.map((target) => {
    const account = accounts.find((a) => a.id === target.accountId)!;
    const variant = effectiveContent(content, target, account.network);
    const { text, title, mediaIds, privacy, coverId } = variant;
    const firstComment = variant.firstComment?.trim();
    const media = mediaIds.map((id) => assets.get(id)!);
    const video = media[0]?.mime === "video/mp4";
    const size = Number(media[0]?.size_bytes);
    const flag = (code: string) => issues.push({ accountId: account.id, code });
    const warn = (code: string) => warnings.push({ accountId: account.id, code });
    const cap = capabilities(account.network, context.brand.simulated, allowed);
    if (account.state !== "active") flag("account_unavailable");
    if (!cap.enabled) flag("provider_disabled");
    const { publishPermission, commentPermission, coverPermission } = accountPermissions(
      account,
      context.brand.simulated,
    );
    if (account.renewBy) {
      const soon = Date.now() + 7 * 86400000;
      if (account.renewBy.getTime() < Math.max(soon, at?.getTime() ?? 0)) warn("access_expiring");
    }
    if (publishPermission === "missing") flag("publish_permission");
    if (publishPermission === "unavailable" && account.state === "active") flag("reconnect");
    if (new Set(mediaIds).size !== mediaIds.length) flag("duplicate_media");
    if (!media.length && !text.trim()) flag("empty_post");
    if (
      coverId &&
      (!video || !assets.get(coverId)?.mime.startsWith("image/") || account.network === "tiktok")
    )
      flag("invalid_cover");
    if (!context.brand.simulated) {
      const youtubeOnly = [target.tags, target.category, target.language, target.notifySubscribers];
      const framed =
        account.network === "instagram" || (account.network === "tiktok" && cap.mode === "direct");
      if (
        (account.network !== "youtube" && youtubeOnly.some((value) => value !== undefined)) ||
        (target.coverTimeMs !== undefined && (!framed || !!coverId))
      )
        warn("option_ignored");
      if (framed && video && (target.coverTimeMs ?? 0) >= media[0].duration_ms) flag("invalid_cover");
      if (firstComment) {
        const longest = commentLimits[account.network];
        if (!longest) flag("comment_unsupported");
        else if (firstComment.length > longest) flag("comment_too_long");
        // YouTube turns comments off on videos made for kids.
        else if (account.network === "youtube" && target.madeForKids) flag("comment_for_kids");
        else if (commentPermission === "missing") flag(missingPermission(account.network, "comment"));
      }
      // A shared cover should not stop a Page that can still publish without it.
      if (coverId && coverPermission === "missing" && publishPermission === "granted")
        (target.coverId ? flag : warn)(missingPermission(account.network, "cover"));
      switch (account.network) {
        case "instagram":
          if (!media.length) flag("media_required");
          if (text.length > 2200) flag("caption_too_long");
          if (
            media.some(
              (item) =>
                item.mime === "image/png" ||
                (item.mime === "image/jpeg" &&
                  (Number(item.size_bytes) > 8 * 1048576 ||
                    item.width / item.height < 0.8 ||
                    item.width / item.height > 1.91)),
            )
          )
            flag("invalid_photo");
          if (
            media.some(
              (item) =>
                item.mime === "video/mp4" && (item.duration_ms < 3000 || item.duration_ms > 900000),
            )
          )
            flag("invalid_duration");
          if (coverId && (media.length !== 1 || assets.get(coverId)?.mime !== "image/jpeg"))
            flag("invalid_cover");
          break;
        case "facebook":
          if (media.length > 1) flag("one_file_only");
          if (
            video &&
            (media[0].duration_ms < 3000 ||
              media[0].duration_ms > 90000 ||
              media[0].height < media[0].width)
          )
            flag("invalid_reel");
          if (coverId && Number(assets.get(coverId)?.size_bytes) > 10 * 1048576) flag("invalid_cover");
          break;
        case "youtube":
          if (!video || media.length !== 1) flag("video_required");
          if (!title.trim() || title.length > 100 || /[<>]/.test(title)) flag("invalid_video_title");
          if (Buffer.byteLength(text) > 5000 || /[<>]/.test(text)) flag("invalid_description");
          if (
            !privacy ||
            !["private", "unlisted", "public"].includes(privacy) ||
            target.madeForKids === undefined ||
            target.synthetic === undefined
          )
            flag("video_disclosures_required");
          if (coverId && Number(assets.get(coverId)?.size_bytes) > 2 * 1048576) flag("invalid_cover");
          if (tagLength(target.tags ?? []) > 500) flag("invalid_tags");
          break;
        case "tiktok":
          if (!video || media.length !== 1 || !size) flag("video_required");
          // Direct publishing needs the creator's own choices. An inbox upload is still a private
          // draft that only the creator can finish and publish inside TikTok.
          if (cap.mode === "direct" && context.actor.kind !== "session") flag("action_required");
          if (
            cap.mode === "direct" &&
            (!privacy ||
              ![
                "SELF_ONLY",
                "MUTUAL_FOLLOW_FRIENDS",
                "FOLLOWER_OF_CREATOR",
                "PUBLIC_TO_EVERYONE",
              ].includes(privacy) ||
              (target.branded && !["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"].includes(privacy)))
          )
            flag("invalid_privacy");
          if (!!target.commercial !== !!(target.ownBrand || target.branded)) flag("invalid_disclosure");
          if (text.length > 2200) flag("caption_too_long");
          break;
        case "linkedin":
          if (text.length > 3000) flag("caption_too_long");
          if (media.length > 1 && media.some((item) => item.mime === "video/mp4"))
            flag("one_file_only");
          if (video && (media[0].duration_ms < 3000 || media[0].duration_ms > 1800000))
            flag("invalid_duration");
          if (video && size > 500 * 1048576) flag("file_too_large");
          break;
      }
    }
    return { ...variant, account: account.name, network: account.network };
  });
  const creatorMode =
    !context.brand.simulated && accounts.some((a) => a.network === "tiktok")
      ? process.env.TIKTOK_MODE === "direct"
        ? "direct"
        : "inbox"
      : undefined;
  const nativeEligible =
    accounts.length === 1 && accountPermissions(accounts[0], context.brand.simulated).nativeSchedule;
  const usage = cloud()
    ? {
        sends: variants.length,
        transferBytes: variants.reduce(
          (sum, variant) => sum + deliveredBytes(variant, (id) => Number(assets.get(id)?.size_bytes)),
          0,
        ),
      }
    : undefined;
  return {
    issues,
    warnings,
    variants,
    creatorMode,
    valid: !issues.length,
    nativeEligible,
    ...(usage ? { usage } : {}),
  };
}
export async function preview(context: Context, input: Input<"preview_post">) {
  const post = await findPost(context.db, context.actor, input.brandId, input.postId);
  ensure(post.revision === input.revision, "stale_revision", 409);
  let content = post.content;
  if (input.retryAccountId) {
    const target = content.targets.find((item) => item.accountId === input.retryAccountId);
    ensure(
      target &&
        (await first(
          context.db,
          "SELECT 1 FROM post_targets WHERE workspace_id=$1 AND brand_id=$2 AND post_id=$3 AND revision=$4 AND account_id=$5 AND state='failed' AND remote_id IS NULL AND published_at IS NULL AND checkpoint IS NULL",
          [context.actor.workspaceId, input.brandId, post.id, post.revision, input.retryAccountId],
        )),
      "not_retryable",
      409,
    );
    content = { ...content, targets: [target] };
  }
  return { postId: post.id, revision: post.revision, ...(await validate(context, content)) };
}
// A cancellation can outlive its HTTP request. Recheck the exact booking before
// mutating it and let a later request verify the remote result after a crash.
type NativeBooking = Parameters<typeof cancelNative>[0];
async function reserveCancellation(
  { db, actor, brand }: Context,
  postId: string,
  revision: number,
  row: NativeBooking,
) {
  const lease = randomUUID();
  const reserved = await db.query(
    `UPDATE post_targets SET lease_id=$2,lease_until=clock_timestamp()+interval '2 minutes'
     WHERE id=$1 AND (lease_until IS NULL OR lease_until<clock_timestamp())`,
    [row.id, lease],
  );
  ensure(reserved.rowCount, "delivery_started", 409);
  const check = () =>
    transaction(async (current) => {
      await lockGrant(current, actor, brand.id);
      const valid = await first(
        current,
        `SELECT 1 FROM post_targets t
       JOIN posts p ON p.id=t.post_id AND p.revision=t.revision
       JOIN social_accounts a ON a.id=t.account_id JOIN oauth_grants g ON g.id=a.grant_id
       WHERE t.id=$1 AND t.lease_id=$2 AND t.lease_until>clock_timestamp() AND t.checkpoint=$3
         AND t.state IN ('processing','action_required','uncertain') AND p.status='scheduled'
         AND a.grant_id=$4 AND a.state='active' AND a.remote_id=$5 AND a.authorization_version=$6
         AND g.revoked_at IS NULL AND g.scopes_verified AND $7=ANY(g.scopes)`,
        [
          row.id,
          lease,
          row.checkpoint,
          row.grant_id,
          row.remote_id,
          row.authorization_version,
          "https://www.googleapis.com/auth/youtube.force-ssl",
        ],
      );
      ensure(valid, "publish_permission", 403);
    });
  return new Deferred(
    async () => {
      try {
        await cancelNative(row, check);
        return { postId, status: "cancelled" };
      } catch (error) {
        await pool().query(
          "UPDATE post_targets SET lease_id=NULL,lease_until=NULL WHERE id=$1 AND lease_id=$2",
          [row.id, lease],
        );
        throw error;
      }
    },
    undefined,
    async (current) => {
      const post = await first(
        current,
        "SELECT 1 FROM posts WHERE id=$1 AND status='scheduled' AND revision=$2 FOR UPDATE",
        [postId, revision],
      );
      const target =
        post &&
        (await first(
          current,
          `SELECT 1 FROM post_targets WHERE id=$1 AND lease_id=$2 AND checkpoint=$3
       AND state IN ('processing','action_required','uncertain') FOR UPDATE`,
          [row.id, lease, row.checkpoint],
        ));
      ensure(target, "stale_revision", 409);
      await stopTargets(current, postId, revision);
      await markCancelled(current, postId);
    },
  );
}
async function stopPending(context: Context, id: string, revision: number, explicit = false) {
  const { db } = context;
  const rows = await db.query(
    "SELECT t.id,t.state,t.checkpoint,t.native_at,t.attempt,t.remote_id AS receipt,t.published_at,t.error_code,t.workspace_id,t.brand_id,t.account_id,a.grant_id,a.remote_id,a.authorization_version FROM post_targets t JOIN social_accounts a ON t.account_id=a.id WHERE t.post_id=$1 AND t.revision=$2 ORDER BY t.id FOR UPDATE OF t",
    [id, revision],
  );
  const single = rows.rows[0];
  if (
    explicit &&
    rows.rows.length === 1 &&
    single.native_at &&
    single.checkpoint &&
    ["processing", "action_required", "uncertain"].includes(single.state)
  ) {
    ensure(!single.receipt && !single.published_at, "delivery_started", 409);
    return reserveCancellation(context, id, revision, single as NativeBooking);
  }
  ensure(
    rows.rows.every(
      (row) =>
        !row.checkpoint &&
        !row.receipt &&
        !row.published_at &&
        (["draft", "queued", "cancelled"].includes(row.state) ||
          (row.state === "action_required" &&
            row.attempt === 0 &&
            ["approval_revoked", "too_late"].includes(row.error_code))),
    ),
    "delivery_started",
    409,
  );
  await stopTargets(db, id, revision);
}
async function stopTargets(db: Db, id: string, revision: number) {
  await db.query(
    "UPDATE post_targets SET state='cancelled',run_at=NULL,checkpoint=NULL,native_at=NULL,lease_id=NULL,lease_until=NULL WHERE post_id=$1 AND revision=$2",
    [id, revision],
  );
  await db.query(
    "UPDATE approvals SET invalidated_at=now() WHERE post_id=$1 AND invalidated_at IS NULL",
    [id],
  );
}
export async function saveDraft(
  context: Context,
  content: Content,
  existing?: { postId: string; revision: number },
) {
  const { db, actor, brand } = context;
  const id = existing?.postId || randomUUID(),
    revision = (existing?.revision ?? 0) + 1;
  if (existing) {
    const post = await findPost(db, actor, brand.id, id, true);
    ensure(post.revision === existing.revision, "stale_revision", 409);
    if (post.status === "scheduled") requireScope(actor, "schedule");
    await stopPending(context, id, post.revision);
    await db.query(
      "UPDATE posts SET status='draft',revision=$2,scheduled_at=NULL,timezone=$3,queue_id=NULL,queue_slot=NULL,updated_at=now() WHERE id=$1",
      [id, revision, brand.timezone],
    );
  } else {
    await db.query("INSERT INTO posts(id,workspace_id,brand_id,timezone) VALUES ($1,$2,$3,$4)", [
      id,
      actor.workspaceId,
      brand.id,
      brand.timezone,
    ]);
  }
  const { accounts } = await loadResources(context, content);
  const values = [actor.workspaceId, brand.id, id, revision];
  await db.query(
    "INSERT INTO post_revisions(workspace_id,brand_id,post_id,revision,content,author_id) VALUES ($1,$2,$3,$4,$5,$6)",
    [...values, content, actor.userId],
  );
  await db.query(
    "INSERT INTO post_targets(workspace_id,brand_id,post_id,revision,account_id) SELECT $1,$2,$3,$4,unnest($5::uuid[])",
    [...values, accounts.map((account) => account.id)],
  );
  const assets = allMedia(content);
  if (assets.length)
    await db.query(
      "INSERT INTO post_media(workspace_id,brand_id,post_id,revision,media_id) SELECT $1,$2,$3,$4,unnest($5::uuid[])",
      [...values, assets],
    );
  return { postId: id, revision, status: "draft" };
}
export async function deleteDraft(context: Context, input: Input<"delete_draft">) {
  const { db, actor, brand } = context;
  requireScope(actor, "admin");
  const post = await findPost(db, actor, brand.id, input.postId, true);
  ensure(post.revision === input.revision, "stale_revision", 409);
  ensure(["draft", "cancelled"].includes(post.status), "invalid_status", 409);
  // Protect every historical revision. External activity must remain available for reconciliation.
  const attempted = await first(
    db,
    `SELECT 1 FROM post_targets t WHERE t.post_id=$1
   AND (t.state NOT IN ('draft','cancelled') OR t.checkpoint IS NOT NULL OR t.native_at IS NOT NULL
   OR t.started_at IS NOT NULL OR t.attempt>0 OR t.remote_id IS NOT NULL
   OR EXISTS(SELECT 1 FROM delivery_attempts d WHERE d.target_id=t.id)) LIMIT 1`,
    [post.id],
  );
  ensure(!attempted, "delivery_started", 409);
  ensure(
    !(await first(db, "SELECT 1 FROM recurrences WHERE post_id=$1 AND state<>'ended' LIMIT 1", [
      post.id,
    ])),
    "repeats_active",
    409,
  );
  await db.query("INSERT INTO erased_posts(id,workspace_id) VALUES ($1,$2)", [
    post.id,
    actor.workspaceId,
  ]);
  await db.query("DELETE FROM posts WHERE id=$1 AND workspace_id=$2 AND brand_id=$3", [
    post.id,
    actor.workspaceId,
    brand.id,
  ]);
  return { postId: post.id, deleted: true };
}
export async function duplicate(context: Context, id: string) {
  const post = await findPost(context.db, context.actor, context.brand.id, id);
  const copy = await saveDraft(context, post.content);
  await context.db.query(
    `INSERT INTO post_labels(workspace_id,brand_id,post_id,label_id)
     SELECT workspace_id,brand_id,$2,label_id FROM post_labels WHERE post_id=$1`,
    [post.id, copy.postId],
  );
  return copy;
}
type ScheduleRow = Input<"bulk_schedule">["rows"][number] &
  Pick<Input<"schedule_post">, "creatorMode" | "avoidConflicts">;
export function checkDate(row: Pick<ScheduleRow, "at">) {
  const time = new Date(row.at).getTime();
  ensure(
    Number.isFinite(time) && time > Date.now() && time < Date.now() + 365 * 5 * 86400000,
    "invalid_time",
    422,
  );
}
// Leave time to upload, to notice and to cancel.
export const leadMs = 5 * 60000;
// Scheduling a few seconds ahead is publishing now, which needs its own permission.
export function checkLead(actor: Actor, row: Pick<ScheduleRow, "at">) {
  ensure(
    actor.kind === "session" ||
      actor.scopes.includes("publish") ||
      new Date(row.at).getTime() >= Date.now() + leadMs,
    "invalid_time",
    422,
    { minimumMinutes: leadMs / 60000 },
  );
}
async function inspectSchedule(
  context: Context,
  row: ScheduleRow,
  reschedule = false,
  immediate = false,
) {
  const post = await findPost(context.db, context.actor, context.brand.id, row.postId, true);
  ensure(post.revision === row.revision, "stale_revision", 409);
  ensure(post.status === (reschedule ? "scheduled" : "draft"), "invalid_status", 409);
  if (!immediate) checkDate(row);
  const result = await validate(context, post.content, immediate ? new Date() : new Date(row.at));
  ensure(result.valid, "validation_failed", 422, result.issues);
  const { creatorMode, nativeEligible, warnings } = result;
  ensure(creatorMode === row.creatorMode, "consent_required", 422, { creatorMode });
  if (creatorMode === "direct") await requireReview(context.db, context.actor, post.id, post.revision);
  return { ...post, nativeEligible, warnings };
}
export async function slotOccupied({ db, actor, brand }: Context, row: ScheduleRow, content: Content) {
  return !!(await first(
    db,
    `SELECT 1 FROM post_targets t JOIN posts p ON p.id=t.post_id AND p.revision=t.revision
      WHERE p.workspace_id=$1 AND p.brand_id=$2 AND p.status='scheduled' AND p.scheduled_at=$3
        AND t.account_id=ANY($4) AND p.id<>$5 AND t.state NOT IN ('cancelled','failed') LIMIT 1`,
    [
      actor.workspaceId,
      brand.id,
      new Date(row.at),
      content.targets.map((target) => target.accountId),
      row.postId,
    ],
  ));
}
export async function schedule(
  context: Context,
  row: ScheduleRow,
  reschedule = false,
  immediate = false,
) {
  const { db, actor, brand } = context;
  const post = await inspectSchedule(context, row, reschedule, immediate);
  if (row.creatorMode === "direct") await consumeReviews(db, actor, post.id, post.revision);
  if (row.avoidConflicts)
    ensure(!(await slotOccupied(context, row, post.content)), "slot_conflict", 409);
  let revision = row.revision;
  // Rescheduling reuses the exact stored content. The scheduling grant may never edit it.
  if (reschedule) revision = (await saveDraft(context, post.content, row)).revision;
  const at = immediate ? new Date() : new Date(row.at);
  const values = [post.id, revision, at, row.timezone];
  await db.query(
    "UPDATE posts SET status='scheduled',scheduled_at=$3,timezone=$4,updated_at=now() WHERE id=$1 AND revision=$2",
    values,
  );
  await db.query(
    "INSERT INTO approvals(post_id,revision,scheduled_at,timezone,workspace_id,brand_id,grant_id,creator_mode) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [...values, actor.workspaceId, brand.id, actor.grantId, row.creatorMode || null],
  );
  const native =
    post.nativeEligible &&
    !brand.simulated &&
    post.content.targets.length === 1 &&
    post.content.targets[0].privacy === "public" &&
    at.getTime() > Date.now() + 1800000;
  await db.query(
    `UPDATE post_targets t SET state='queued',
    run_at=CASE WHEN $4 AND a.network='youtube' THEN $3::timestamptz-interval '15 minutes' ELSE $3 END,
    native_at=CASE WHEN $4 AND a.network='youtube' THEN $3::timestamptz END
    FROM social_accounts a WHERE a.id=t.account_id AND t.post_id=$1 AND t.revision=$2 AND t.state='draft'`,
    [...values.slice(0, 3), native],
  );
  await reserveDeliveries(db, actor.workspaceId, post.id, revision, at, post.content, context.bookings);
  return {
    postId: post.id,
    revision,
    status: "scheduled",
    scheduledAt: at.toISOString(),
    timezone: row.timezone,
    ...(post.warnings.length ? { warnings: post.warnings } : {}),
  };
}
export async function batch(
  context: Context,
  rows: ScheduleRow[],
  commit: boolean,
  options: Pick<Input<"bulk_schedule">, "avoidConflicts" | "acceptedConflictIds"> = {},
) {
  const seen = new Set<string>(),
    slots = new Set<string>();
  const results = [];
  for (const [index, row] of rows.entries()) {
    try {
      ensure(!seen.has(row.postId), "duplicate_post", 422);
      seen.add(row.postId);
      checkLead(context.actor, row);
      const post = await inspectSchedule(context, row);
      const conflicts = post.content.targets.filter((target) => {
        const slot = target.accountId + "/" + new Date(row.at).valueOf();
        const duplicate = slots.has(slot);
        slots.add(slot);
        return duplicate;
      });
      const busy = await slotOccupied(context, row, post.content);
      results.push({
        index,
        valid: true,
        conflict: !!busy || conflicts.length > 0,
        postId: row.postId,
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      results.push({
        index,
        valid: false,
        code: error.code,
        ...(error.code === "consent_required" ? (error.fields as object) : { fields: error.fields }),
      });
    }
  }
  const valid = results.every((row) => row.valid);
  if (!commit) return { valid, rows: results };
  ensure(valid, "invalid_batch", 422, results);
  if (options.avoidConflicts || options.acceptedConflictIds) {
    const accepted = new Set(options.acceptedConflictIds);
    ensure(
      [...accepted].every((id) => seen.has(id)),
      "invalid_batch",
      422,
    );
    ensure(
      !results.some((row) => row.conflict && !accepted.has(rows[row.index].postId)),
      "slot_conflict",
      409,
    );
  }
  const scheduled = [];
  for (const row of rows) scheduled.push(await schedule(context, row));
  return { scheduled };
}
export async function cancel(context: Context, input: Input<"cancel_schedule">) {
  const { db, actor, brand } = context;
  const post = await findPost(db, actor, brand.id, input.postId, true);
  ensure(post.revision === input.revision && post.status === "scheduled", "stale_revision", 409);
  const pending = await stopPending(context, post.id, post.revision, true);
  if (pending) return pending;
  return markCancelled(db, post.id);
}
async function markCancelled(db: Db, postId: string) {
  await db.query(
    "UPDATE posts SET status='cancelled',queue_id=NULL,queue_slot=NULL,updated_at=now() WHERE id=$1",
    [postId],
  );
  return { postId, status: "cancelled" };
}
export async function retry(context: Context, input: Input<"retry_failed_targets">) {
  const { db, actor, brand } = context;
  checkAccounts(actor, input.accountIds);
  const post = await findPost(db, actor, brand.id, input.postId, true);
  ensure(post.revision === input.revision, "stale_revision", 409);
  const valid = await first(
    db,
    `SELECT ok.creator_mode FROM approvals ok JOIN access_grants g ON g.id=ok.grant_id
     WHERE ok.post_id=$1 AND ok.revision=$2 AND ok.invalidated_at IS NULL
       AND g.withdrawn_at IS NULL AND (g.kind='session' OR g.revoked_at IS NULL)`,
    [post.id, post.revision],
  );
  ensure(valid, "approval_missing", 409);
  const { issues, variants, creatorMode } = await validate(context, post.content);
  if (
    creatorMode &&
    variants.some((v) => v.network === "tiktok" && input.accountIds.includes(v.accountId))
  ) {
    if (creatorMode === "direct" && cloud()) {
      ensure(input.creatorMode === "direct", "consent_required", 422);
      await requireReview(db, actor, post.id, post.revision, input.accountIds);
      await consumeReviews(db, actor, post.id, post.revision, input.accountIds);
    }
    ensure(
      valid.creator_mode === creatorMode && (creatorMode === "inbox" || actor.kind === "session"),
      "consent_required",
      422,
    );
  }
  ensure(
    !issues.some((issue) => input.accountIds.includes(issue.accountId)),
    "validation_failed",
    422,
    issues,
  );
  const result = await db.query(
    `UPDATE post_targets SET state='queued',error_code=NULL,run_at=now(),lease_until=NULL,lease_id=NULL,started_at=NULL,
    native_at=NULL,polls=0,retry_requested_at=now(),retry_grant_id=$4
 WHERE post_id=$1 AND revision=$2 AND state='failed' AND remote_id IS NULL AND published_at IS NULL AND checkpoint IS NULL AND account_id=ANY($3) RETURNING id`,
    [post.id, post.revision, input.accountIds, actor.grantId],
  );
  ensure(result.rowCount === input.accountIds.length, "not_retryable", 409);
  await db.query("UPDATE posts SET status='scheduled',updated_at=now() WHERE id=$1", [post.id]);
  await reserveDeliveries(
    db,
    actor.workspaceId,
    post.id,
    post.revision,
    new Date(),
    post.content,
    context.bookings,
    input.accountIds,
  );
  return { postId: post.id, retried: input.accountIds };
}
export async function resolve(context: Context, input: Input<"resolve_target">) {
  const { db, actor, brand } = context;
  const post = await findPost(db, actor, brand.id, input.postId, true);
  ensure(post.revision === input.revision, "stale_revision", 409);
  const published = input.resolution === "published";
  ensure(!published || input.remoteId, "receipt_required", 422);
  const updated = await db.query(
    `UPDATE post_targets SET state=$4,remote_id=$5,published_at=CASE WHEN $4='published' THEN now() END,checkpoint=NULL,error_code='manual_resolution',run_at=NULL WHERE post_id=$1 AND revision=$2 AND id=$3 AND state IN ('uncertain','action_required') AND (lease_until IS NULL OR lease_until<clock_timestamp()) AND remote_id IS NULL AND published_at IS NULL`,
    [
      post.id,
      post.revision,
      input.targetId,
      published ? "published" : "failed",
      published ? input.remoteId : null,
    ],
  );
  ensure(updated.rowCount, "not_resolvable", 409);
  return { targetId: input.targetId, resolution: input.resolution };
}
