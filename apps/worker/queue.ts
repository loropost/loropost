import { cloud } from "../../packages/core/deployment";
import { approvedNetworks, publishingNetworks } from "../../packages/core/cloud/networks";
import { randomUUID } from "node:crypto";
import { effectiveContent } from "../../packages/contracts/index";
import { deliveryWindowMs } from "../../packages/core/runtime";
import { pool, first, transaction, type Db } from "../../packages/db/index";
import { AppError, demoEnabled, ensure, unseal, seal } from "../../packages/core/security";
import { simulated } from "../../packages/providers/simulated";
import {
  liveReceipt,
  withWarning,
  type Checkpoint,
  type Receipt,
  type Publisher,
} from "../../packages/providers/contract";
import type { Delivery } from "../../packages/providers/delivery";
export type Options = {
  now?: Date;
  workspaceId?: string;
  live?: Publisher<Delivery>;
  leaseSeconds?: number;
};
type ClaimRow = Omit<Delivery, "save" | "check" | "checkpoint"> & {
  encrypted: string | null;
  approved: boolean;
  requestedAt: Date;
  publishedAt: Date | null;
  receiptId: string | null;
  receiptUrl: string | null;
  state: string;
};
// A first comment that could not be sent by then would look out of place.
const commentWindowMs = 6 * 3600000;
// Session logout preserves owner approvals. A revoked machine grant must stop its retries.
const retryAuthorized = `(t.retry_grant_id IS NULL OR EXISTS(
  SELECT 1 FROM access_grants retry WHERE retry.id=t.retry_grant_id AND retry.workspace_id=t.workspace_id
  AND retry.withdrawn_at IS NULL AND (retry.kind='session' OR retry.revoked_at IS NULL)))`;
// Under a simultaneous burst, walk workspaces in least-recently-served
// order and look up a single candidate in each queue. Sorting the entire
// backlog (including post bodies) on every claim is prohibitively expensive.
// For a quiet queue the global due-time index is cheaper, including when
// almost all tenants have nothing scheduled.
async function cloudCandidate(db: Db, options: Options, now: Date) {
  const active = await first(
    db,
    `SELECT count(*)::int AS n FROM (
 SELECT 1 FROM post_targets WHERE state IN ('queued','processing','sending')
 AND run_at<=$1 AND (lease_until IS NULL OR lease_until<clock_timestamp())
 AND ($2::uuid IS NULL OR workspace_id=$2) LIMIT 65) due`,
    [now, options.workspaceId],
  );
  if (!active?.n) return;
  const eligible = `t.state IN ('queued','processing','sending') AND t.run_at<=$1
 AND (t.lease_until IS NULL OR t.lease_until<clock_timestamp())
 AND a.state='active' AND NOT w.paused
 AND CASE WHEN b.simulated THEN $3::boolean ELSE a.network=ANY($4::text[])
 AND (c.status IN ('internal','review') OR a.network=ANY($5::text[])) END`;
  const subscribed = `c.suspended_at IS NULL AND c.closing_at IS NULL
 AND (c.status='internal' OR (c.status IN ('trialing','active','review') AND c.paid_until>statement_timestamp()))
 AND ($2::uuid IS NULL OR c.workspace_id=$2)`;
  const joins = `JOIN workspaces w ON w.id=t.workspace_id
 JOIN brands b ON b.id=t.brand_id JOIN social_accounts a ON a.id=t.account_id`;
  const sparse = `SELECT t.id FROM post_targets t ${joins} JOIN cloud_workspaces c ON c.workspace_id=t.workspace_id
 WHERE ${eligible} AND ${subscribed} ORDER BY c.last_claim_at NULLS FIRST,t.run_at,t.id
 LIMIT 1 FOR UPDATE OF t,c SKIP LOCKED`;
  const burst = `SELECT candidate.id FROM cloud_workspaces c CROSS JOIN LATERAL (
 SELECT t.id FROM post_targets t ${joins} WHERE t.workspace_id=c.workspace_id AND ${eligible}
 ORDER BY t.run_at,t.id LIMIT 1 FOR UPDATE OF t SKIP LOCKED) candidate
 WHERE ${subscribed} ORDER BY c.last_claim_at NULLS FIRST,c.workspace_id LIMIT 1 FOR UPDATE OF c SKIP LOCKED`;
  return first<{ id: string }>(db, active.n <= 64 ? sparse : burst, [
    now,
    options.workspaceId,
    demoEnabled(),
    options.live ? publishingNetworks() : [],
    approvedNetworks(),
  ]);
}
async function claim(options: Options) {
  const maxDelay = deliveryWindowMs();
  if (maxDelay === null) return;
  const lease = randomUUID(),
    seconds = options.leaseSeconds ?? 120;
  const now = options.now ?? new Date();
  return transaction(async (db) => {
    const candidate = cloud() ? await cloudCandidate(db, options, now) : undefined;
    if (cloud() && !candidate) return;
    const row = await first<ClaimRow>(
      db,
      `SELECT t.id,t.workspace_id AS "workspaceId",t.brand_id AS "brandId",t.post_id AS "postId",t.account_id AS "accountId",
 t.revision,t.attempt,t.polls,t.native_at AS "nativeAt",t.state,t.run_at AS "runAt",t.checkpoint AS encrypted,t.published_at AS "publishedAt",t.remote_id AS "receiptId",t.remote_url AS "receiptUrl",p.scheduled_at AS "scheduledAt",
 COALESCE(t.retry_requested_at,t.native_at-interval '15 minutes',p.scheduled_at) AS "requestedAt",
 (SELECT ok.creator_mode FROM approvals ok WHERE ok.post_id=t.post_id AND ok.revision=t.revision AND ok.invalidated_at IS NULL) AS "creatorMode",
 a.network,a.remote_id AS "remoteId",a.grant_id AS "grantId",a.authorization_version AS "authorizationVersion",b.simulated,a.behavior,r.content,
 (p.revision=t.revision AND p.status='scheduled' AND ${retryAuthorized} AND EXISTS(
 SELECT 1 FROM approvals ok JOIN access_grants g ON ok.grant_id=g.id WHERE ok.post_id=t.post_id AND ok.revision=t.revision AND ok.invalidated_at IS NULL
 AND ok.scheduled_at=p.scheduled_at AND g.withdrawn_at IS NULL AND (g.kind='session' OR g.revoked_at IS NULL))) AS approved
 FROM post_targets t JOIN posts p ON p.id=t.post_id JOIN post_revisions r ON r.post_id=t.post_id AND r.revision=t.revision
 JOIN workspaces w ON w.id=t.workspace_id JOIN brands b ON b.id=t.brand_id JOIN social_accounts a ON a.id=t.account_id
 ${cloud() ? "JOIN cloud_workspaces c ON c.workspace_id=w.id" : ""}
 WHERE ${cloud() ? "t.id=$6 AND " : ""}workspace_available(w.id,${cloud()}) AND t.state IN ('queued','processing','sending') AND t.run_at<=$1 AND (t.lease_until IS NULL OR t.lease_until<clock_timestamp())
 AND a.state='active' AND NOT w.paused AND ($2::uuid IS NULL OR t.workspace_id=$2)
 AND CASE WHEN b.simulated THEN $3::boolean ELSE a.network=ANY($4::text[]) END
 AND ${cloud() ? "(b.simulated OR c.status IN ('internal','review') OR a.network=ANY($5::text[]))" : "$5::text[] IS NOT NULL"}
 ORDER BY t.run_at,t.id FOR UPDATE OF t${cloud() ? ",c" : ""} SKIP LOCKED LIMIT 1`,
      [
        now,
        options.workspaceId,
        demoEnabled(),
        options.live ? publishingNetworks() : [],
        approvedNetworks(),
        ...(candidate ? [candidate.id] : []),
      ],
    );
    if (!row) return;
    if (cloud())
      await db.query(
        "UPDATE cloud_workspaces SET last_claim_at=clock_timestamp() WHERE workspace_id=$1",
        [row.workspaceId],
      );
    const operation =
      row.state === "sending" ? "reconcile" : row.state === "processing" ? "poll" : "send";
    const expired = (time: number, windowMs: number) =>
      !row.requestedAt ||
      time - row.requestedAt.getTime() > windowMs ||
      (row.nativeAt != null && time >= row.nativeAt.getTime());
    const late = operation === "send" && expired(now.getTime(), maxDelay);
    const hold = async (reason: string) => {
      // Preserve provider evidence and let the next destination advance. A broken
      // checkpoint must never turn a poll into a fresh send.
      const state = operation === "send" && row.encrypted === null ? "action_required" : "uncertain";
      await db.query(
        "UPDATE post_targets SET state=$3,error_code=$2,run_at=NULL,lease_until=NULL,lease_id=NULL WHERE id=$1",
        [row.id, reason, state],
      );
      await db.query(
        "UPDATE delivery_attempts SET finished_at=clock_timestamp(),outcome=$2,error_code=$3 WHERE target_id=$1 AND finished_at IS NULL",
        [row.id, state, reason],
      );
      return null;
    };
    let checkpoint: Checkpoint | undefined;
    if (row.encrypted !== null && operation !== "send")
      try {
        checkpoint = unseal<Checkpoint>(row.encrypted, "delivery:" + row.id);
      } catch {
        // Reported below as an unavailable checkpoint.
      }
    const progress = liveReceipt(checkpoint);
    // A verified publication survives the loss of the encryption key or
    // comment checkpoint. Never repeat a write to reconstruct a comment.
    const detached = !!(row.publishedAt && row.receiptId && progress?.remoteId !== row.receiptId);
    const receipt = detached
      ? { state: "published" as const, remoteId: row.receiptId!, url: row.receiptUrl ?? undefined }
      : progress;
    if (
      receipt &&
      (detached ||
        !row.approved ||
        now.getTime() - (row.publishedAt ?? now).getTime() > commentWindowMs)
    ) {
      // The post is public. Losing its approval or its moment only cancels the first comment.
      const { warning } = withWarning(
        receipt,
        detached && progress
          ? "receipt_conflict"
          : detached || checkpoint?.step === "commenting"
            ? "comment_unconfirmed"
            : "comment_failed",
      );
      await db.query(
        `UPDATE post_targets SET state='published',error_code=$2,remote_id=$3,remote_url=$4,published_at=COALESCE(published_at,$5),
          checkpoint=NULL,run_at=NULL,lease_until=NULL,lease_id=NULL WHERE id=$1`,
        [row.id, warning, receipt.remoteId, receipt.url ?? null, now],
      );
      await db.query(
        "UPDATE delivery_attempts SET finished_at=clock_timestamp(),outcome='published',error_code=$2 WHERE target_id=$1 AND finished_at IS NULL",
        [row.id, warning],
      );
      return null;
    }
    if (!row.approved) return hold("approval_revoked");
    if (late) return hold("too_late");
    const known = typeof checkpoint?.step === "string" && !!checkpoint.step;
    if (row.encrypted === null ? operation === "poll" : !known) return hold("checkpoint_unavailable");
    // A missing file on one variant must not block other accounts or a receipt lookup.
    const target = row.content.targets.find((item) => item.accountId === row.accountId);
    if (!target && operation !== "reconcile") return hold("invalid_destination");
    const variant = target && effectiveContent(row.content, target, row.network);
    const required = new Set(variant?.mediaIds ?? []);
    if (variant?.coverId) required.add(variant.coverId);
    const media = required.size
      ? (
          await db.query(
            `SELECT a.id,a.mime,a.object_key AS key,a.size_bytes::float8 AS size,a.duration_ms AS "durationMs"
           FROM post_media m JOIN media_assets a ON a.id=m.media_id WHERE m.post_id=$1 AND m.revision=$2
           AND a.status='ready' AND a.id=ANY($3::uuid[])`,
            [row.postId, row.revision, [...required]],
          )
        ).rows
      : [];
    if (operation !== "reconcile" && !receipt && media.length !== required.size)
      return hold("media_not_ready");
    const attempt = row.attempt + Number(operation === "send"),
      polls = row.polls + Number(operation !== "send");
    if (operation === "reconcile")
      await db.query(
        "UPDATE delivery_attempts SET finished_at=clock_timestamp(),outcome='interrupted' WHERE target_id=$1 AND finished_at IS NULL",
        [row.id],
      );
    await db.query(
      `UPDATE post_targets SET state='sending',lease_id=$2,lease_until=clock_timestamp()+$3*interval '1 second',attempt=$4,polls=$5,started_at=COALESCE(started_at,clock_timestamp()) WHERE id=$1`,
      [row.id, lease, seconds, attempt, polls],
    );
    await db.query("INSERT INTO delivery_attempts(id,target_id,operation) VALUES ($1,$2,$3)", [
      lease,
      row.id,
      operation,
    ]);
    const task: Delivery = {
      ...row,
      attempt,
      polls,
      operation,
      lease,
      media,
      checkpoint,
      async save(checkpoint) {
        // Keep the public receipt as soon as it exists, outside the encrypted progress.
        const receipt = liveReceipt(checkpoint);
        const prior = liveReceipt(task.checkpoint);
        ensure(!prior || receipt?.remoteId === prior.remoteId, "receipt_conflict", 409);
        const saved = await pool().query(
          `UPDATE post_targets SET checkpoint=$3,remote_id=$4,remote_url=$5,
            published_at=CASE WHEN $4::text IS NOT NULL THEN COALESCE(published_at,$6::timestamptz) END
           WHERE id=$1 AND lease_id=$2 AND state='sending' AND lease_until>clock_timestamp()`,
          [
            row.id,
            lease,
            seal(checkpoint, "delivery:" + row.id),
            receipt?.remoteId ?? null,
            receipt?.url ?? null,
            options.now ?? new Date(),
          ],
        );
        ensure(saved.rowCount, "lease_lost", 409);
        task.checkpoint = checkpoint;
      },
      async check(intent = "write") {
        const windowMs = deliveryWindowMs();
        ensure(
          windowMs !== null &&
            (row.simulated ? demoEnabled() : publishingNetworks().includes(row.network)),
          "provider_disabled",
          409,
        );
        ensure(
          await first(
            pool(),
            `SELECT 1 FROM post_targets t JOIN posts p ON p.id=t.post_id AND p.revision=t.revision AND p.status='scheduled'
 JOIN social_accounts a ON a.id=t.account_id AND a.state='active' JOIN workspaces w ON w.id=t.workspace_id AND NOT w.paused
 JOIN approvals ok ON ok.post_id=t.post_id AND ok.revision=t.revision AND ok.scheduled_at=p.scheduled_at AND ok.invalidated_at IS NULL
 JOIN access_grants g ON g.id=ok.grant_id AND g.withdrawn_at IS NULL AND (g.kind='session' OR g.revoked_at IS NULL)
 WHERE workspace_available(w.id,${cloud()}) AND t.id=$1 AND t.lease_id=$2 AND t.lease_until>clock_timestamp() AND t.state='sending' AND ${retryAuthorized}
   AND a.grant_id IS NOT DISTINCT FROM $3 AND a.remote_id=$4 AND a.network=$5 AND a.authorization_version=$7
   AND ($6::boolean OR EXISTS (SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=w.id AND c.status IN ('internal','review')))`,
            [
              row.id,
              lease,
              row.grantId,
              row.remoteId,
              row.network,
              !cloud() || row.simulated || approvedNetworks().includes(row.network),
              row.authorizationVersion,
            ],
          ),
          "lease_lost",
          409,
        );
        // A provider can finish preparing media long after the worker's first claim.
        if (intent === "write")
          ensure(!expired(options.now?.valueOf() ?? Date.now(), windowMs), "too_late", 409);
      },
    };
    return task;
  });
}
async function finish(task: Delivery, receipt: Receipt, now: Date) {
  const reconnect =
    receipt.state === "reconnect" || ("reason" in receipt && receipt.reason === "reconnect");
  if (receipt.state === "reconnect" && (task.checkpoint || task.operation !== "send"))
    receipt = { state: "uncertain", reason: "reconnect" };
  if (
    receipt.state === "retry" &&
    (receipt.waitSeconds > 86400 || !Number.isFinite(receipt.waitSeconds))
  )
    receipt = { state: "action_required", reason: "rate_limited" };
  if (receipt.state === "retry" && (task.attempt >= 5 || task.checkpoint))
    receipt = task.checkpoint
      ? { state: "uncertain", reason: "retry_requires_review" }
      : { state: "failed", reason: receipt.reason };
  if (receipt.state === "processing" && task.polls >= 240)
    receipt = { state: "uncertain", reason: "poll_timeout" };
  // A durable first-comment checkpoint is itself evidence of a published
  // post. An interrupted comment must not erase the receipt or enable retry.
  const prior = liveReceipt(task.checkpoint);
  if (prior && receipt.state === "published" && receipt.remoteId !== prior.remoteId)
    receipt = withWarning(prior, "receipt_conflict");
  if (
    prior &&
    receipt.state !== "published" &&
    (receipt.state !== "processing" || liveReceipt(receipt.checkpoint)?.remoteId !== prior.remoteId) &&
    !("reason" in receipt && receipt.reason === "receipt_conflict")
  )
    receipt = withWarning(
      prior,
      task.checkpoint!.step === "commenting" ? "comment_unconfirmed" : "comment_failed",
    );
  const result = receipt;
  const posted =
    result.state === "published"
      ? result
      : result.state === "processing"
        ? liveReceipt(result.checkpoint)
        : undefined;
  const state =
    result.state === "retry" ? "queued" : result.state === "reconnect" ? "failed" : result.state;
  const reason =
    result.state === "published" ? (result.warning ?? null) : "reason" in result ? result.reason : null;
  const due =
    "waitSeconds" in result
      ? new Date(now.valueOf() + Math.max(1, Math.min(result.waitSeconds, 86400)) * 1000)
      : null;
  const checkpoint =
    result.state === "processing"
      ? seal(result.checkpoint, "delivery:" + task.id)
      : ["action_required", "uncertain"].includes(result.state) && task.checkpoint
        ? seal(task.checkpoint, "delivery:" + task.id)
        : null;
  const commit = () =>
    transaction(async (db) => {
      const updated = await db.query(
        `UPDATE post_targets SET state=$3,error_code=$4,run_at=$5,checkpoint=$6,remote_id=$7,remote_url=$8,
        published_at=CASE WHEN $7::text IS NOT NULL THEN COALESCE(published_at,$9::timestamptz) END,lease_until=NULL,lease_id=NULL
       WHERE id=$1 AND lease_id=$2 AND state='sending'`,
        [
          task.id,
          task.lease,
          state,
          reason,
          due,
          checkpoint,
          posted?.remoteId ?? null,
          posted?.url ?? null,
          now,
        ],
      );
      if (!updated.rowCount) return;
      await db.query(
        "UPDATE delivery_attempts SET finished_at=clock_timestamp(),outcome=$2,error_code=$3 WHERE id=$1",
        [task.lease, result.state, reason],
      );
      if (reconnect)
        await db.query(
          "UPDATE social_accounts SET state='reconnect' WHERE id=$1 AND state='active' AND grant_id IS NOT DISTINCT FROM $2 AND authorization_version=$3",
          [task.accountId, task.grantId, task.authorizationVersion],
        );
      if (result.state === "published")
        await db.query(
          "UPDATE social_accounts SET next_sync_at=LEAST(next_sync_at,now()+interval '60 seconds') WHERE id=$1 AND state='active' AND sync_error IS DISTINCT FROM 'rate_limited'",
          [task.accountId],
        );
      await db.query("UPDATE posts SET updated_at=clock_timestamp() WHERE id=$1 AND revision=$2", [
        task.postId,
        task.revision,
      ]);
    });
  // Only retry a transaction PostgreSQL explicitly rolled back. The
  // external operation above is never replayed, and the same lease must
  // still own the target at the moment we record the receipt.
  for (let retries = 0; ; retries++) {
    try {
      return await commit();
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (retries >= 2 || (code !== "40P01" && code !== "40001")) throw error;
    }
  }
}
export async function deliverOne(options: Options = {}) {
  const task = await claim(options);
  if (task === undefined) return false;
  if (task === null) return true;
  const publisher = task.simulated ? simulated : options.live!;
  const renew = setInterval(
    () => {
      pool()
        .query(
          "UPDATE post_targets SET lease_until=clock_timestamp()+$3*interval '1 second' WHERE id=$1 AND lease_id=$2 AND lease_until>clock_timestamp()",
          [task.id, task.lease, options.leaseSeconds ?? 120],
        )
        .catch(() => console.error("Could not renew delivery lease"));
    },
    Math.max(100, Math.min(30000, (options.leaseSeconds ?? 120) * 250)),
  );
  renew.unref();
  try {
    let result: Receipt;
    let started = false;
    try {
      await task.check(task.operation === "send" ? "write" : "read");
      started = true;
      result =
        task.operation === "reconcile" ? await publisher.reconcile(task) : await publisher.send(task);
    } catch (error) {
      if (error instanceof AppError && error.code === "too_late")
        result = { state: "action_required", reason: "too_late" };
      else if (
        !started ||
        task.operation === "reconcile" ||
        (error instanceof AppError && ["lease_lost", "provider_disabled"].includes(error.code))
      )
        result = {
          state:
            !started && task.operation === "send" && !task.checkpoint ? "action_required" : "uncertain",
          reason: error instanceof AppError ? error.code : "no_receipt",
        };
      else {
        // Only a lost reply permits reconciliation. Recheck access after
        // waiting for the network, and never retry reconciliation itself.
        result = await task
          .check("read")
          .then(() => publisher.reconcile(task))
          .catch(() => ({ state: "uncertain" as const, reason: "no_receipt" }));
      }
    }
    const now = options.now ?? new Date();
    try {
      await finish(task, result, now);
    } catch (error) {
      // Never re-send or attach another target's receipt after the unique index rejects it.
      const conflict = error as { code?: string; constraint?: string };
      if (
        !["published", "processing"].includes(result.state) ||
        conflict?.code !== "23505" ||
        conflict.constraint !== "one_remote_receipt"
      )
        throw error;
      await finish(task, { state: "uncertain", reason: "receipt_conflict" }, now);
    }
    return true;
  } finally {
    clearInterval(renew);
  }
}
export async function drain(concurrency: number, options: Options = {}) {
  let count = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (await deliverOne(options)) count++;
    }),
  );
  return count;
}
