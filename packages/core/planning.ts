import { cloud } from "./deployment";
import { randomInt } from "node:crypto";
import { Temporal } from "@js-temporal/polyfill";
import type { Brand, Content, Input } from "../contracts/index";
import { first, type Db } from "../db/index";
import { checkedTransaction } from "./checked-transaction";
import { reserveProviderSlots, type Destination } from "./cloud/provider-capacity";
import { localDate, slots, type Cadence } from "./cadence";
import { leadMs, saveDraft, schedule, slotOccupied, validate } from "./posts";
import { findPost } from "./queries";
import { AppError, checkAccounts, ensure, type Actor } from "./security";

type Context = { db: Db; actor: Actor; brand: Brand };
type Queue = Cadence & { id: string; name: string; spreadMinutes: number };
export const lockCalendar = (db: Db, brandId: string) =>
  db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 59))", [brandId]);

// Take the lock in a separate statement so the following quota check sees
// inserts committed while this operation was waiting.
export const lockInventory = (db: Db, brandId: string) =>
  db.query("SELECT id FROM brands WHERE id=$1 FOR NO KEY UPDATE", [brandId]);

export async function listLabels({ db, actor, brand }: Context) {
  const { rows } = await db.query(
    `SELECT l.id,l.name,l.color,(SELECT count(*)::int FROM post_labels p WHERE p.label_id=l.id) AS posts
     FROM labels l WHERE l.workspace_id=$1 AND l.brand_id=$2 ORDER BY lower(l.name),l.id`,
    [actor.workspaceId, brand.id],
  );
  return { items: rows };
}
export async function saveLabel({ db, actor, brand }: Context, input: Input<"save_label">) {
  if (input.labelId) checkShared(actor);
  else await lockInventory(db, brand.id);
  const values = [actor.workspaceId, brand.id, input.name, input.color];
  const row = input.labelId
    ? await first(
        db,
        "UPDATE labels SET name=$3,color=$4 WHERE workspace_id=$1 AND brand_id=$2 AND id=$5 RETURNING id",
        [...values, input.labelId],
      )
    : await first(
        db,
        `INSERT INTO labels(workspace_id,brand_id,name,color)
         SELECT $1,$2,$3,$4 WHERE (SELECT count(*) FROM labels WHERE brand_id=$2)<100 RETURNING id`,
        values,
      );
  ensure(row, input.labelId ? "not_found" : "limit_reached", input.labelId ? 404 : 409);
  return { id: row.id, name: input.name, color: input.color };
}
export async function deleteLabel({ db, actor, brand }: Context, input: Input<"delete_label">) {
  checkShared(actor);
  const row = await first(
    db,
    "DELETE FROM labels WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 RETURNING id",
    [actor.workspaceId, brand.id, input.labelId],
  );
  ensure(row);
  return { id: row.id, deleted: true };
}
export async function labelPost({ db, actor, brand }: Context, input: Input<"set_post_labels">) {
  const post = await findPost(db, actor, brand.id, input.postId, true);
  const labels = [...new Set(input.labelIds)];
  await db.query("DELETE FROM post_labels WHERE post_id=$1", [post.id]);
  const added = await db.query(
    `INSERT INTO post_labels(workspace_id,brand_id,post_id,label_id)
     SELECT workspace_id,brand_id,$3,id FROM labels WHERE workspace_id=$1 AND brand_id=$2 AND id=ANY($4)`,
    [actor.workspaceId, brand.id, post.id, labels],
  );
  ensure(added.rowCount === labels.length, "not_found", 404);
  return { postId: post.id, labelIds: labels };
}

// Labels and queues belong to the whole brand. A client limited to some accounts may add its
// own, but changing or deleting one would reach posts of accounts it cannot see.
const checkShared = (actor: Actor) => ensure(!actor.accountIds, "account_forbidden", 403);
const queueColumns = `id,name,timezone,days,times,spread_minutes AS "spreadMinutes"`;
async function findQueue({ db, actor, brand }: Context, id: string) {
  const row = await first<Queue>(
    db,
    `SELECT ${queueColumns} FROM posting_queues WHERE workspace_id=$1 AND brand_id=$2 AND id=$3`,
    [actor.workspaceId, brand.id, id],
  );
  ensure(row);
  return row;
}
async function takenSlots(db: Db, queueId: string) {
  const { rows } = await db.query<{ slot: Date }>(
    "SELECT queue_slot AS slot FROM posts WHERE queue_id=$1 AND queue_slot>now()",
    [queueId],
  );
  return new Set(rows.map((row) => row.slot.getTime()));
}
// The random delay is added after this check.
const soonest = () => new Date(Date.now() + leadMs);
export async function listQueues(context: Context) {
  const { db, actor, brand } = context;
  const { rows } = await db.query<Queue & { busy: Date[] }>(
    `SELECT ${queueColumns},ARRAY(SELECT queue_slot FROM posts p WHERE p.queue_id=q.id AND p.queue_slot>now()) AS busy
     FROM posting_queues q WHERE workspace_id=$1 AND brand_id=$2 ORDER BY created_at,id`,
    [actor.workspaceId, brand.id],
  );
  const items = [];
  for (const { busy, ...queue } of rows) {
    const taken = new Set(busy.map((slot) => slot.getTime()));
    const nextSlots: string[] = [];
    for (const slot of slots(queue, soonest())) {
      if (!taken.has(slot.getTime())) nextSlots.push(slot.toISOString());
      if (nextSlots.length === 5) break;
    }
    items.push({ ...queue, scheduled: taken.size, nextSlots });
  }
  return { items };
}
export async function saveQueue({ db, actor, brand }: Context, input: Input<"save_queue">) {
  if (input.queueId) checkShared(actor);
  const days = [...new Set(input.days)].sort();
  const times = [...new Set(input.times)].sort();
  const values = [actor.workspaceId, brand.id, input.name, input.timezone, days, times];
  const row = input.queueId
    ? await first(
        db,
        `UPDATE posting_queues SET name=$3,timezone=$4,days=$5,times=$6,spread_minutes=$7
         WHERE workspace_id=$1 AND brand_id=$2 AND id=$8 RETURNING id`,
        [...values, input.spreadMinutes, input.queueId],
      )
    : await first(
        db,
        `INSERT INTO posting_queues(workspace_id,brand_id,name,timezone,days,times,spread_minutes)
         SELECT $1,$2,$3,$4,$5,$6,$7 WHERE (SELECT count(*) FROM posting_queues WHERE brand_id=$2)<30 RETURNING id`,
        [...values, input.spreadMinutes],
      );
  ensure(row, input.queueId ? "not_found" : "limit_reached", input.queueId ? 404 : 409);
  return { id: row.id };
}
export async function deleteQueue({ db, actor, brand }: Context, input: Input<"delete_queue">) {
  checkShared(actor);
  // Posts already scheduled from this queue keep their approved time.
  await db.query(
    "UPDATE posts SET queue_slot=NULL WHERE queue_id=$3 AND queue_slot IS NOT NULL AND workspace_id=$1 AND brand_id=$2",
    [actor.workspaceId, brand.id, input.queueId],
  );
  const row = await first(
    db,
    "DELETE FROM posting_queues WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 RETURNING id",
    [actor.workspaceId, brand.id, input.queueId],
  );
  ensure(row);
  return { id: row.id, deleted: true };
}
// The caller holds the calendar lock, so two requests can never take the same slot.
export async function enqueue(
  context: Context & { delays?: Map<string, number> },
  queueId: string,
  rows: Input<"add_to_queue">["rows"],
) {
  const { db } = context;
  const queue = await findQueue(context, queueId);
  const taken = await takenSlots(db, queue.id);
  const scheduled = [];
  ensure(new Set(rows.map((row) => row.postId)).size === rows.length, "duplicate_post", 422);
  const free = slots(queue, soonest());
  for (const row of rows) {
    const post = await findPost(db, context.actor, context.brand.id, row.postId, true);
    let placed;
    for (let next = free.next(); !next.done; next = free.next()) {
      const slot = next.value;
      if (taken.has(slot.getTime())) continue;
      // Reuse the draw only for this candidate when a provider check
      // requires a second transaction. A different slot still gets a fresh draw.
      let delay = 0;
      if (queue.spreadMinutes > 0) {
        const key = row.postId + ":" + slot.getTime() + ":" + queue.spreadMinutes;
        delay = context.delays?.get(key) ?? randomInt(queue.spreadMinutes + 1);
        context.delays?.set(key, delay);
      }
      const at = new Date(slot.getTime() + delay * 60000).toISOString();
      const request = { ...row, at, timezone: queue.timezone };
      if (await slotOccupied(context, request, post.content)) continue;
      placed = await schedule(context, request);
      await db.query("UPDATE posts SET queue_id=$2,queue_slot=$3 WHERE id=$1", [
        post.id,
        queue.id,
        slot,
      ]);
      taken.add(slot.getTime());
      break;
    }
    ensure(placed, "queue_full", 409);
    scheduled.push(placed);
  }
  return { scheduled };
}

type Recurrence = Omit<Cadence, "times"> & {
  id: string;
  postId: string;
  revision: number;
  time: string;
  everyWeeks: number;
  creatorMode: "inbox" | null;
  state: string;
  nextAt: Date | null;
  lastAt: Date | null;
};
const recurrenceColumns = `c.id,c.post_id AS "postId",c.revision,c.timezone,c.days,c.time,c.every_weeks AS "everyWeeks",
 c.anchor::text,c.until::text,c.creator_mode AS "creatorMode",c.state,c.next_at AS "nextAt",
 c.last_post_id AS "lastPostId",c.last_error AS "lastError"`;
// Each local date gets one post at most. Pausing, resuming or moving the time never repeats a
// date that already has its post, even if the owner cancelled it.
function following(row: Omit<Cadence, "times"> & { time: string }, after: Date, lastAt: Date | null) {
  const used = lastAt && localDate(lastAt, row.timezone);
  for (const slot of slots({ ...row, times: [row.time] }, after, 800))
    if (!used || Temporal.PlainDate.compare(localDate(slot, row.timezone), used) > 0) return slot;
  return null;
}

export async function listRecurrences({ db, actor, brand }: Context) {
  const { rows } = await db.query<Recurrence & { content: Content }>(
    `SELECT ${recurrenceColumns},r.content->>'title' AS title,left(r.content->>'text',140) AS text,
      ARRAY(SELECT v->>'accountId' FROM jsonb_array_elements(r.content->'targets') v) AS "accountIds"
     FROM recurrences c JOIN post_revisions r ON r.post_id=c.post_id AND r.revision=c.revision
     WHERE c.workspace_id=$1 AND c.brand_id=$2 AND ($3::uuid[] IS NULL OR NOT EXISTS(
       SELECT 1 FROM jsonb_array_elements(r.content->'targets') v WHERE NOT ((v->>'accountId')::uuid=ANY($3))))
     ORDER BY c.created_at,c.id`,
    [actor.workspaceId, brand.id, actor.accountIds],
  );
  return { items: rows };
}
export async function saveRecurrence(context: Context, input: Input<"save_recurrence">) {
  const { db, actor, brand } = context;
  const post = await findPost(db, actor, brand.id, input.postId, true);
  ensure(post.revision === input.revision, "stale_revision", 409);
  const { valid, issues, creatorMode, warnings } = await validate(context, post.content);
  ensure(valid, "validation_failed", 422, issues);
  // Direct TikTok publication needs fresh creator choices for every single post.
  ensure(creatorMode !== "direct", "repeat_unavailable", 422);
  ensure(creatorMode === input.creatorMode, "consent_required", 422, { creatorMode });
  const today = Temporal.Now.plainDateISO(input.timezone).toString();
  const anchor = input.startOn ?? today;
  ensure(!input.until || input.until >= anchor, "invalid_range", 422);
  const cadence = {
    ...input,
    days: [...new Set(input.days)].sort(),
    anchor,
    until: input.until ?? null,
  };
  // This also checks access to the accounts of the series being replaced.
  const previous = input.recurrenceId ? await findRecurrence(context, input.recurrenceId) : undefined;
  let lastAt = previous?.lastAt ?? null;
  let nextAt = following(cadence, soonest(), lastAt);
  // A source that is still scheduled already covers its own date.
  if (
    nextAt &&
    post.status === "scheduled" &&
    post.scheduledAt &&
    localDate(new Date(post.scheduledAt), input.timezone).equals(localDate(nextAt, input.timezone))
  ) {
    lastAt = new Date(post.scheduledAt);
    nextAt = following(cadence, nextAt, lastAt);
  }
  ensure(nextAt, "invalid_time", 422);
  const values = [
    actor.workspaceId,
    brand.id,
    post.id,
    post.revision,
    actor.grantId,
    input.timezone,
    cadence.days,
    input.time,
    input.everyWeeks,
    anchor,
    cadence.until,
    input.creatorMode ?? null,
    nextAt,
    lastAt,
  ];
  if (!previous || previous.state === "ended") await lockInventory(db, brand.id);
  if (previous?.state === "ended") {
    const room = await first(
      db,
      "SELECT 1 WHERE (SELECT count(*) FROM recurrences WHERE brand_id=$1 AND state<>'ended')<100",
      [brand.id],
    );
    ensure(room, "limit_reached", 409);
  }
  const row = input.recurrenceId
    ? await first(
        db,
        `UPDATE recurrences SET post_id=$3,revision=$4,grant_id=$5,timezone=$6,days=$7,time=$8,every_weeks=$9,
          anchor=$10,until=$11,creator_mode=$12,next_at=$13,last_at=$14,state='active',last_error=NULL
         WHERE workspace_id=$1 AND brand_id=$2 AND id=$15 RETURNING id`,
        [...values, input.recurrenceId],
      )
    : await first(
        db,
        `INSERT INTO recurrences(workspace_id,brand_id,post_id,revision,grant_id,timezone,days,time,every_weeks,anchor,until,creator_mode,next_at,last_at)
         SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14
         WHERE (SELECT count(*) FROM recurrences WHERE brand_id=$2 AND state<>'ended')<100 RETURNING id`,
        values,
      );
  ensure(row, input.recurrenceId ? "not_found" : "limit_reached", input.recurrenceId ? 404 : 409);
  return { id: row.id, nextAt: nextAt.toISOString(), ...(warnings.length ? { warnings } : {}) };
}
async function findRecurrence({ db, actor, brand }: Context, id: string) {
  const row = await first<Recurrence & { accountIds: string[] }>(
    db,
    `SELECT ${recurrenceColumns},c.last_at AS "lastAt",ARRAY(SELECT t.account_id FROM post_targets t WHERE t.post_id=c.post_id AND t.revision=c.revision) AS "accountIds"
     FROM recurrences c WHERE c.workspace_id=$1 AND c.brand_id=$2 AND c.id=$3 FOR UPDATE OF c`,
    [actor.workspaceId, brand.id, id],
  );
  ensure(row);
  checkAccounts(actor, row.accountIds);
  return row;
}
export async function pauseRecurrence(context: Context, input: Input<"pause_recurrence">) {
  const row = await findRecurrence(context, input.recurrenceId);
  ensure(row.state !== "ended", "invalid_status", 409);
  // Resuming is a new approval by whoever resumes it. Missed dates are never sent late.
  const nextAt = input.paused ? null : following(row, soonest(), row.lastAt);
  const state = input.paused ? "paused" : nextAt ? "active" : "ended";
  await context.db.query(
    "UPDATE recurrences SET state=$2,next_at=$3,last_error=NULL,grant_id=$4 WHERE id=$1",
    [row.id, state, nextAt, context.actor.grantId],
  );
  return { id: row.id, state, nextAt: nextAt?.toISOString() ?? null };
}
export async function deleteRecurrence(context: Context, input: Input<"delete_recurrence">) {
  const row = await findRecurrence(context, input.recurrenceId);
  await context.db.query("DELETE FROM recurrences WHERE id=$1", [row.id]);
  return { id: row.id, deleted: true };
}

// Rebuild the approving identity for background work. Signing out keeps an owner's
// approvals, but a revoked machine grant stops everything it had set up. The shared lock
// makes a simultaneous revocation wait, so it always finds the work created here.
export async function approver(db: Db, grantId: string) {
  return first<Actor>(
    db,
    `SELECT g.fingerprint,g.id AS "grantId",g.workspace_id AS "workspaceId",g.user_id AS "userId",
      g.brand_id AS "brandId",g.account_ids AS "accountIds",g.kind,g.scopes,u.email,m.role
     FROM memberships m JOIN access_grants g USING(user_id,workspace_id) JOIN users u ON u.id=g.user_id
     WHERE g.id=$1 AND g.withdrawn_at IS NULL AND m.removed_at IS NULL AND (g.kind='session' OR g.revoked_at IS NULL) AND workspace_available(g.workspace_id,${cloud()}) FOR SHARE OF m,g`,
    [grantId],
  );
}
export const notice = (
  db: Db,
  brand: { workspaceId: string; brandId: string },
  event: string,
  code: string,
  postId: string | null = null,
) =>
  db.query("INSERT INTO alerts(workspace_id,brand_id,event,code,post_id) VALUES ($1,$2,$3,$4,$5)", [
    brand.workspaceId,
    brand.brandId,
    event,
    code,
    postId,
  ]);
const dayMs = 86400000;
// Turn the next due occurrence into a normal scheduled post, one day ahead, so it shows
// in the calendar and can still be edited or cancelled.
export async function repeatOne(now = new Date()) {
  let selected: { id: string; version: string } | undefined;
  return checkedTransaction(async (db, outside) => {
    const row = await first<
      Recurrence & {
        nextAt: Date;
        grantId: string;
        workspaceId: string;
        brandId: string;
        version: string;
      }
    >(
      db,
      `SELECT ${recurrenceColumns},c.xmin::text AS version,c.last_at AS "lastAt",c.grant_id AS "grantId",c.workspace_id AS "workspaceId",c.brand_id AS "brandId"
       FROM recurrences c JOIN workspaces w ON w.id=c.workspace_id JOIN access_grants g ON g.id=c.grant_id
       WHERE c.state='active' AND NOT w.paused AND workspace_available(w.id,${cloud()}) AND c.next_at<=$1 AND ($2::uuid IS NULL OR (c.id=$2 AND c.xmin::text=$3))
       ORDER BY c.next_at,c.id LIMIT 1 FOR UPDATE OF c SKIP LOCKED FOR SHARE OF g SKIP LOCKED`,
      [new Date(now.getTime() + dayMs), selected?.id, selected?.version],
    );
    if (!row) return false;
    // Never consume an occurrence edited or already advanced by a second
    // worker while checking the provider. xmin is local to this short operation.
    selected = row;
    const actor = await approver(db, row.grantId);
    if (!actor) {
      await db.query(
        "UPDATE recurrences SET state='paused',next_at=NULL,last_error='approval_revoked' WHERE id=$1",
        [row.id],
      );
      await notice(db, row, "automation.failed", "approval_revoked", row.postId);
      return true;
    }
    const nextAt = following(row, new Date(Math.max(row.nextAt.getTime(), now.getTime())), row.lastAt);
    const settle = (error: string | null, postId: string | null) =>
      db.query(
        `UPDATE recurrences SET next_at=$2,state=CASE WHEN $2::timestamptz IS NULL THEN 'ended' ELSE 'active' END,
         last_error=$3,last_post_id=COALESCE($4,last_post_id),last_at=CASE WHEN $4::uuid IS NULL THEN last_at ELSE $5 END
         WHERE id=$1`,
        [row.id, nextAt, error, postId, row.nextAt],
      );
    await lockCalendar(db, row.brandId);
    await db.query("SAVEPOINT occurrence");
    try {
      ensure(row.nextAt > now, "too_late", 409);
      const brand = await first<Brand>(
        db,
        "SELECT id,name,timezone,simulated FROM brands WHERE id=$1",
        [row.brandId],
      );
      const context = { db, actor, brand: brand!, bookings: [] as Destination[] };
      const source = await first<{ content: Content }>(
        db,
        "SELECT content FROM post_revisions WHERE post_id=$1 AND revision=$2",
        [row.postId, row.revision],
      );
      const { postId, revision } = await saveDraft(context, source!.content);
      await db.query(
        `INSERT INTO post_labels(workspace_id,brand_id,post_id,label_id)
         SELECT workspace_id,brand_id,$2,label_id FROM post_labels WHERE post_id=$1`,
        [row.postId, postId],
      );
      await schedule(context, {
        postId,
        revision,
        at: row.nextAt.toISOString(),
        timezone: row.timezone,
        creatorMode: row.creatorMode ?? undefined,
        avoidConflicts: true,
      });
      await reserveProviderSlots(db, context.bookings, outside);
      await settle(null, postId);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await db.query("ROLLBACK TO SAVEPOINT occurrence");
      await settle(error.code, null);
      await notice(db, row, "automation.failed", error.code, row.postId);
    }
    return true;
  });
}
