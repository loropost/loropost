export const plans = {
  creator: {
    month: 1690,
    year: 16900,
    brands: 5,
    accounts: 20,
    members: 2,
    storage: 25,
    sends: 1000,
    transfer: 60,
    requests: 300,
  },
  pro: {
    month: 3390,
    year: 33900,
    brands: 10,
    accounts: 40,
    members: 5,
    storage: 100,
    sends: 3000,
    transfer: 180,
    requests: 600,
  },
  agency: {
    month: 7990,
    year: 79900,
    brands: 25,
    accounts: 90,
    members: 15,
    storage: 250,
    sends: 10000,
    transfer: 500,
    requests: 1200,
  },
} as const;
export type Plan = keyof typeof plans;
export const planNames = ["creator", "pro", "agency"] as const;
export type Cadence = "month" | "year";
export type Locale = "en" | "es";
export const gigabyte = 1_000_000_000;
export const roles = ["admin", "editor", "viewer"] as const;
export const planLabel = (plan: Plan, locale: Locale) =>
  ({
    creator: locale === "es" ? "Creador" : "Creator",
    pro: "Pro",
    agency: locale === "es" ? "Agencia" : "Agency",
  })[plan];
export const amount = (cents: number, locale: Locale) =>
  new Intl.NumberFormat(locale === "es" ? "es-ES" : "en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);

// A trial has one allowance across the entire trial, including scheduled
// deliveries on the far side of the UTC month boundary.
export const trialLimits = { brands: 1, accounts: 3, sends: 10, storage: 1 } as const;
export function limitsFor(plan: Plan, status: string) {
  return status === "trialing"
    ? { ...plans[plan], ...trialLimits, trial: true }
    : { ...plans[plan], trial: false };
}
export function trialDescription(locale: Locale) {
  const { brands, accounts, sends, storage } = trialLimits;
  return locale === "es"
    ? `La prueba incluye ${brands} marca, ${accounts} perfiles, ${sends} envíos en total y ${storage} GB de biblioteca. Las reservas cuentan aunque cambie el mes.`
    : `The trial includes ${brands} brand, ${accounts} profiles, ${sends} deliveries in total and ${storage} GB of library storage. Reservations count even across months.`;
}
