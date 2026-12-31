import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { z } from "zod";
import { first, transaction, type Db } from "../../db/index";
import { planNames } from "../../contracts/cloud";
import {
  ensure,
  required,
  origin,
  lockGrant,
  limit,
  audit,
  digest,
  AppError,
  type Actor,
} from "../security";
import { catalog, billingReady, liveBilling } from "./catalog";
import { registrationOpen } from "./public";
import { canonicalAddress } from "./email";
import { requireOwner } from "./workspaces";

export { priceKey, catalog, billingReady, liveBilling } from "./catalog";
export function stripeClient() {
  ensure(billingReady(), "billing_unavailable", 503);
  return new Stripe(required("STRIPE_SECRET_KEY"), {
    timeout: 8000,
    maxNetworkRetries: 1,
    telemetry: false,
  });
}
export type Offer = "trial" | "standard" | "recovery";
export const offerIdentity = (email: string) => digest("email:" + canonicalAddress(email));
export async function offers(db: Db, actor: Actor) {
  const used = await first(
    db,
    `SELECT 1 FROM cloud_offers WHERE subject_hash=$1 UNION ALL SELECT 1 FROM cloud_checkouts WHERE owner_id=$2 AND completed_at IS NOT NULL LIMIT 1`,
    [offerIdentity(actor.email), actor.userId],
  );
  const abandoned = used
    ? undefined
    : await first(
        db,
        `SELECT min(abandoned_at)>now()-interval '48 hours' AS recent FROM cloud_checkouts WHERE owner_id=$1 AND workspace_id=$2 AND offer='trial'`,
        [actor.userId, actor.workspaceId],
      );
  return { eligible: !used, recovery: !!(abandoned?.recent && process.env.STRIPE_RECOVERY_COUPON) };
}
const plan = z.enum(planNames),
  cadence = z.enum(["month", "year"]);
const action = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("checkout"),
    plan,
    cadence,
    offer: z.enum(["trial", "standard", "recovery"]),
    locale: z.enum(["en", "es"]),
  }),
  z.strictObject({ action: z.literal("dismiss"), plan, cadence }),
  z.strictObject({ action: z.literal("portal") }),
  z.strictObject({ action: z.literal("cancel") }),
  z.strictObject({ action: z.literal("resume") }),
]);
type Choice = Extract<z.infer<typeof action>, { action: "checkout" }>;
type Attempt = {
  id: string;
  price: string;
  offer: Offer;
  session_id: string | null;
  expires_at: Date;
  requested_at: Date | null;
  locale: "en" | "es";
};
export function checkoutOptions(
  input: Choice,
  attempt: Attempt,
  actor: Actor,
  customer?: string | null,
): Stripe.Checkout.SessionCreateParams {
  const metadata = { loropost_workspace: actor.workspaceId, loropost_checkout: attempt.id };
  // Managed Payments controls local currency, payment methods, invoices and tax.
  return {
    mode: "subscription",
    managed_payments: { enabled: true },
    payment_method_collection: "always",
    line_items: [{ price: attempt.price, quantity: 1 }],
    metadata,
    locale: attempt.locale,
    client_reference_id: attempt.id,
    ...(customer ? { customer } : { customer_email: actor.email }),
    subscription_data: {
      metadata,
      ...(input.offer === "trial"
        ? {
            trial_period_days: 3,
            trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
          }
        : {}),
    },
    ...(input.offer === "recovery"
      ? { discounts: [{ coupon: required("STRIPE_RECOVERY_COUPON") }] }
      : {}),
    success_url: origin() + "/?cloud=confirm",
    cancel_url: origin() + "/?cloud=cancelled",
    expires_at: Math.floor(attempt.expires_at.getTime() / 1000),
  };
}
async function checkPrice(stripe: Stripe, item: ReturnType<typeof catalog>[number]) {
  const price = await stripe.prices.retrieve(item.price, { expand: ["product"] });
  const product = price.product;
  ensure(
    price.livemode === liveBilling() &&
      price.active &&
      price.currency === "eur" &&
      price.unit_amount === item.amount &&
      price.tax_behavior === "inclusive" &&
      !price.transform_quantity &&
      price.billing_scheme === "per_unit" &&
      price.recurring?.interval === item.cadence &&
      price.recurring.interval_count === 1 &&
      price.recurring.usage_type === "licensed" &&
      typeof product === "object" &&
      !product.deleted &&
      product.active &&
      typeof product.tax_code === "string" &&
      ["txcd_10103000", "txcd_10103001"].includes(product.tax_code),
    "billing_misconfigured",
    503,
  );
}
async function checkCoupon(stripe: Stripe) {
  const coupon = await stripe.coupons.retrieve(required("STRIPE_RECOVERY_COUPON"));
  ensure(
    coupon.livemode === liveBilling() &&
      coupon.valid &&
      coupon.duration === "once" &&
      coupon.percent_off === 80,
    "billing_misconfigured",
    503,
  );
}
export async function verifyCatalog(stripe: Stripe) {
  for (const item of catalog()) await checkPrice(stripe, item);
  if (process.env.STRIPE_RECOVERY_COUPON) await checkCoupon(stripe);
}
function trustedPaymentUrl(value: string | null, hostname: string) {
  const url = value && URL.parse(value);
  ensure(
    value && url && url.origin === "https://" + hostname && !url.username && !url.password,
    "billing_unavailable",
    502,
  );
  return value;
}
type OwnerSpace = {
  suspended_at: Date | null;
  status: string;
  customer_id: string | null;
  subscription_id: string | null;
  cancel_at_end: boolean;
};
async function billingLock(db: Db, actor: Actor) {
  await db.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [actor.userId]);
  await lockGrant(db, actor, undefined, "account");
  const row = await first<OwnerSpace>(
    db,
    `SELECT status,customer_id,subscription_id,cancel_at_end,suspended_at FROM cloud_workspaces
 WHERE workspace_id=$1 AND closing_at IS NULL FOR UPDATE`,
    [actor.workspaceId],
  );
  ensure(row && !["internal", "review"].includes(row.status), "billing_unavailable", 403);
  return row;
}
export async function billing(
  actor: Actor,
  raw: unknown,
  client?: Stripe,
): Promise<{ url?: string; recovery?: boolean }> {
  requireOwner(actor);
  const input = action.parse(raw);
  await limit("billing:" + actor.userId, 15, 300);
  const stripe = client ?? stripeClient();
  const id = actor.workspaceId;
  if (input.action === "portal" || input.action === "cancel" || input.action === "resume") {
    const row = await transaction((db) => billingLock(db, actor));
    ensure(row.customer_id && row.subscription_id, "no_subscription", 409);
    if (input.action === "portal") {
      const configuration = process.env.STRIPE_PORTAL_CONFIGURATION;
      if (!configuration) return { url: "https://app.link.com/" };
      const returnUrl = origin() + "/?cloud=billing";
      const portal = await stripe.billingPortal.sessions.create({
        configuration,
        customer: row.customer_id,
        return_url: returnUrl,
      });
      // The portal URL is a short-lived credential. Both modes use the same host.
      ensure(
        portal.livemode === liveBilling() &&
          portal.customer === row.customer_id &&
          (typeof portal.configuration === "string"
            ? portal.configuration
            : portal.configuration?.id) === configuration &&
          portal.return_url === returnUrl,
        "billing_unavailable",
        502,
      );
      return { url: trustedPaymentUrl(portal.url, "billing.stripe.com") };
    }
    const cancel = input.action === "cancel";
    ensure(!row.suspended_at || cancel, "billing_unavailable", 403);
    ensure(
      ["active", "trialing", "past_due"].includes(row.status) && row.cancel_at_end !== cancel,
      "subscription_changed",
      409,
    );
    const updated = await stripe.subscriptions.update(row.subscription_id, {
      cancel_at_period_end: cancel,
    });
    ensure(updated.cancel_at_period_end === cancel, "billing_unavailable", 502);
    await transaction(async (db) => {
      const current = await billingLock(db, actor);
      ensure(current.subscription_id === updated.id, "subscription_changed", 409);
      await db.query("UPDATE cloud_workspaces SET cancel_at_end=$2 WHERE workspace_id=$1", [
        id,
        cancel,
      ]);
      if (cancel)
        await db.query("DELETE FROM cloud_mail WHERE dedupe=$1 AND sent_at IS NULL", [
          "trial:" + updated.id,
        ]);
      await audit(db, actor, "billing_" + input.action, id);
    });
    return {};
  }
  // Never turn a closed preview into a live checkout, even with a valid owner session.
  ensure(!liveBilling() || registrationOpen(), "registration_closed", 403);
  const item = catalog().find((p) => p.plan === input.plan && p.cadence === input.cadence);
  ensure(item?.price, "billing_unavailable", 503);
  const prepared = await transaction(async (db) => {
    const row = await billingLock(db, actor);
    ensure(!row.suspended_at && ["pending", "ended"].includes(row.status), "already_subscribed", 409);
    const allowed = await offers(db, actor);
    let outstanding = await first<Attempt & { workspace_id: string }>(
      db,
      `SELECT id,price,offer,workspace_id,session_id,expires_at,requested_at,locale FROM cloud_checkouts
   WHERE owner_id=$1 AND abandoned_at IS NULL AND completed_at IS NULL FOR UPDATE`,
      [actor.userId],
    );
    if (outstanding && outstanding.expires_at.getTime() <= Date.now()) {
      // A customer may have completed Checkout while the signed webhook is
      // delayed. Never create a second subscription on a local timeout.
      if (outstanding.requested_at) {
        ensure(outstanding.session_id, "checkout_pending", 409);
        const state = await stripe.checkout.sessions.retrieve(outstanding.session_id);
        ensure(
          state.status === "expired" &&
            state.id === outstanding.session_id &&
            state.livemode === liveBilling(),
          "checkout_pending",
          409,
        );
      }
      await db.query("UPDATE cloud_checkouts SET abandoned_at=expires_at WHERE id=$1", [
        outstanding.id,
      ]);
      outstanding = undefined;
    }
    ensure(!outstanding || outstanding.workspace_id === id, "checkout_pending", 409);
    if (input.action === "dismiss") {
      if (outstanding) {
        ensure(outstanding.session_id, "checkout_pending", 409);
        const expired = await stripe.checkout.sessions.expire(outstanding.session_id);
        ensure(expired.status === "expired", "checkout_pending", 409);
        await db.query("UPDATE cloud_checkouts SET abandoned_at=now() WHERE id=$1", [outstanding.id]);
      } else if (
        allowed.eligible &&
        !(await first(
          db,
          "SELECT 1 FROM cloud_checkouts WHERE workspace_id=$1 AND abandoned_at IS NOT NULL",
          [id],
        ))
      ) {
        await db.query(
          "INSERT INTO cloud_checkouts(id,workspace_id,owner_id,price,offer,expires_at,abandoned_at) VALUES($1,$2,$3,$4,'trial',now(),now())",
          [randomUUID(), id, actor.userId, item.price],
        );
      }
      return { recovery: (await offers(db, actor)).recovery };
    }
    ensure(
      input.offer === "standard" ||
        (input.offer === "trial" && allowed.eligible) ||
        (input.offer === "recovery" && allowed.recovery && input.cadence === "month"),
      "offer_unavailable",
      409,
    );
    if (outstanding) {
      ensure(
        outstanding.price === item.price && outstanding.offer === input.offer,
        "checkout_pending",
        409,
      );
      return { attempt: outstanding, customer: row.customer_id };
    }
    const attempt = await first<Attempt>(
      db,
      `INSERT INTO cloud_checkouts(id,workspace_id,owner_id,price,offer,expires_at,locale)
   VALUES($1,$2,$3,$4,$5,now()+interval '60 minutes',$6) RETURNING id,price,offer,session_id,expires_at,requested_at,locale`,
      [randomUUID(), id, actor.userId, item.price, input.offer, input.locale],
    );
    await db.query("UPDATE cloud_workspaces SET locale=$2 WHERE workspace_id=$1", [id, input.locale]);
    await audit(db, actor, "checkout_" + input.offer, id);
    return { attempt: attempt!, customer: row.customer_id };
  });
  if (!prepared.attempt) return { recovery: prepared.recovery };
  ensure(input.action === "checkout", "invalid_input", 400);
  const { attempt, customer } = prepared;
  if (attempt.session_id) {
    const existing = await stripe.checkout.sessions.retrieve(attempt.session_id);
    ensure(
      existing.status === "open" &&
        existing.id === attempt.session_id &&
        existing.livemode === liveBilling() &&
        existing.managed_payments?.enabled &&
        existing.client_reference_id === attempt.id,
      "checkout_pending",
      409,
    );
    return { url: trustedPaymentUrl(existing.url, "checkout.stripe.com") };
  }
  try {
    await checkPrice(stripe, item);
    if (input.offer === "recovery") await checkCoupon(stripe);
  } catch (error) {
    await poolDeleteAttempt(attempt.id);
    throw error;
  }
  // Repeat the same idempotent request after a lost response. Never replace
  // that intent with a second subscription on a transport timeout.
  await transaction(async (db) => {
    const row = await billingLock(db, actor);
    ensure(
      !row.suspended_at && row.customer_id === customer && ["pending", "ended"].includes(row.status),
      "already_subscribed",
      409,
    );
    const started = await db.query(
      "UPDATE cloud_checkouts SET requested_at=coalesce(requested_at,now()) WHERE id=$1 AND completed_at IS NULL AND abandoned_at IS NULL AND expires_at>now()",
      [attempt.id],
    );
    ensure(started.rowCount, "checkout_pending", 409);
  });
  let created: Stripe.Checkout.Session;
  try {
    created = await stripe.checkout.sessions.create(checkoutOptions(input, attempt, actor, customer), {
      idempotencyKey: "checkout-" + attempt.id,
    });
  } catch (error) {
    // A definite validation rejection on the first attempt has created no
    // Checkout. An ambiguous timeout needs the original idempotency key.
    if (
      !attempt.requested_at &&
      error instanceof Stripe.errors.StripeInvalidRequestError &&
      error.statusCode === 400
    ) {
      await transaction(async (db) => {
        await db.query(
          "DELETE FROM cloud_checkouts WHERE id=$1 AND session_id IS NULL AND completed_at IS NULL",
          [attempt.id],
        );
      });
    }
    throw error;
  }
  ensure(
    created.managed_payments?.enabled &&
      created.livemode === liveBilling() &&
      created.client_reference_id === attempt.id &&
      created.metadata?.loropost_workspace === id,
    "billing_misconfigured",
    503,
  );
  await transaction(async (db) => {
    const stored = await db.query(
      "UPDATE cloud_checkouts SET session_id=$2 WHERE id=$1 AND (session_id IS NULL OR session_id=$2) AND abandoned_at IS NULL",
      [attempt.id, created.id],
    );
    ensure(stored.rowCount, "checkout_pending", 409);
  });
  return { url: trustedPaymentUrl(created.url, "checkout.stripe.com") };
}
async function poolDeleteAttempt(id: string) {
  await transaction(async (db) => {
    await db.query(
      "DELETE FROM cloud_checkouts WHERE id=$1 AND requested_at IS NULL AND session_id IS NULL AND completed_at IS NULL",
      [id],
    );
  });
}
export function billingFailure(error: unknown) {
  return error instanceof Stripe.errors.StripeError ? new AppError("billing_unavailable", 502) : error;
}
