import { randomUUID } from "node:crypto";
import { z } from "zod";
import { first, pool, transaction, type Db } from "../../db/index";
import { cloud } from "../deployment";
import { seal, unseal, required, origin } from "../security";

type Message = { to: string; subject: string; text: string };
type Options = { workspaceId?: string; dedupe?: string; expires?: Date; priority?: number };
export const mailEnabled = () => cloud() && process.env.CLOUD_EMAIL === "true";
export async function enqueue(db: Db, purpose: string, message: Message, options: Options = {}) {
  const id = randomUUID();
  const expires = options.expires ?? new Date(Date.now() + 23 * 3600000);
  await db.query(
    `INSERT INTO cloud_mail(id,purpose,message,priority,dedupe,expires_at,workspace_id)
  VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(dedupe) DO NOTHING`,
    [
      id,
      purpose,
      seal(message, "mail:" + id),
      options.priority ?? 0,
      options.dedupe,
      expires,
      options.workspaceId,
    ],
  );
}
export function sender() {
  const from = z.email().parse(required("CLOUD_FROM"));
  const reply = z.email().parse(required("CLOUD_REPLY_TO"));
  return { from: "LoroPost <" + from + ">", reply_to: reply };
}
type Transport = (message: Message, id: string) => Promise<boolean>;
const resend: Transport = async (message, id) => {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      Authorization: "Bearer " + required("RESEND_API_KEY"),
      "Content-Type": "application/json",
      "Idempotency-Key": "loropost/" + id,
    },
    body: JSON.stringify({ ...sender(), ...message }),
  });
  await response.body?.cancel().catch(() => {});
  return response.ok;
};
export async function deliverMail(send: Transport = resend) {
  if (!mailEnabled() || (send === resend && !process.env.RESEND_API_KEY)) return false;
  const row = await transaction(async (db) => {
    // Limit this installation independently of Resend's own account ceiling.
    // Leave room for sign-in and billing mail even on a busy day.
    const item = await first<{ id: string; message: string; priority: number; attempt: number }>(
      db,
      `SELECT id,message,priority,attempts+1 AS attempt FROM cloud_mail
   WHERE sent_at IS NULL AND failed_at IS NULL AND expires_at>now() AND send_after<=now() AND attempts<5
    AND (first_attempt_at IS NULL OR first_attempt_at>now()-interval '23 hours')
    AND (lease_until IS NULL OR lease_until<now())
   ORDER BY priority DESC,send_after,id FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    if (!item) return;
    await db.query("SELECT pg_advisory_xact_lock(534820055)");
    const budget = await first(
      db,
      `SELECT count(*) FILTER(WHERE sent_at>=date_trunc('day',now()) OR sent_at IS NULL)::int AS today,
    count(*)::int AS monthly FROM cloud_mail WHERE sent_at>=date_trunc('month',now())
    OR (sent_at IS NULL AND lease_until>now())`,
    );
    const daily = Number(process.env.CLOUD_MAIL_DAILY ?? 90),
      monthly = Number(process.env.CLOUD_MAIL_MONTHLY ?? 2700);
    const fraction = item.priority >= 1 ? 1 : 0.65;
    if (!budget || !(budget.today < daily * fraction && budget.monthly < monthly * fraction)) return;
    await db.query(
      "UPDATE cloud_mail SET attempts=attempts+1,first_attempt_at=COALESCE(first_attempt_at,clock_timestamp()),lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",
      [item.id],
    );
    return item;
  });
  if (!row) return false;
  let sent = false;
  try {
    sent = await send(unseal<Message>(row.message, "mail:" + row.id), row.id);
  } catch {
    // Network and configuration errors use the same bounded retry budget.
  }
  await pool().query(
    `UPDATE cloud_mail SET lease_until=NULL,
     sent_at=CASE WHEN $3 THEN now() END, failed_at=CASE WHEN NOT $3 AND attempts>=5 THEN now() END,
     message=CASE WHEN $3 OR attempts>=5 THEN '' ELSE message END,
     send_after=CASE WHEN $3 THEN send_after ELSE now()+attempts*interval '30 seconds' END
    WHERE id=$1 AND attempts=$2 AND sent_at IS NULL AND failed_at IS NULL`,
    [row.id, row.attempt, sent],
  );
  return sent;
}
export async function housekeepCloud() {
  if (!cloud()) return false;
  // The restricted worker can see only the expiration time in these tables.
  await pool().query(`DELETE FROM cloud_closure_challenges WHERE expires_at<now();
    DELETE FROM cloud_challenges WHERE expires_at<now();
    DELETE FROM cloud_invitations WHERE expires_at<now();
    DELETE FROM cloud_billing_leases WHERE expires_at<now()`);

  // A monthly boundary or a long outage can expire millions of records at
  // once. Keep each transaction bounded and let the next tick catch up.
  const batch = 5000;
  const backlog = await first<{ more: boolean }>(
    pool(),
    `WITH reviews AS (
    DELETE FROM creator_reviews WHERE ctid=ANY(ARRAY(
      SELECT ctid FROM creator_reviews WHERE expires_at<now() LIMIT $1)) RETURNING 1
  ), slots AS (
    DELETE FROM cloud_provider_slots WHERE ctid=ANY(ARRAY(
      SELECT ctid FROM cloud_provider_slots WHERE spent AND slot_at<now()-interval '48 hours' LIMIT $1)) RETURNING 1
  ), events AS (
    DELETE FROM cloud_events WHERE ctid=ANY(ARRAY(
      SELECT ctid FROM cloud_events WHERE processed_at<now()-interval '90 days' LIMIT $1)) RETURNING 1
  ), usage AS (
    DELETE FROM cloud_usage WHERE ctid=ANY(ARRAY(
      SELECT ctid FROM cloud_usage WHERE month<date_trunc('month',now())-interval '13 months' LIMIT $1)) RETURNING 1
  ) SELECT greatest((SELECT count(*) FROM reviews),(SELECT count(*) FROM slots),
       (SELECT count(*) FROM events),(SELECT count(*) FROM usage))=$1 AS more`,
    [batch],
  );
  const expired = await pool().query(
    `UPDATE cloud_mail SET failed_at=now(),message='',lease_until=NULL
     WHERE ctid=ANY(ARRAY(SELECT ctid FROM cloud_mail
     WHERE sent_at IS NULL AND failed_at IS NULL AND (lease_until IS NULL OR lease_until<now())
     AND (expires_at<=now() OR attempts>=5 OR first_attempt_at<=now()-interval '23 hours')
     LIMIT $1 FOR UPDATE SKIP LOCKED))`,
    [batch],
  );
  const removed = await pool().query(
    `DELETE FROM cloud_mail WHERE ctid=ANY(ARRAY(SELECT ctid FROM cloud_mail
      WHERE sent_at<now()-interval '35 days' OR failed_at<now()-interval '35 days' LIMIT $1))`,
    [batch],
  );
  return !!backlog?.more || expired.rowCount === batch || removed.rowCount === batch;
}
export async function remindTrial() {
  if (!mailEnabled()) return false;
  return transaction(async (db) => {
    const row = await first(
      db,
      `SELECT c.workspace_id,c.locale,c.subscription_id,c.paid_until,u.email,c.plan,c.cadence
  FROM cloud_workspaces c JOIN memberships m ON m.workspace_id=c.workspace_id AND m.role='owner'
  JOIN users u ON u.id=m.user_id
  WHERE c.status='trialing' AND NOT c.cancel_at_end AND c.paid_until>now() AND c.paid_until<=now()+interval '24 hours'
  AND c.closing_at IS NULL AND c.subscription_id IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM cloud_mail WHERE dedupe='trial:'||c.subscription_id)
  ORDER BY c.paid_until FOR UPDATE OF c SKIP LOCKED LIMIT 1`,
    );
    if (!row) return false;
    const { amount, plans, planLabel } = await import("../../contracts/cloud");
    const plan = row.plan as keyof typeof plans;
    const es = row.locale === "es";
    const price = amount(plans[plan][row.cadence as "month" | "year"], row.locale);
    const at =
      new Intl.DateTimeFormat(es ? "es-ES" : "en-GB", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "UTC",
      }).format(row.paid_until) + " UTC";
    const name = planLabel(plan, row.locale);
    const cadence = row.cadence === "month" ? (es ? "mes" : "month") : es ? "año" : "year";
    const link = origin() + "/?cloud=billing";
    await enqueue(
      db,
      "trial",
      {
        to: row.email,
        subject: es ? "Tu prueba de LoroPost termina pronto" : "Your LoroPost trial ends soon",
        text: es
          ? `Tu prueba de ${name} termina el ${at}. A partir de entonces se cobrarán ${price} por ${cadence}. Puedes cancelar antes del primer cobro en ${link}`
          : `Your ${name} trial ends on ${at}. You will then be billed ${price} per ${cadence}. Cancel before the first payment at ${link}`,
      },
      {
        priority: 1,
        expires: row.paid_until,
        dedupe: "trial:" + row.subscription_id,
        workspaceId: row.workspace_id,
      },
    );
    return true;
  });
}
