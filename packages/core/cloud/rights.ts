import { createHmac, hkdfSync, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import type Stripe from "stripe";
import { first, type Db } from "../../db/index";
import { checkedTransaction } from "../checked-transaction";
import { billingFailure, liveBilling, stripeClient } from "./billing";
import { ensure, lockGrant, limit, keys, seal, unseal, audit } from "../security";
import type { Actor } from "../security";
import { planLabel, type Plan, type Cadence } from "../../contracts/cloud";
import { requireOwner } from "./workspaces";
import { enqueue, mailEnabled } from "./mail";

const base = { workspaceId: z.uuid(), locale: z.enum(["en", "es"]) };
const command = z.discriminatedUnion("action", [
  z.strictObject({
    ...base,
    action: z.literal("withdraw"),
    name: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[^<>\p{Cc}]+$/u),
    contractId: z.uuid(),
    email: z.email().max(254),
  }),
  z.strictObject({ ...base, action: z.literal("request_closure") }),
  z.strictObject({
    ...base,
    action: z.literal("close"),
    code: z
      .string()
      .trim()
      .regex(/^\d{8}$/),
    name: z.string().max(70),
  }),
]);
export type Receipt = { reference: string; submittedAt: string; text: string };
// Use a purpose-specific server secret for short codes. A pending code
// survives rotation while its issuing key is still in the keyring.
const closureHashes = (grant: string, code: string) =>
  Array.from(keys().values(), (key) =>
    createHmac(
      "sha256",
      Buffer.from(hkdfSync("sha256", key, grant, "LoroPost workspace closure v1", 32)),
    )
      .update(code)
      .digest("hex"),
  );
type Workspace = {
  name: string;
  status: string;
  plan: Plan;
  cadence: Cadence;
  contract_id: string | null;
  subscription_id: string | null;
  customer_id: string | null;
  cancel_at_end: boolean;
};
async function canClose(db: Db, id: string, workspace: Workspace) {
  // The billing owner must stop renewals before losing access. When payment
  // status is uncertain, allow an export and keep the billing controls usable.
  ensure(workspace.status !== "internal", "internal_workspace", 409);
  ensure(
    !workspace.subscription_id || workspace.status === "ended" || workspace.cancel_at_end,
    "cancel_renewal_first",
    409,
  );
  if (workspace.subscription_id) {
    const changing = await first(
      db,
      "SELECT 1 FROM cloud_billing_leases WHERE resource=$1 AND expires_at>clock_timestamp()",
      ["subscription:" + workspace.subscription_id],
    );
    ensure(!changing, "subscription_changed", 409);
  }
  const pending = await first(
    db,
    `SELECT 1 FROM cloud_checkouts WHERE workspace_id=$1 AND completed_at IS NULL
 AND abandoned_at IS NULL AND (requested_at IS NOT NULL OR expires_at>now())`,
    [id],
  );
  ensure(!pending, "checkout_pending", 409);
}
export async function rights(
  actor: Actor,
  raw: unknown,
  client?: Stripe,
): Promise<{ receipt?: Receipt; closed?: boolean }> {
  requireOwner(actor);
  const input = command.parse(raw);
  const id = actor.workspaceId;
  ensure(input.workspaceId === id, "forbidden", 403);
  const es = input.locale === "es";
  await limit("rights:" + actor.userId, 12, 600);
  if (input.action === "request_closure") await limit("closure:" + actor.userId, 3, 900);
  if (input.action === "close") await limit("closure-code:" + actor.userId, 6, 900);
  return checkedTransaction(async (db, outside) => {
    await db.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [actor.userId]);
    await lockGrant(db, actor, undefined, "account");
    const w = await first<Workspace>(
      db,
      `SELECT w.name,c.status,c.plan,c.cadence,c.contract_id,c.subscription_id,c.customer_id,c.cancel_at_end
   FROM cloud_workspaces c JOIN workspaces w ON w.id=c.workspace_id
   WHERE c.workspace_id=$1 AND c.closing_at IS NULL FOR UPDATE OF c,w`,
      [id],
    );
    ensure(w, "workspace_unavailable", 403);
    if (input.action === "withdraw") {
      ensure(
        w.contract_id === input.contractId && input.email === actor.email,
        "subscription_changed",
        409,
      );
      const previous = await first(
        db,
        "SELECT id,details FROM cloud_withdrawals WHERE contract_id=$1",
        [input.contractId],
      );
      if (previous) return { receipt: unseal<Receipt>(previous.details, "withdrawal:" + previous.id) };
      const reference = randomUUID();
      const submittedAt = new Date().toISOString();
      const contract = [
        w.name,
        planLabel(w.plan, input.locale),
        w.cadence === "year" ? (es ? "anual" : "yearly") : es ? "mensual" : "monthly",
        w.contract_id,
      ].join(" · ");
      const receipt = {
        reference,
        submittedAt,
        text: es
          ? `LoroPost Cloud\nAcuse de recibo del desistimiento\n\nYo, ${input.name}, comunico que desisto del contrato de LoroPost Cloud.\nContrato · ${contract}\nConfirmación por correo · ${actor.email}\nFecha y hora (UTC) · ${submittedAt}\nReferencia · ${reference}\n\nHemos registrado tu declaración. Revisaremos con el vendedor los efectos sobre el cobro y te informaremos en este correo.`
          : `LoroPost Cloud\nWithdrawal receipt\n\nI, ${input.name}, hereby withdraw from the LoroPost Cloud contract.\nContract · ${contract}\nConfirmation email · ${actor.email}\nDate and time (UTC) · ${submittedAt}\nReference · ${reference}\n\nWe have received your declaration. We will review the payment with the seller and contact you at this address.`,
      };
      await db.query(
        "INSERT INTO cloud_withdrawals(id,workspace_id,contract_id,details,submitted_at) VALUES($1,$2,$3,$4,$5)",
        [reference, id, w.contract_id, seal(receipt, "withdrawal:" + reference), submittedAt],
      );
      const options = { priority: 3, expires: new Date(Date.now() + 7 * 86400000) };
      await enqueue(
        db,
        "withdrawal",
        {
          to: actor.email,
          subject: es ? "Desistimiento de LoroPost Cloud" : "LoroPost Cloud withdrawal",
          text: receipt.text,
        },
        { ...options, dedupe: "withdrawal:" + reference },
      );
      const reply = z.email().safeParse(process.env.CLOUD_REPLY_TO).data;
      if (reply)
        await enqueue(
          db,
          "withdrawal_received",
          {
            to: reply,
            subject: "LoroPost Cloud · Withdrawal received",
            text:
              "A contract withdrawal needs review in Operations. Reference " +
              reference +
              " · " +
              submittedAt,
          },
          { ...options, dedupe: "operator:" + reference },
        );
      await audit(db, actor, "withdraw_contract", reference);
      return { receipt };
    }
    await canClose(db, id, w);
    if (input.action === "request_closure") {
      ensure(mailEnabled(), "email_unavailable", 503);
      const code = randomInt(100000000).toString().padStart(8, "0");
      const expires = new Date(Date.now() + 600000);
      await db.query(
        `INSERT INTO cloud_closure_challenges(workspace_id,grant_id,code_hash,expires_at)
     VALUES($1,$2,$3,$4) ON CONFLICT(workspace_id) DO UPDATE SET grant_id=$2,code_hash=$3,expires_at=$4`,
        [id, actor.grantId, closureHashes(actor.grantId, code)[0], expires],
      );
      await db.query(
        "DELETE FROM cloud_mail WHERE workspace_id=$1 AND purpose='closure' AND sent_at IS NULL",
        [id],
      );
      await enqueue(
        db,
        "closure",
        {
          to: actor.email,
          subject: es ? "Confirma el cierre de tu espacio" : "Confirm workspace closure",
          text: es
            ? `Usa ${code} en los próximos diez minutos para eliminar «${w.name}» y sus datos. Es una acción irreversible. Si no has solicitado este código, no lo compartas y contacta con soporte.`
            : `Use ${code} within ten minutes to delete “${w.name}” and its data. This is irreversible. If you did not request this, do not share the code and contact support.`,
        },
        { workspaceId: id, priority: 2, expires },
      );
      return {};
    }
    ensure(input.name === w.name, "wrong_workspace", 422);
    const challenge = await db.query(
      "DELETE FROM cloud_closure_challenges WHERE workspace_id=$1 AND grant_id=$2 AND code_hash=ANY($3::text[]) AND expires_at>clock_timestamp()",
      [id, actor.grantId, closureHashes(actor.grantId, input.code)],
    );
    ensure(challenge.rowCount, "invalid_closure_code", 422);
    // A portal can have resumed billing ahead of its webhook. Confirm the
    // same contract after verifying the code and before losing owner access.
    // The first pass is rolled back, including consumption of the challenge.
    if (w.subscription_id && w.status !== "ended") {
      const subscription = w.subscription_id;
      const verified = outside(
        JSON.stringify([id, w.customer_id, w.contract_id, subscription]),
        async () => {
          const stripe = client ?? stripeClient();
          const sub = await stripe.subscriptions.retrieve(subscription).catch((error: unknown) => {
            throw billingFailure(error);
          });
          ensure(
            sub.id === subscription &&
              w.customer_id &&
              (typeof sub.customer === "string" ? sub.customer : sub.customer?.id) === w.customer_id &&
              sub.livemode === liveBilling() &&
              sub.managed_payments?.enabled &&
              sub.metadata?.loropost_workspace === id,
            "subscription_changed",
            409,
          );
          ensure(
            ["canceled", "incomplete_expired"].includes(sub.status) ||
              sub.cancel_at_period_end ||
              !!sub.cancel_at,
            "cancel_renewal_first",
            409,
          );
          return Date.now();
        },
      );
      ensure(Date.now() - verified < 10000, "subscription_changed", 409);
    }
    await db.query("UPDATE cloud_workspaces SET closing_at=now() WHERE workspace_id=$1", [id]);
    await db.query("UPDATE workspaces SET paused=true WHERE id=$1", [id]);
    await db.query("DELETE FROM auth_flows WHERE workspace_id=$1", [id]);
    await db.query("DELETE FROM cloud_mail WHERE workspace_id=$1 AND sent_at IS NULL", [id]);
    await db.query("DELETE FROM cloud_invitations WHERE workspace_id=$1", [id]);
    await db.query(
      "UPDATE access_grants SET revoked_at=coalesce(revoked_at,now()),withdrawn_at=now() WHERE workspace_id=$1",
      [id],
    );
    await audit(db, actor, "close_workspace", id);
    return { closed: true };
  });
}
