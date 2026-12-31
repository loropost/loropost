import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import type Stripe from "stripe";
import { fixture } from "./fixture";
import { closeDb, first, pool } from "../../packages/db/index";
import { billing, catalog, offers, priceKey, stripeClient } from "../../packages/core/cloud/billing";
import { receiveEvent, verifyEvent } from "../../packages/core/cloud/stripe-events";
import { accountOverview } from "../../packages/core/cloud/workspaces";
import { remindTrial, deliverMail } from "../../packages/core/cloud/mail";
import { execute } from "../../packages/core/operations";
import { nonce } from "../../packages/core/security";

const secret = "whsec_" + nonce();
Object.assign(process.env, {
  DEPLOYMENT_MODE: "cloud",
  CLOUD_REGISTRATION: "closed",
  CLOUD_BILLING_MODE: "test",
  CLOUD_EMAIL: "true",
  APP_URL: "https://studio.example.org",
  STRIPE_SECRET_KEY: "sk_test_" + nonce(),
  STRIPE_WEBHOOK_SECRET: secret,
  STRIPE_RECOVERY_COUPON: "test80",
});
for (const row of catalog())
  process.env[priceKey(row.plan, row.cadence)] = "price_" + row.plan + row.cadence;
after(closeDb);
async function customer() {
  const space = await fixture(true);
  const { actor, workspaceId } = space;
  await pool().query(
    "UPDATE cloud_workspaces SET status='pending',plan='creator' WHERE workspace_id=$1",
    [workspaceId],
  );
  let checkout: Stripe.Checkout.SessionCreateParams | undefined;
  let subscriptions = 0;
  const sub = {
    id: "sub_" + randomUUID(),
    object: "subscription",
    customer: "cus_" + randomUUID(),
    managed_payments: { enabled: true },
    livemode: false,
    metadata: { loropost_workspace: workspaceId, loropost_checkout: "" },
    items: {
      data: [
        { price: { id: "" }, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 360000 },
      ],
    },
    status: "trialing",
    default_payment_method: { card: { fingerprint: nonce() } },
    trial_end: Math.floor(Date.now() / 1000) + 86350,
    latest_invoice: { status: "paid" },
    cancel_at_period_end: false,
    cancel_at: null as number | null,
    created: Math.floor(Date.now() / 1000),
  };
  const session = {
    id: "cs_" + randomUUID(),
    object: "checkout.session",
    mode: "subscription",
    status: "complete",
    managed_payments: { enabled: true },
    livemode: false,
    customer: sub.customer,
    subscription: sub.id,
    metadata: sub.metadata,
    client_reference_id: "",
    url: "https://checkout.stripe.com/test",
  };
  const server = {
    prices: {
      retrieve: async (id: string) => {
        const entry = catalog().find((i) => i.price === id)!;
        return {
          livemode: false,
          active: true,
          currency: "eur",
          tax_behavior: "inclusive",
          billing_scheme: "per_unit",
          unit_amount: entry.amount,
          recurring: { interval: entry.cadence, interval_count: 1, usage_type: "licensed" },
          product: { active: true, tax_code: "txcd_10103001" },
        };
      },
    },
    coupons: {
      retrieve: async () => ({ livemode: false, valid: true, duration: "once", percent_off: 80 }),
    },
    checkout: {
      sessions: {
        create: async (data: Stripe.Checkout.SessionCreateParams) => {
          checkout = data;
          sub.metadata.loropost_checkout = session.client_reference_id = data.client_reference_id!;
          sub.items.data[0].price.id = data.line_items![0].price!;
          return session;
        },
        expire: async () => ({ status: "expired" }),
      },
    },
    subscriptions: {
      retrieve: async () => {
        subscriptions++;
        return sub;
      },
      update: async (id: string, params: { cancel_at_period_end: boolean }) => {
        assert.equal(id, sub.id);
        sub.cancel_at_period_end = params.cancel_at_period_end;
        if (!params.cancel_at_period_end) sub.cancel_at = null;
        return sub;
      },
    },
  } as unknown as Stripe;
  const state = async () => (await accountOverview(actor)).current;
  const call = (input: unknown) => billing(actor, input, server);
  const event = (type: string, data: unknown = session) =>
    ({ id: "evt_" + randomUUID(), type, livemode: false, data: { object: data } }) as Stripe.Event;
  return {
    space,
    state,
    call,
    event,
    session,
    sub,
    server,
    subscriptionReads: () => subscriptions,
    checkout: () => checkout!,
  };
}
test("a signed, correlated Checkout is the only activation path, replay and delayed events cannot extend access", async (t) => {
  const f = await customer();
  t.after(f.space.dispose);
  const {
    space: { actor },
    state,
    call,
    session,
    sub,
    server,
    checkout,
    event,
  } = f;
  const request = { action: "checkout", plan: "pro", cadence: "year", offer: "trial", locale: "es" };
  assert.match((await call(request)).url!, /^https:\/\/checkout.stripe.com/);
  assert.equal(checkout().managed_payments?.enabled, true);
  assert.equal(checkout().payment_method_collection, "always");
  assert.equal(checkout().subscription_data?.trial_period_days, 3);
  assert.equal(checkout().discounts, undefined);
  assert.equal("payment_method_types" in checkout(), false);
  assert.equal((await state()).enabled, false);
  await assert.rejects(execute(actor, "list_brands", {}), /subscription_required/);
  await assert.rejects(call({ ...request, plan: "agency" }), /checkout_pending/);
  const confirmed = event("checkout.session.completed");
  const stripe = stripeClient();
  const payload = JSON.stringify(confirmed);
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.throws(() => verifyEvent(stripe, payload + " ", signature), /invalid_signature/);
  const verified = verifyEvent(stripe, payload, signature);
  await assert.rejects(
    receiveEvent(server, event("checkout.session.completed", { ...session, customer: "cus_wrong" })),
    /invalid_subscription/,
  );
  await assert.rejects(
    receiveEvent(
      server,
      event("checkout.session.completed", { ...session, managed_payments: { enabled: false } }),
    ),
    /invalid_checkout/,
  );
  const reads = f.subscriptionReads();
  await Promise.all([receiveEvent(server, verified), receiveEvent(server, verified)]);
  assert.equal(f.subscriptionReads(), reads + 1);
  assert.equal((await state()).enabled, true);
  assert.equal((await state()).plan, "pro");
  assert.equal((await state()).cadence, "year");
  assert.equal((await offers(pool(), actor)).eligible, false);
  assert.equal(await remindTrial(), true);
  assert.equal(await remindTrial(), false);
  let notice = "";
  await deliverMail(async (message) => {
    notice = message.text;
    return true;
  });
  assert.match(notice, /339/);
  await call({ action: "cancel" });
  assert.equal((await state()).cancelAtEnd, true);
  assert((await state()).enabled);
  await call({ action: "resume" });
  assert.equal((await state()).cancelAtEnd, false);
  const late = event("customer.subscription.updated", { ...sub });
  sub.status = "active";
  await receiveEvent(
    server,
    event("invoice.paid", {
      object: "invoice",
      parent: { subscription_details: { subscription: sub.id } },
      customer: sub.customer,
    }),
  );
  assert.equal((await state()).status, "active");
  sub.status = "past_due";
  await receiveEvent(
    server,
    event("invoice.payment_failed", {
      object: "invoice",
      parent: { subscription_details: { subscription: sub.id } },
      customer: sub.customer,
    }),
  );
  assert.equal((await state()).enabled, false);
  sub.status = "canceled";
  await receiveEvent(server, event("customer.subscription.deleted", sub));
  await receiveEvent(server, late);
  assert.equal((await state()).status, "ended");
  await assert.rejects(call(request), /offer_unavailable/);
  const row = await first(pool(), "SELECT count(*)::int AS n FROM cloud_events WHERE id=$1", [
    verified.id,
  ]);
  assert.equal(row?.n, 1);
});
test("the webhook rejects a former signing secret, unsigned payloads, Connect and live events in test mode", () => {
  const stripe = stripeClient();
  const sign = (payload: string, key = secret) =>
    stripe.webhooks.generateTestHeaderString({ payload, secret: key });
  const event = { type: "invoice.paid", id: "evt_" + randomUUID(), livemode: false };
  const payload = JSON.stringify(event);
  assert.throws(() => verifyEvent(stripe, payload, null), /invalid_signature/);
  assert.throws(() => verifyEvent(stripe, payload, sign(payload, nonce())), /invalid_signature/);
  for (const change of [{ livemode: true }, { account: "acct_" + randomUUID() }]) {
    const body = JSON.stringify({ ...event, ...change });
    assert.throws(() => verifyEvent(stripe, body, sign(body)), /invalid_event/);
  }
  assert.equal(verifyEvent(stripe, payload, sign(payload)).id, event.id);
});

test("a portal session must match the workspace customer, billing mode, portal settings and return URL", async (t) => {
  const f = await customer();
  t.after(f.space.dispose);
  const configuration = "bpc_" + nonce();
  const options = {
    customer: f.sub.customer,
    configuration,
    return_url: "https://studio.example.org/?cloud=billing",
  };
  const portal = { ...options, livemode: false, url: "https://billing.stripe.com/p/session/example" };
  const open = () => f.call({ action: "portal" });
  await assert.rejects(open(), /no_subscription/);
  await f.call({ action: "checkout", plan: "creator", cadence: "month", offer: "trial", locale: "es" });
  await receiveEvent(f.server, f.event("checkout.session.completed"));
  assert.equal((await open()).url, "https://app.link.com/");
  process.env.STRIPE_PORTAL_CONFIGURATION = configuration;
  t.after(() => {
    delete process.env.STRIPE_PORTAL_CONFIGURATION;
  });
  let response: Partial<Stripe.BillingPortal.Session> = portal;
  f.server.billingPortal = {
    sessions: {
      create: async (params: Stripe.BillingPortal.SessionCreateParams) => {
        assert.deepEqual(params, options);
        return response;
      },
    },
  } as unknown as Stripe["billingPortal"];
  assert.equal((await open()).url, portal.url);
  response = { ...portal, configuration: { id: configuration } as Stripe.BillingPortal.Configuration };
  assert.equal((await open()).url, portal.url);
  for (const change of [
    { customer: "cus_other" },
    { livemode: true },
    { configuration: "bpc_other" },
    { return_url: "https://example.org/" },
    { url: "https://billing.stripe.com.example.org/" },
    { url: "https://unexpected@billing.stripe.com/p/session/example" },
    { url: "invalid" },
  ]) {
    response = { ...portal, ...change };
    await assert.rejects(open(), /billing_unavailable/);
  }
});

test("a dated portal cancellation stops reminders and reactivation restores the original trial", async (t) => {
  const { space, call, server, sub, event, state } = await customer();
  t.after(space.dispose);
  await call({ action: "checkout", plan: "creator", cadence: "month", offer: "trial", locale: "es" });
  await receiveEvent(server, event("checkout.session.completed"));
  assert.equal(await remindTrial(), true);
  // The portal can supply an explicit timestamp with cancel_at_period_end still false.
  sub.cancel_at = sub.trial_end - 600;
  const delayed = event("customer.subscription.updated", { ...sub });
  await receiveEvent(server, event("customer.subscription.updated", sub));
  const canceled = await state();
  assert(canceled.enabled && canceled.cancelAtEnd);
  assert.equal(canceled.until?.valueOf(), sub.cancel_at * 1000);
  assert.equal(await remindTrial(), false);
  const pending = () =>
    pool().query("SELECT 1 FROM cloud_mail WHERE dedupe=$1 AND sent_at IS NULL", ["trial:" + sub.id]);
  assert.equal((await pending()).rowCount, 0);
  await call({ action: "resume" });
  await receiveEvent(server, delayed);
  const resumed = await state();
  assert(resumed.enabled && !resumed.cancelAtEnd);
  assert.equal(resumed.until?.valueOf(), sub.trial_end * 1000);
  assert.equal(await remindTrial(), true);
  assert.equal(await remindTrial(), false);
  assert.equal((await pending()).rowCount, 1);
  await call({ action: "cancel" });
  assert.equal((await pending()).rowCount, 0);
});

test("the 80% offer is monthly, one-time, limited to a dismissed checkout and replaces the trial", async (t) => {
  const f = await customer();
  t.after(f.space.dispose);
  const input = {
    plan: "creator",
    cadence: "month",
    locale: "en",
    action: "checkout",
    offer: "recovery",
  };
  await assert.rejects(f.call(input), /offer_unavailable/);
  assert.equal((await f.call({ action: "dismiss", plan: "creator", cadence: "year" })).recovery, true);
  await assert.rejects(f.call({ ...input, cadence: "year" }), /offer_unavailable/);
  await f.call(input);
  assert.equal(f.checkout().subscription_data?.trial_period_days, undefined);
  assert.deepEqual(f.checkout().discounts, [{ coupon: "test80" }]);
});

test("a lost response cannot create another checkout, release the workspace or lose the paid event", async (t) => {
  const f = await customer();
  t.after(f.space.dispose);
  const request = {
    action: "checkout",
    plan: "creator",
    cadence: "month",
    locale: "en",
    offer: "trial",
  };
  const initial = f.server.checkout.sessions.create.bind(f.server.checkout.sessions);
  let attempts = 0,
    requestKey = "";
  f.server.checkout.sessions.create = (async (
    data: Stripe.Checkout.SessionCreateParams,
    opts: Stripe.RequestOptions,
  ) => {
    attempts++;
    if (!requestKey) requestKey = opts.idempotencyKey!;
    assert(requestKey && requestKey === opts.idempotencyKey);
    assert.equal(data.locale, "en");
    await initial(data);
    throw new Error("transport timeout");
  }) as typeof f.server.checkout.sessions.create;
  await assert.rejects(f.call(request), /transport timeout/);
  await assert.rejects(f.call({ ...request, locale: "es" }), /transport timeout/);
  assert.equal(attempts, 2);
  await pool().query("UPDATE cloud_checkouts SET expires_at=now()-interval '1 hour' WHERE id=$1", [
    f.session.client_reference_id,
  ]);
  await assert.rejects(f.call(request), /checkout_pending/);
  await assert.rejects(
    f.call({ action: "dismiss", plan: "creator", cadence: "month" }),
    /checkout_pending/,
  );
  assert.equal((await f.state()).enabled, false);
  await receiveEvent(f.server, f.event("checkout.session.completed"));
  assert.equal((await f.state()).status, "trialing");
  await assert.rejects(f.call(request), /already_subscribed/);
  assert.equal(attempts, 2);
});
test("a pending payment is never expired by the local clock alone and a genuine expiry releases it", async (t) => {
  const f = await customer();
  t.after(f.space.dispose);
  const request = {
    action: "checkout",
    plan: "agency",
    cadence: "month",
    locale: "es",
    offer: "trial",
  };
  await f.call(request);
  await pool().query("UPDATE cloud_checkouts SET expires_at=now()-interval '1 hour' WHERE id=$1", [
    f.session.client_reference_id,
  ]);
  f.server.checkout.sessions.retrieve = (async () =>
    f.session) as unknown as typeof f.server.checkout.sessions.retrieve;
  await assert.rejects(f.call(request), /checkout_pending/);
  await assert.rejects(receiveEvent(f.server, f.event("checkout.session.expired")), /invalid_checkout/);
  await receiveEvent(
    f.server,
    f.event("checkout.session.expired", { ...f.session, status: "expired" }),
  );
  assert.equal((await offers(pool(), f.space.actor)).recovery, true);
  assert.equal((await f.state()).enabled, false);
});
test("do not send people to Checkout with taxes added on top of advertised prices", async (t) => {
  const f = await customer();
  t.after(f.space.dispose);
  const prices = f.server.prices;
  const original = prices.retrieve.bind(prices);
  prices.retrieve = (async (id: string) => ({
    ...(await original(id)),
    tax_behavior: "exclusive",
  })) as unknown as typeof prices.retrieve;
  await assert.rejects(
    f.call({ action: "checkout", plan: "creator", cadence: "month", locale: "en", offer: "trial" }),
    /billing_misconfigured/,
  );
  assert.equal(f.checkout(), undefined);
  assert.equal(
    (await pool().query("SELECT 1 FROM cloud_checkouts WHERE workspace_id=$1", [f.space.workspaceId]))
      .rowCount,
    0,
  );
});
