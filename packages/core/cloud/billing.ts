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
import { serializeStripe, type Fence } from "./stripe-lease";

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
  const row = await first<{
    used: boolean;
    recent: boolean | null;
    id: string | null;
    price: string | null;
    offer: Offer;
    current: boolean;
    live: boolean;
    unconfirmed: boolean;
  }>(
    db,
    `
    WITH history AS (
      SELECT count(completed_at)>0 AS used,
        min(abandoned_at) FILTER(WHERE offer='trial')>now()-interval '48 hours'
        AND bool_or(workspace_id=$3 AND offer='trial' AND abandoned_at IS NOT NULL) AS recent
      FROM cloud_checkouts WHERE owner_id=$2
    )
    SELECT history.used OR EXISTS(SELECT 1 FROM cloud_offers WHERE subject_hash=$1) AS used,
      history.recent,c.id,c.price,c.offer,c.workspace_id=$3 AS current,c.expires_at>now() AS live,
      c.requested_at IS NOT NULL AND c.session_id IS NULL AS unconfirmed
    FROM history LEFT JOIN cloud_checkouts c ON c.owner_id=$2 AND c.completed_at IS NULL AND c.abandoned_at IS NULL`,
    [offerIdentity(actor.email), actor.userId, actor.workspaceId],
  );
  ensure(row);
  const item = row.id && row.current ? catalog().find((p) => p.price === row.price) : undefined;
  const recovery = !!(!row.used && row.recent && process.env.STRIPE_RECOVERY_COUPON);
  const pendingCheckout =
    row.id && row.current
      ? {
          id: row.id,
          plan: item?.plan,
          cadence: item?.cadence,
          offer: row.offer,
          unconfirmed: row.unconfirmed,
          resumable: !!(
            item &&
            row.live &&
            (row.offer === "standard" || (row.offer === "trial" ? !row.used : recovery))
          ),
        }
      : undefined;
  return {
    eligible: !row.used,
    recovery,
    pendingCheckout,
    pendingElsewhere: !!(row.id && !row.current && (row.live || row.unconfirmed)),
  };
}
const plan = z.enum(planNames),
  cadence = z.enum(["month", "year"]);
const action = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("checkout"),
    checkoutId: z.uuid().optional(),
    plan,
    cadence,
    offer: z.enum(["trial", "standard", "recovery"]),
    locale: z.enum(["en", "es"]),
  }),
  z.strictObject({ action: z.literal("dismiss"), plan, cadence, checkoutId: z.uuid().optional() }),
  z.strictObject({ action: z.literal("portal"), contractId: z.uuid() }),
  z.strictObject({ action: z.literal("cancel"), contractId: z.uuid() }),
  z.strictObject({ action: z.literal("resume"), contractId: z.uuid() }),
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
    price.id === item.price &&
      price.livemode === liveBilling() &&
      price.active &&
      price.currency === "eur" &&
      price.unit_amount === item.amount &&
      (!price.unit_amount_decimal || Number(price.unit_amount_decimal) === item.amount) &&
      price.tax_behavior === "inclusive" &&
      !price.transform_quantity &&
      price.billing_scheme === "per_unit" &&
      price.recurring?.interval === item.cadence &&
      price.recurring.interval_count === 1 &&
      price.recurring.usage_type === "licensed" &&
      typeof product === "object" &&
      !product.deleted &&
      !!product.id &&
      product.active &&
      typeof product.tax_code === "string" &&
      ["txcd_10103000", "txcd_10103001"].includes(product.tax_code),
    "billing_misconfigured",
    503,
  );
  return product.id;
}
async function checkCoupon(stripe: Stripe, products: string[]) {
  const coupon = await stripe.coupons.retrieve(required("STRIPE_RECOVERY_COUPON"), {
    expand: ["applies_to"],
  });
  const eligible = coupon.applies_to?.products;
  ensure(
    coupon.id === required("STRIPE_RECOVERY_COUPON") &&
      coupon.livemode === liveBilling() &&
      coupon.valid &&
      coupon.duration === "once" &&
      coupon.percent_off === 80 &&
      (!eligible || products.every((id) => eligible.includes(id))),
    "billing_misconfigured",
    503,
  );
}
export async function verifyCatalog(stripe: Stripe) {
  const monthly: string[] = [];
  for (const item of catalog()) {
    const product = await checkPrice(stripe, item);
    if (item.cadence === "month") monthly.push(product);
  }
  if (process.env.STRIPE_RECOVERY_COUPON) await checkCoupon(stripe, monthly);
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
  contract_id: string | null;
  cancel_at_end: boolean;
};
async function billingLock(db: Db, actor: Actor) {
  await db.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [actor.userId]);
  await lockGrant(db, actor, undefined, "account");
  const row = await first<OwnerSpace>(
    db,
    `SELECT status,customer_id,subscription_id,contract_id,cancel_at_end,suspended_at FROM cloud_workspaces
 WHERE workspace_id=$1 AND closing_at IS NULL FOR UPDATE`,
    [actor.workspaceId],
  );
  ensure(row && !["internal", "review"].includes(row.status), "billing_unavailable", 403);
  return row;
}
// A confirmation page only needs the outcome of its own checkout.
export async function checkoutStatus(actor: Actor, checkoutId: string) {
  requireOwner(actor);
  return transaction(async (db) => {
    await lockGrant(db, actor, undefined, "account");
    const status = await first<{ enabled: boolean; pending: boolean }>(
      db,
      `SELECT workspace_available(c.workspace_id,true) AS enabled,
    c.suspended_at IS NULL AND EXISTS(
      SELECT 1 FROM cloud_checkouts WHERE id=$2 AND workspace_id=c.workspace_id AND owner_id=$3 AND completed_at IS NULL AND abandoned_at IS NULL
    ) AS pending FROM cloud_workspaces c WHERE c.workspace_id=$1 AND c.closing_at IS NULL`,
      [actor.workspaceId, checkoutId, actor.userId],
    );
    ensure(status, "workspace_unavailable", 403);
    return status;
  });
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
    ensure(row.contract_id === input.contractId, "subscription_changed", 409);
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

      const latest = await transaction((db) => billingLock(db, actor));
      ensure(
        latest.contract_id === input.contractId &&
          latest.customer_id === row.customer_id &&
          latest.subscription_id === row.subscription_id,
        "subscription_changed",
        409,
      );
      return { url: trustedPaymentUrl(portal.url, "billing.stripe.com") };
    }
    const cancel = input.action === "cancel";
    const subscriptionId = row.subscription_id;
    return serializeStripe("subscription", subscriptionId, async (fence) => {
      const current = await transaction((db) => billingLock(db, actor));
      ensure(!current.suspended_at || cancel, "billing_unavailable", 403);
      ensure(
        current.contract_id === input.contractId &&
          current.subscription_id === subscriptionId &&
          current.customer_id === row.customer_id &&
          ["active", "trialing", "past_due"].includes(current.status) &&
          current.cancel_at_end !== cancel,
        "subscription_changed",
        409,
      );
      const updated = await stripe.subscriptions.update(subscriptionId, {
        cancel_at_period_end: cancel,
      });
      ensure(
        updated.id === subscriptionId &&
          updated.livemode === liveBilling() &&
          updated.managed_payments?.enabled &&
          updated.metadata?.loropost_workspace === id &&
          (typeof updated.customer === "string" ? updated.customer : updated.customer?.id) ===
            current.customer_id &&
          (updated.cancel_at_period_end || !!updated.cancel_at) === cancel &&
          !["canceled", "incomplete_expired"].includes(updated.status),
        "billing_unavailable",
        502,
      );
      await transaction(async (db) => {
        await fence(db);
        // The authorized mutation already took effect remotely. A concurrent
        // logout must not discard the result or re-enable a trial reminder.
        const saved = await db.query(
          `UPDATE cloud_workspaces SET cancel_at_end=$2 WHERE workspace_id=$1 AND subscription_id=$3
           AND customer_id=$4 AND contract_id=$5 AND closing_at IS NULL AND status IN ('active','trialing','past_due')`,
          [id, cancel, subscriptionId, current.customer_id, input.contractId],
        );
        ensure(saved.rowCount, "subscription_changed", 409);
        if (cancel)
          await db.query("DELETE FROM cloud_mail WHERE dedupe=$1 AND sent_at IS NULL", [
            "trial:" + subscriptionId,
          ]);
        await audit(db, actor, "billing_" + input.action, id);
      });
      return {};
    });
  }
  // Never turn a closed preview into a live checkout, even with a valid owner session.
  ensure(
    !liveBilling() || registrationOpen() || (input.action === "dismiss" && input.checkoutId),
    "registration_closed",
    403,
  );
  return serializeStripe("checkout", actor.userId, (fence) => checkout(stripe, actor, input, fence));
}

function matchesSession(session: Stripe.Checkout.Session, attempt: Attempt, workspaceId: string) {
  return (
    !!session.id &&
    (!attempt.session_id || session.id === attempt.session_id) &&
    session.livemode === liveBilling() &&
    session.mode === "subscription" &&
    session.managed_payments?.enabled &&
    session.client_reference_id === attempt.id &&
    session.metadata?.loropost_checkout === attempt.id &&
    session.metadata?.loropost_workspace === workspaceId
  );
}

function checkoutLink(session: Stripe.Checkout.Session, attempt: Attempt, customer: string | null) {
  ensure(
    !customer ||
      (typeof session.customer === "string" ? session.customer : session.customer?.id) === customer,
    "checkout_pending",
    409,
  );
  if (attempt.offer === "recovery") {
    // Validate the effective discount on the actual hosted session too.
    // One inclusive-price item, in the session's currency and minor units.
    const subtotal = session.amount_subtotal,
      discount = session.total_details?.amount_discount;
    ensure(
      subtotal &&
        Number.isSafeInteger(subtotal) &&
        subtotal > 0 &&
        discount === Math.round(subtotal * 0.8),
      "billing_misconfigured",
      503,
    );
  }
  return { url: trustedPaymentUrl(session.url, "checkout.stripe.com") };
}

async function checkout(
  stripe: Stripe,
  actor: Actor,
  input: Extract<z.infer<typeof action>, { action: "checkout" | "dismiss" }>,
  fence: Fence,
): Promise<{ url?: string; recovery?: boolean }> {
  const id = actor.workspaceId;
  const item = catalog().find((p) => p.plan === input.plan && p.cadence === input.cadence);
  ensure(item?.price, "billing_unavailable", 503);
  type Open = Attempt & { workspace_id: string };
  const prepare = async (expired?: Open) =>
    transaction(async (db) => {
      await fence(db);
      const row = await billingLock(db, actor);
      ensure(!row.suspended_at && ["pending", "ended"].includes(row.status), "already_subscribed", 409);
      if (expired) {
        const saved = await db.query(
          `UPDATE cloud_checkouts SET abandoned_at=coalesce(abandoned_at,least(expires_at,now()))
        WHERE id=$1 AND owner_id=$2 AND session_id=$3 AND completed_at IS NULL`,
          [expired.id, actor.userId, expired.session_id],
        );
        ensure(saved.rowCount, "checkout_pending", 409);
      }
      let outstanding = await first<Open>(
        db,
        `SELECT id,price,offer,workspace_id,session_id,expires_at,requested_at,locale FROM cloud_checkouts
       WHERE owner_id=$1 AND abandoned_at IS NULL AND completed_at IS NULL FOR UPDATE`,
        [actor.userId],
      );
      // Only the explicit button for the displayed Checkout may expire it.
      // Closing a plan picker in another tab cannot cancel a later payment.
      if (!expired && input.checkoutId)
        ensure(
          outstanding?.id === input.checkoutId && outstanding.workspace_id === id,
          "checkout_pending",
          409,
        );
      if (outstanding) {
        if (input.action === "dismiss")
          ensure(input.checkoutId === outstanding.id, "checkout_pending", 409);
        const timedOut = outstanding.expires_at.getTime() <= Date.now();
        ensure(!(timedOut && input.action === "checkout" && input.checkoutId), "checkout_pending", 409);
        ensure(timedOut || outstanding.workspace_id === id, "checkout_pending", 409);
        if (timedOut || input.action === "dismiss") {
          if (outstanding.requested_at) {
            ensure(!expired && outstanding.session_id, "checkout_pending", 409);
            return { resolve: outstanding, timedOut };
          }
          // Never submitted to Stripe, so it is safe to release locally.
          await db.query(
            "UPDATE cloud_checkouts SET abandoned_at=least(expires_at,now()) WHERE id=$1",
            [outstanding.id],
          );
          outstanding = undefined;
        }
      }
      const allowed = await offers(db, actor);
      if (input.action === "dismiss") {
        if (
          !expired &&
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
          return { recovery: (await offers(db, actor)).recovery };
        }
        return { recovery: allowed.recovery };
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
  let prepared = await prepare();
  if (prepared.resolve) {
    // Stripe may already have taken payment. Never infer expiry from our clock
    // and never hold a transaction during a remote call.
    const outstanding = prepared.resolve;
    const remote = prepared.timedOut
      ? await stripe.checkout.sessions.retrieve(outstanding.session_id!)
      : await stripe.checkout.sessions.expire(outstanding.session_id!);
    ensure(
      remote.status === "expired" && matchesSession(remote, outstanding, outstanding.workspace_id),
      "checkout_pending",
      409,
    );
    prepared = await prepare(outstanding);
  }
  ensure(!prepared.resolve, "checkout_pending", 409);
  if (!prepared.attempt) return { recovery: prepared.recovery };
  ensure(input.action === "checkout", "invalid_input", 400);
  const { attempt, customer } = prepared;
  if (attempt.session_id) {
    const existing = await stripe.checkout.sessions.retrieve(attempt.session_id);
    ensure(
      existing.status === "open" && matchesSession(existing, attempt, id),
      "checkout_pending",
      409,
    );
    await transaction(async (db) => {
      await fence(db);
      const row = await billingLock(db, actor);
      ensure(
        !row.suspended_at && row.customer_id === customer && ["pending", "ended"].includes(row.status),
        "already_subscribed",
        409,
      );
    });
    return checkoutLink(existing, attempt, customer);
  }
  try {
    const product = await checkPrice(stripe, item);
    if (input.offer === "recovery") await checkCoupon(stripe, [product]);
  } catch (error) {
    await poolDeleteAttempt(attempt.id, fence);
    throw error;
  }
  // Repeat the same idempotent request after a lost response. Never replace
  // that intent with a second subscription on a transport timeout.
  await transaction(async (db) => {
    await fence(db);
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
        await fence(db);
        await db.query(
          "DELETE FROM cloud_checkouts WHERE id=$1 AND session_id IS NULL AND completed_at IS NULL",
          [attempt.id],
        );
      });
    }
    throw error;
  }
  ensure(
    created.status === "open" && matchesSession(created, attempt, id),
    "billing_misconfigured",
    503,
  );
  await transaction(async (db) => {
    await fence(db);
    const row = await billingLock(db, actor);
    ensure(
      !row.suspended_at && row.customer_id === customer && ["pending", "ended"].includes(row.status),
      "already_subscribed",
      409,
    );
    const stored = await db.query(
      "UPDATE cloud_checkouts SET session_id=$2 WHERE id=$1 AND (session_id IS NULL OR session_id=$2) AND completed_at IS NULL AND abandoned_at IS NULL",
      [attempt.id, created.id],
    );
    ensure(stored.rowCount, "checkout_pending", 409);
  });
  return checkoutLink(created, attempt, customer);
}
async function poolDeleteAttempt(id: string, fence: Fence) {
  await transaction(async (db) => {
    await fence(db);
    await db.query(
      "DELETE FROM cloud_checkouts WHERE id=$1 AND requested_at IS NULL AND session_id IS NULL AND completed_at IS NULL",
      [id],
    );
  });
}
export function billingFailure(error: unknown) {
  return error instanceof Stripe.errors.StripeError ? new AppError("billing_unavailable", 502) : error;
}
