import type Stripe from "stripe";
import { z } from "zod";
import { serializeStripe } from "./stripe-lease";
import { first, pool, transaction, type Db } from "../../db/index";
import { AppError, ensure, required, digest, origin } from "../security";
import { enqueue, mailEnabled } from "./mail";
import { catalog, liveBilling, offerIdentity, type Offer } from "./billing";

const idOf = (value: { id: string } | string | undefined | null) =>
  typeof value === "string" ? value : value?.id;
type Linked = {
  workspace_id: string;
  customer_id: string | null;
  subscription_id: string | null;
  status: string;
  locale: string;
  email: string;
  suspended_at: Date | null;
  closing_at: Date | null;
};
type Intent = {
  id: string;
  price: string;
  offer: Offer;
  session_id: string | null;
  workspace_id: string;
  completed_at: Date | null;
};
const columns = `SELECT c.workspace_id,c.customer_id,c.subscription_id,c.status,c.locale,c.suspended_at,c.closing_at,u.email
 FROM cloud_workspaces c JOIN memberships m ON m.workspace_id=c.workspace_id AND m.role='owner'
 JOIN users u ON u.id=m.user_id`;

export function verifyEvent(stripe: Stripe, body: string, signature: string | null) {
  ensure(signature, "invalid_signature", 400);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, required("STRIPE_WEBHOOK_SECRET"), 300);
  } catch {
    throw new AppError("invalid_signature", 400);
  }
  ensure(event.livemode === liveBilling() && !event.account, "invalid_event", 400);
  return event;
}
async function rememberOffer(db: Db, key: string, subscription: string) {
  const row = await first(
    db,
    `INSERT INTO cloud_offers(subject_hash,subscription_id) VALUES($1,$2)
 ON CONFLICT(subject_hash) DO UPDATE SET subscription_id=excluded.subscription_id
 WHERE cloud_offers.subscription_id=excluded.subscription_id RETURNING subscription_id`,
    [key, subscription],
  );
  return !!row;
}
class RepeatedTrial extends Error {
  constructor(
    readonly intent: Intent,
    readonly email: string,
  ) {
    super("duplicate_trial");
  }
}
async function update(
  db: Db,
  sub: Stripe.Subscription,
  linked: Linked,
  subscriptionId: string,
  intent?: Intent,
) {
  const customer = idOf(sub.customer);
  ensure(
    customer &&
      sub.id === subscriptionId &&
      sub.livemode === liveBilling() &&
      sub.managed_payments?.enabled &&
      (!linked.customer_id || linked.customer_id === customer) &&
      sub.metadata.loropost_workspace === linked.workspace_id,
    "invalid_subscription",
    409,
  );
  const item = sub.items.data[0];
  const product = catalog().find((p) => p.price === item?.price.id);
  ensure(
    product && !sub.items.has_more && sub.items.data.length === 1 && item.quantity === 1,
    "unknown_price",
    409,
  );
  if (intent) {
    ensure(
      intent.id === sub.metadata.loropost_checkout && intent.price === product.price,
      "invalid_subscription",
      409,
    );
    ensure(intent.offer === "trial" || sub.status !== "trialing", "invalid_subscription", 409);
    const emailAvailable = await rememberOffer(db, offerIdentity(linked.email), sub.id);
    const method = sub.default_payment_method;
    const fingerprint = typeof method === "object" && method?.card?.fingerprint;
    const cardAvailable =
      !fingerprint || (await rememberOffer(db, digest("card:" + fingerprint), sub.id));
    if (intent.offer === "trial" && (!emailAvailable || !cardAvailable) && sub.status === "trialing")
      throw new RepeatedTrial(intent, linked.email);
    await db.query("UPDATE cloud_checkouts SET completed_at=now() WHERE id=$1", [intent.id]);
  }
  let status = "past_due";
  let until: Date | null = null;
  if (sub.status === "canceled" || sub.status === "incomplete_expired") status = "ended";
  else if (
    sub.status === "trialing" &&
    sub.trial_end &&
    sub.default_payment_method &&
    !sub.pause_collection
  ) {
    status = "trialing";
    until = new Date(sub.trial_end * 1000);
  } else if (
    sub.status === "active" &&
    typeof sub.latest_invoice === "object" &&
    sub.latest_invoice?.status === "paid" &&
    !sub.pause_collection
  ) {
    status = "active";
    until = new Date(item.current_period_end * 1000);
  }
  if (sub.cancel_at && until && sub.cancel_at * 1000 < until.valueOf())
    until = new Date(sub.cancel_at * 1000);
  await db.query(
    `UPDATE cloud_workspaces SET plan=$2,cadence=$3,customer_id=$4,contract_id=CASE WHEN subscription_id IS DISTINCT FROM $5 THEN gen_random_uuid() ELSE contract_id END,subscription_id=$5,status=$6,
   paid_until=$7,cancel_at_end=$8,subscription_started=to_timestamp($9) WHERE workspace_id=$1`,
    [
      linked.workspace_id,
      product.plan,
      product.cadence,
      customer,
      sub.id,
      status,
      until,
      sub.cancel_at_period_end || !!sub.cancel_at,
      sub.created,
    ],
  );
  if (status !== "trialing" || sub.cancel_at_period_end || sub.cancel_at)
    await db.query("DELETE FROM cloud_mail WHERE dedupe=$1 AND sent_at IS NULL", ["trial:" + sub.id]);
  if (status !== "past_due" && linked.status === "past_due")
    await db.query(
      "DELETE FROM cloud_mail WHERE workspace_id=$1 AND purpose='payment' AND sent_at IS NULL",
      [linked.workspace_id],
    );
  if (status === "past_due" && linked.status !== status && mailEnabled()) {
    const es = linked.locale === "es",
      url = origin() + "/?cloud=billing";
    await enqueue(
      db,
      "payment",
      {
        to: linked.email,
        subject: es ? "Revisa tu suscripción de LoroPost" : "Check your LoroPost subscription",
        text: es
          ? `Las publicaciones están en pausa. Revisa el pago y los envíos pendientes en ${url}`
          : `Publishing is paused. Review payment and pending posts at ${url}`,
      },
      { workspaceId: linked.workspace_id, priority: 1 },
    );
  }
  if (linked.status !== status)
    await db.query("INSERT INTO audit_events(workspace_id,action,outcome) VALUES($1,$2,'success')", [
      linked.workspace_id,
      "subscription_" + status,
    ]);
}
async function completed(db: Db, sub: Stripe.Subscription, session: Stripe.Checkout.Session) {
  const key = session.metadata?.loropost_checkout;
  if (!z.uuid().safeParse(key).success) return;
  const intent = await first<Intent>(
    db,
    "SELECT id,price,offer,session_id,workspace_id,completed_at FROM cloud_checkouts WHERE id=$1 AND requested_at IS NOT NULL AND abandoned_at IS NULL",
    [key],
  );
  if (!intent || intent.completed_at) return;
  const linked = await first<Linked>(db, columns + " WHERE c.workspace_id=$1 FOR UPDATE OF c", [
    intent.workspace_id,
  ]);
  if (!linked || linked.closing_at) return;
  const subscription = idOf(session.subscription),
    customer = idOf(session.customer);
  ensure(
    session.status === "complete" &&
      session.mode === "subscription" &&
      session.managed_payments?.enabled &&
      customer &&
      subscription &&
      session.client_reference_id === intent.id &&
      (!intent.session_id || session.id === intent.session_id) &&
      session.livemode === liveBilling() &&
      session.metadata?.loropost_workspace === intent.workspace_id &&
      (!linked.customer_id || linked.customer_id === customer),
    "invalid_checkout",
    409,
  );
  // Recheck the intent after locking the workspace. An expiry, cancellation
  // or concurrent completion may have committed between the two reads.
  const current = await first(
    db,
    `SELECT id FROM cloud_checkouts WHERE id=$1 AND abandoned_at IS NULL
    AND completed_at IS NULL AND (session_id IS NULL OR session_id=$2) FOR UPDATE`,
    [intent.id, session.id],
  );
  ensure(current, "invalid_checkout", 409);
  if (!intent.session_id) {
    // A valid signed event can arrive before the API response or after a
    // transport timeout. The subscription metadata is verified in update().
    const claimed = await db.query(
      "UPDATE cloud_checkouts SET session_id=$2 WHERE id=$1 AND abandoned_at IS NULL AND (session_id IS NULL OR session_id=$2)",
      [intent.id, session.id],
    );
    ensure(claimed.rowCount, "invalid_checkout", 409);
  }
  if (linked.subscription_id === subscription) return;
  ensure(["pending", "ended"].includes(linked.status), "already_subscribed", 409);
  await update(db, sub, { ...linked, customer_id: customer }, subscription, intent);
}
async function record(db: Db, id: string) {
  return (await db.query("INSERT INTO cloud_events(id) VALUES($1) ON CONFLICT DO NOTHING", [id]))
    .rowCount;
}
async function expire(db: Db, session: Stripe.Checkout.Session) {
  const id = session.metadata?.loropost_checkout;
  if (!z.uuid().safeParse(id).success) return;
  ensure(
    session.status === "expired" &&
      session.client_reference_id === id &&
      session.livemode === liveBilling() &&
      session.mode === "subscription" &&
      session.managed_payments?.enabled,
    "invalid_checkout",
    409,
  );
  await db.query(
    `UPDATE cloud_checkouts SET abandoned_at=coalesce(abandoned_at,least(expires_at,now())),session_id=$1
      WHERE id=$2 AND workspace_id=$3 AND (session_id IS NULL OR session_id=$1)
      AND completed_at IS NULL AND requested_at IS NOT NULL`,
    [session.id, id, session.metadata?.loropost_workspace],
  );
}
type Change = { id: string; customer: string; checkout?: Stripe.Checkout.Session };
function changeFrom(event: Stripe.Event): Change | undefined {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      if (!z.uuid().safeParse(session.metadata?.loropost_checkout).success) return;
      const id = idOf(session.subscription),
        customer = idOf(session.customer);
      ensure(
        id &&
          customer &&
          session.status === "complete" &&
          session.mode === "subscription" &&
          session.managed_payments?.enabled &&
          session.livemode === liveBilling(),
        "invalid_checkout",
        409,
      );
      return { id, customer, checkout: session };
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
    case "invoice.payment_failed":
    case "invoice.paid": {
      const data = event.data.object;
      const id =
        data.object === "subscription"
          ? data.id
          : idOf(data.parent?.subscription_details?.subscription);
      const customer = idOf(data.customer);
      if (id && customer) return { id, customer };
    }
  }
}

export async function receiveEvent(stripe: Stripe, event: Stripe.Event) {
  ensure(event.livemode === liveBilling() && !event.account && event.id, "invalid_event", 400);
  const change = changeFrom(event);
  if (!change) {
    await transaction(async (db) => {
      if ((await record(db, event.id)) && event.type === "checkout.session.expired")
        await expire(db, event.data.object);
    });
    return;
  }
  const { id, customer, checkout } = change;
  await serializeStripe("subscription", id, async (fence) => {
    // An event that precedes its Checkout can be acknowledged only while we
    // own this subscription. Checkout must subsequently read fresh state.
    const pending = await first(
      pool(),
      checkout
        ? `SELECT EXISTS(SELECT 1 FROM cloud_checkouts q JOIN cloud_workspaces c USING(workspace_id)
       WHERE q.id=$1 AND q.requested_at IS NOT NULL AND c.closing_at IS NULL
       AND q.completed_at IS NULL AND q.abandoned_at IS NULL) AS relevant
       WHERE NOT EXISTS(SELECT 1 FROM cloud_events WHERE id=$2)`
        : `SELECT EXISTS(SELECT 1 FROM cloud_workspaces WHERE subscription_id=$1 AND customer_id=$3 AND closing_at IS NULL) AS relevant
       WHERE NOT EXISTS(SELECT 1 FROM cloud_events WHERE id=$2)`,
      checkout ? [checkout.metadata!.loropost_checkout, event.id] : [id, event.id, customer],
    );
    if (!pending) return;
    const sub = pending.relevant
      ? await stripe.subscriptions.retrieve(id, {
          expand: ["default_payment_method", "latest_invoice"],
        })
      : undefined;
    try {
      await transaction(async (db) => {
        await fence(db);
        if (!(await record(db, event.id)) || !sub) return;
        if (checkout) return completed(db, sub, checkout);
        const linked = await first<Linked>(
          db,
          columns +
            " WHERE c.subscription_id=$1 AND c.customer_id=$2 AND c.closing_at IS NULL FOR UPDATE OF c",
          [id, customer],
        );
        if (linked) await update(db, sub, linked, id);
      });
    } catch (error) {
      if (!(error instanceof RepeatedTrial)) throw error;
      // Do not hold the workspace, offer rows or a connection during remote
      // cancellation. A lost response leaves the event eligible for retry.
      const canceled = await stripe.subscriptions.cancel(id, { prorate: false, invoice_now: false });
      ensure(
        canceled.id === id &&
          canceled.status === "canceled" &&
          canceled.livemode === liveBilling() &&
          idOf(canceled.customer) === customer &&
          canceled.metadata?.loropost_checkout === error.intent.id &&
          canceled.metadata?.loropost_workspace === error.intent.workspace_id,
        "billing_unavailable",
        502,
      );
      await transaction(async (db) => {
        await fence(db);
        if (!(await record(db, event.id))) return;
        await rememberOffer(db, offerIdentity(error.email), id);
        await db.query("UPDATE cloud_checkouts SET completed_at=now() WHERE id=$1", [error.intent.id]);
        await db.query(
          "INSERT INTO audit_events(workspace_id,action,outcome) VALUES($1,'duplicate_trial','denied')",
          [error.intent.workspace_id],
        );
      });
    }
  });
}
