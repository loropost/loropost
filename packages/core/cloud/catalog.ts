import { planNames, plans, type Plan, type Cadence } from "../../contracts/cloud";
import { cloud } from "../deployment";
export const priceKey = (plan: Plan, cadence: Cadence) =>
  "STRIPE_" + plan.toUpperCase() + "_" + cadence.toUpperCase();
export const catalog = () =>
  planNames.flatMap((plan) =>
    (["month", "year"] as const).map((cadence) => ({
      plan,
      cadence,
      price: process.env[priceKey(plan, cadence)] ?? "",
      amount: plans[plan][cadence],
    })),
  );
export const liveBilling = () => process.env.CLOUD_BILLING_MODE === "live";
// Stripe CLI claimable sandboxes have a separate restricted test key prefix.
// Never infer the environment from a key or accept this prefix in live mode.
export function stripeTestKey(key: string) {
  return /^(sk|rk|rkcs)_test_[A-Za-z0-9_-]+$/.test(key);
}
export function billingReady() {
  const items = catalog();
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  return (
    cloud() &&
    ["test", "live"].includes(process.env.CLOUD_BILLING_MODE ?? "") &&
    (liveBilling() ? /^(sk|rk)_live_[A-Za-z0-9_-]+$/.test(key) : stripeTestKey(key)) &&
    /^whsec_[A-Za-z0-9_-]+$/.test(process.env.STRIPE_WEBHOOK_SECRET ?? "") &&
    items.every((item) => /^price_[A-Za-z0-9]+$/.test(item.price)) &&
    new Set(items.map((item) => item.price)).size === 6
  );
}
