import { TOTP, Secret } from "otpauth";
import { z } from "zod";
import { first, transaction, type Db } from "../../db/index";
import { ensure, lockGrant, limit, unseal, type Actor } from "../security";
import { operator, requireOwner } from "./workspaces";
import { registrationOpen } from "./public";
import { approvedNetworks } from "./networks";
import { capacityOverview } from "./provider-capacity";
import { billingReady, liveBilling } from "./catalog";
import type { Receipt } from "./rights";
const code = z.string().regex(/^\d{6}$/);
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("suspend"), code, workspaceId: z.uuid() }),
  z.strictObject({ action: z.literal("restore"), code, workspaceId: z.uuid() }),
  z.strictObject({ action: z.literal("view_withdrawal"), code, id: z.uuid() }),
  z.strictObject({ action: z.literal("resolve_withdrawal"), code, id: z.uuid() }),
]);
const secret = () =>
  z
    .string()
    .regex(/^[A-Z2-7]{32}$/)
    .safeParse(process.env.CLOUD_OPERATOR_TOTP).data;
// This key is only used to authorize support actions. It never authenticates
// users, grants a session or gives an operator access to customers' content.
async function confirm(db: Db, id: string, code: string) {
  const key = secret();
  ensure(key, "operator_factor_required", 403);
  const totp = new TOTP({ issuer: "LoroPost", label: "Operations", secret: Secret.fromBase32(key) });
  const timestamp = Date.now();
  const delta = totp.validate({ token: code, window: 1, timestamp });
  ensure(delta === 0 || delta === -1, "invalid_factor", 403);
  const counter = totp.counter({ timestamp }) + delta;
  const changed = await db.query(
    `INSERT INTO cloud_operator_factors(user_id,last_counter) VALUES($1,$2)
 ON CONFLICT(user_id) DO UPDATE SET last_counter=excluded.last_counter
 WHERE cloud_operator_factors.last_counter<excluded.last_counter`,
    [id, counter],
  );
  ensure(changed.rowCount, "invalid_factor", 403);
}
async function status(db: Db) {
  const summary = await first<Record<string, number>>(
    db,
    `SELECT
 count(*) FILTER(WHERE status='active' AND paid_until>now() AND suspended_at IS NULL AND closing_at IS NULL)::int AS active,
 count(*) FILTER(WHERE status='trialing' AND paid_until>now() AND suspended_at IS NULL AND closing_at IS NULL)::int AS trials,
 count(*) FILTER(WHERE status='past_due' AND closing_at IS NULL)::int AS overdue,
 count(*) FILTER(WHERE closing_at IS NOT NULL)::int AS closing,
 count(*) FILTER(WHERE closing_at<now()-interval '24 hours')::int AS "delayedClosures",
 count(*) FILTER(WHERE suspended_at IS NOT NULL)::int AS suspended,
 (SELECT count(*)::int FROM worker_heartbeats WHERE last_seen_at>now()-interval '60 seconds') AS workers,
 (SELECT count(*)::int FROM cloud_mail WHERE sent_at IS NULL AND failed_at IS NULL AND expires_at>now()) AS waiting,
 (SELECT count(*)::int FROM cloud_mail WHERE failed_at>now()-interval '24 hours') AS "failedMail",
 (SELECT count(*)::int FROM cloud_mail WHERE sent_at>date_trunc('day',now())) AS sent,
 (SELECT count(*)::int FROM post_targets t WHERE t.state='queued' AND run_at<now()-interval '1 minute') AS delayed,
 (SELECT count(*)::int FROM cloud_checkouts WHERE completed_at IS NULL AND abandoned_at IS NULL
  AND requested_at IS NOT NULL AND expires_at<now()) AS "unresolvedCheckouts",
 (SELECT count(*)::int FROM pending_revocations) AS revocations
 FROM cloud_workspaces`,
  );
  const notices = await db.query<{ id: string; submittedAt: Date }>(
    `SELECT id,submitted_at AS "submittedAt" FROM cloud_withdrawals WHERE resolved_at IS NULL ORDER BY submitted_at LIMIT 50`,
  );
  return {
    summary: summary!,
    capacity: await capacityOverview(db),
    withdrawals: notices.rows,
    open: registrationOpen(),
    billing: billingReady() ? (liveBilling() ? "live" : "test") : "off",
    networks: approvedNetworks(),
    factor: !!secret(),
  };
}
export type OpsStatus = Awaited<ReturnType<typeof status>>;
export async function operations(
  actor: Actor,
  raw: unknown,
): Promise<{ status?: OpsStatus; receipt?: Receipt }> {
  requireOwner(actor);
  ensure(operator(actor.email), "forbidden", 403);
  const task = input.parse(raw);
  await limit("operations:" + actor.userId, 30);
  if (task.action !== "status") await limit("operator-confirm:" + actor.userId, 6, 300);
  return transaction(async (db) => {
    await lockGrant(db, actor);
    ensure(
      await first(
        db,
        `SELECT 1 FROM cloud_workspaces c JOIN memberships m USING(workspace_id) JOIN users u ON u.id=m.user_id
   WHERE c.workspace_id=$1 AND c.status='internal' AND m.role='owner' AND u.id=$2 AND u.email=$3`,
        [actor.workspaceId, actor.userId, actor.email],
      ),
      "forbidden",
      403,
    );
    const record = async (id?: string) => {
      await db.query("INSERT INTO cloud_operator_log(actor_id,action,workspace_id) VALUES($1,$2,$3)", [
        actor.userId,
        task.action,
        id ?? null,
      ]);
    };
    if (task.action === "status") {
      await record();
      return { status: await status(db) };
    }
    await confirm(db, actor.userId, task.code);
    if (task.action === "view_withdrawal" || task.action === "resolve_withdrawal") {
      const item = await first(
        db,
        "SELECT id,details,workspace_id FROM cloud_withdrawals WHERE id=$1 AND resolved_at IS NULL FOR UPDATE",
        [task.id],
      );
      ensure(item, "not_found", 404);
      await record(item.workspace_id);
      if (task.action === "view_withdrawal")
        return { receipt: unseal<Receipt>(item.details, "withdrawal:" + task.id) };
      await db.query("UPDATE cloud_withdrawals SET resolved_at=now() WHERE id=$1", [task.id]);
    } else {
      const suspend = task.action === "suspend";
      const changed = await db.query(
        `UPDATE cloud_workspaces SET suspended_at=CASE WHEN $2 THEN now() END
    WHERE workspace_id=$1 AND closing_at IS NULL AND status<>'internal' AND (suspended_at IS NULL)=$2`,
        [task.workspaceId, suspend],
      );
      ensure(changed.rowCount, "workspace_unavailable", 409);
      if (suspend) {
        await db.query(
          "UPDATE access_grants SET revoked_at=now() WHERE workspace_id=$1 AND revoked_at IS NULL AND kind<>'session'",
          [task.workspaceId],
        );
        await db.query("DELETE FROM auth_flows WHERE workspace_id=$1", [task.workspaceId]);
        await db.query(
          "UPDATE rss_feeds SET lease_until=NULL WHERE workspace_id=$1 AND lease_until IS NOT NULL",
          [task.workspaceId],
        );
        await db.query(
          `UPDATE social_accounts SET sync_lease_id=NULL,sync_lease_until=NULL,next_sync_at=coalesce(next_sync_at,now())
          WHERE workspace_id=$1 AND sync_lease_id IS NOT NULL`,
          [task.workspaceId],
        );
        await db.query(
          "UPDATE post_targets SET state='action_required',run_at=NULL,error_code='approval_revoked' WHERE workspace_id=$1 AND state='queued'",
          [task.workspaceId],
        );
      }
      await record(task.workspaceId);
    }
    return { status: await status(db) };
  });
}
