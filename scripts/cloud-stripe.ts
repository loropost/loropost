import {
  mkdirSync,
  lstatSync,
  openSync,
  closeSync,
  writeFileSync,
  fsyncSync,
  existsSync,
} from "node:fs";
import Stripe from "stripe";
import { catalog, priceKey } from "../packages/core/cloud/catalog";
import { planLabel, planNames } from "../packages/contracts/cloud";
import { cloud } from "../packages/core/deployment";
import { origin } from "../packages/core/security";

// Test-only. Pin the sandbox account before the first write. Nothing here
// updates, archives or deletes an existing Stripe resource.
const events: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.expired",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.payment_failed",
  "invoice.paid",
];
const tax = "txcd_10103001";
const prefix = "loropost_cloud_v1";
const metadata = { integration: prefix };
const idem = (id: string) => ({ idempotencyKey: prefix + "_" + id });
const products = planNames.map((plan) => prefix + "_" + plan);
const couponId = prefix + "_recovery";
let stage = "configuration";
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("Check failed");
}
async function optional<T>(get: () => Promise<T>) {
  try {
    return await get();
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === "resource_missing")
      return;
    throw error;
  }
}
async function run() {
  const mode = process.argv[2] ?? "plan";
  check(process.argv.length <= 3 && (mode === "plan" || mode === "apply-test"));
  if (mode === "plan") {
    for (const p of catalog()) console.info(p.plan, p.cadence, p.amount, "EUR cents inclusive", tax);
    console.info("80% off once. Webhook events", events.join(", "));
    console.info("Dry run. No Stripe requests.");
    return;
  }
  const key = process.env.STRIPE_SECRET_KEY,
    expected = process.env.STRIPE_EXPECTED_ACCOUNT;
  check(
    cloud() && process.env.CLOUD_REGISTRATION === "closed" && process.env.CLOUD_BILLING_MODE === "test",
  );
  check(
    key && /^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key) && expected && /^acct_[a-zA-Z0-9]+$/.test(expected),
  );
  check(origin().startsWith("https://"));
  const url = origin() + "/api/webhooks/stripe";
  const stripe = new Stripe(key, { timeout: 10000, maxNetworkRetries: 1, telemetry: false });
  stage = "sandbox identity";
  const account = await stripe.accounts.retrieveCurrent();
  check(account.id === expected);
  const directory = ".local";
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  check(
    stat.isDirectory() &&
      !stat.isSymbolicLink() &&
      stat.uid === process.getuid?.() &&
      (stat.mode & 0o077) === 0,
  );
  const path = directory + "/stripe-test-" + expected + ".env";
  stage = "persisted sandbox settings";
  // A webhook signing secret is visible only once. Never replace a file
  // containing that secret or create a second endpoint for the same URL.
  if (existsSync(path)) {
    check(lstatSync(path).isFile() && lstatSync(path).size > 0);
    console.info("Local settings already exist. Skipped all writes.");
    return;
  }
  stage = "existing webhook";
  for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 }))
    check(endpoint.url !== url);
  const output: Record<string, string> = {};
  for (const [index, plan] of planNames.entries()) {
    stage = "product " + plan;
    const id = products[index];
    const product =
      (await optional(() => stripe.products.retrieve(id))) ??
      (await stripe.products.create(
        { id, name: "LoroPost Cloud · " + planLabel(plan, "en"), tax_code: tax, metadata },
        idem(plan),
      ));
    check(
      !product.livemode &&
        product.id === id &&
        product.metadata.integration === prefix &&
        product.active &&
        product.tax_code === tax,
    );
    for (const item of catalog().filter((i) => i.plan === plan)) {
      stage = "price " + plan + " " + item.cadence;
      const lookup = id + "_" + item.cadence;
      const listed = await stripe.prices.list({ lookup_keys: [lookup] });
      check(!listed.has_more && listed.data.length < 2);
      const price =
        listed.data[0] ??
        (await stripe.prices.create(
          {
            product: id,
            currency: "eur",
            unit_amount: item.amount,
            recurring: { interval: item.cadence },
            tax_behavior: "inclusive",
            lookup_key: lookup,
            metadata,
          },
          idem(lookup),
        ));
      check(
        !price.livemode &&
          price.active &&
          price.product === id &&
          price.metadata.integration === prefix &&
          price.currency === "eur" &&
          price.unit_amount === item.amount &&
          price.tax_behavior === "inclusive" &&
          price.recurring?.interval === item.cadence &&
          price.recurring.interval_count === 1 &&
          price.recurring.usage_type === "licensed" &&
          price.billing_scheme === "per_unit" &&
          !price.transform_quantity,
      );
      output[priceKey(plan, item.cadence)] = price.id;
    }
  }
  stage = "recovery coupon";
  const coupon =
    (await optional(() => stripe.coupons.retrieve(couponId, { expand: ["applies_to"] }))) ??
    (await stripe.coupons.create(
      {
        id: couponId,
        name: "LoroPost Cloud · 80%",
        duration: "once",
        percent_off: 80,
        applies_to: { products },
        metadata,
        expand: ["applies_to"],
      },
      idem("recovery"),
    ));
  check(
    !coupon.livemode &&
      coupon.valid &&
      coupon.duration === "once" &&
      coupon.percent_off === 80 &&
      coupon.metadata?.integration === prefix &&
      coupon.applies_to?.products.toSorted().join() === products.toSorted().join(),
  );
  output.STRIPE_RECOVERY_COUPON = coupon.id;
  stage = "webhook and restricted settings file";
  const file = openSync(path, "wx", 0o600);
  try {
    const created = await stripe.webhookEndpoints.create(
      {
        url,
        api_version: Stripe.API_VERSION,
        enabled_events: events,
        description: "LoroPost Cloud · sandbox",
        metadata,
      },
      idem("endpoint_" + new URL(url).hostname),
    );
    check(
      !created.livemode &&
        created.url === url &&
        created.secret &&
        /^whsec_[A-Za-z0-9]+$/.test(created.secret),
    );
    output.STRIPE_WEBHOOK_SECRET = created.secret;
    writeFileSync(
      file,
      Object.entries(output)
        .map(([k, v]) => k + "=" + v + "\n")
        .join(""),
    );
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  console.info(
    "Test products, prices, coupon and endpoint ready. Settings in the private .local directory. No charges.",
  );
}
run().catch(() => {
  console.error("Stripe sandbox setup stopped at " + stage + ". Inspect the sandbox before retrying.");
  process.exitCode = 1;
});
