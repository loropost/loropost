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
  await response.body?.cancel();
  return response.ok;
};
export async function deliverMail(send: Transport = resend) {
  if (!mailEnabled() || (send === resend && !process.env.RESEND_API_KEY)) return false;
  const row = await transaction(async (db) => {
    // Limit this installation independently of Resend's own account ceiling.
    // Leave room for sign-in and billing mail even on a busy day.
    const item = await first<{ id: string; message: string; priority: number }>(
      db,
      `SELECT id,message,priority FROM cloud_mail
   WHERE sent_at IS NULL AND expires_at>now() AND send_after<=now() AND attempts<5
    AND (lease_until IS NULL OR lease_until<now())
   ORDER BY priority DESC,send_after,id FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    if (!item) return;
    await db.query("SELECT pg_advisory_xact_lock(534820055)");
    const budget = await first(
      db,
      `SELECT count(*) FILTER(WHERE coalesce(sent_at,lease_until)>=date_trunc('day',now()))::int AS today,
    count(*)::int AS monthly FROM cloud_mail WHERE coalesce(sent_at,lease_until)>=date_trunc('month',now())`,
    );
    const daily = Number(process.env.CLOUD_MAIL_DAILY ?? 90),
      monthly = Number(process.env.CLOUD_MAIL_MONTHLY ?? 2700);
    const fraction = item.priority >= 1 ? 1 : 0.65;
    if (!budget || !(budget.today < daily * fraction && budget.monthly < monthly * fraction)) return;
    await db.query(
      "UPDATE cloud_mail SET attempts=attempts+1,lease_until=clock_timestamp()+interval '60 seconds' WHERE id=$1",
      [item.id],
    );
    return item;
  });
  if (!row) return false;
  const message = unseal<Message>(row.message, "mail:" + row.id);
  const sent = await send(message, row.id).catch(() => false);
  if (sent)
    await pool().query("UPDATE cloud_mail SET sent_at=now(),message='',lease_until=NULL WHERE id=$1", [
      row.id,
    ]);
  else
    await pool().query(
      "UPDATE cloud_mail SET lease_until=NULL,send_after=now()+attempts*interval '30 seconds' WHERE id=$1",
      [row.id],
    );
  return sent;
}
export async function housekeepCloud() {
  if (!cloud()) return false;
  await pool().query("DELETE FROM creator_reviews WHERE expires_at<now()");
  await pool().query(
    "DELETE FROM cloud_provider_slots WHERE spent AND slot_at<now()-interval '48 hours'",
  );
  await pool().query("DELETE FROM cloud_closure_challenges WHERE expires_at<now()");
  await pool().query("DELETE FROM cloud_challenges WHERE expires_at<now()");
  await pool().query("DELETE FROM cloud_invitations WHERE expires_at<now()");
  await pool().query(
    "DELETE FROM cloud_mail WHERE (sent_at IS NULL AND expires_at<now()) OR sent_at<now()-interval '35 days'",
  );
  await pool().query("DELETE FROM cloud_events WHERE processed_at<now()-interval '90 days'");
  await pool().query(
    "DELETE FROM cloud_usage WHERE month<date_trunc('month',now())-interval '13 months'",
  );
  return false;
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
