import { configurationIssues } from "../packages/core/runtime";
import { cloud } from "../packages/core/deployment";
import { billingReady } from "../packages/core/cloud/catalog";
import { liveNetworks } from "../packages/core/security";
import { siteOrigins } from "../packages/core/public-site";
import { operatorPolicy } from "../packages/core/policies";

// An offline preflight. Load only the environment of the service being checked.
// Print names, never values, client identifiers, identities, or signed URLs.
const [phase, service, ...other] = process.argv.slice(2);
if (
  !["preview", "review", "launch"].includes(phase) ||
  (service !== "web" && service !== "worker") ||
  other.length
) {
  console.error("Usage: pnpm cloud:check preview|review|launch web|worker");
  process.exitCode = 2;
} else {
  const web = service === "web";
  const issues = new Set(configurationIssues(service, { launch: phase === "launch" }));
  const check = (name: string, pass: unknown) => {
    if (!pass) issues.add(name);
  };
  const env = process.env;
  check("DEPLOYMENT_MODE", cloud());
  check("APP_URL", env.APP_URL?.startsWith("https://"));
  check("DEMO_ENABLED", env.DEMO_ENABLED === "false");
  check("BOOTSTRAP_HASH", !env.BOOTSTRAP_HASH);
  check("S3_COPY_ON_VERIFY", env.S3_COPY_ON_VERIFY === "true");
  check("CLOUD_WEB_DB_PASSWORD", !env.CLOUD_WEB_DB_PASSWORD);
  check("CLOUD_WORKER_DB_PASSWORD", !env.CLOUD_WORKER_DB_PASSWORD);
  check("CLOUD_REGISTRATION", phase === "launch" || env.CLOUD_REGISTRATION === "closed");
  if (phase === "preview") {
    check("DISABLE_DELIVERIES", env.DISABLE_DELIVERIES === "true");
    check("CLOUD_PUBLIC_PROVIDERS", !env.CLOUD_PUBLIC_PROVIDERS);
    if (web) check("CLOUD_BILLING_MODE", env.CLOUD_BILLING_MODE !== "live");
  }
  if (phase === "review") {
    check("LIVE_PROVIDERS", liveNetworks().length > 0);
    check("CLOUD_PUBLIC_PROVIDERS", !env.CLOUD_PUBLIC_PROVIDERS);
    check("DISABLE_DELIVERIES", env.DISABLE_DELIVERIES === "false");
    if (liveNetworks().includes("tiktok")) {
      check("TIKTOK_MODE", env.TIKTOK_MODE === "direct");
      check("TIKTOK_AUDITED", env.TIKTOK_AUDITED === "false");
    }
    if (web) {
      check("CLOUD_REVIEWERS", env.CLOUD_REVIEWERS?.trim());
      check("CLOUD_REVIEW_UNTIL", Date.parse(env.CLOUD_REVIEW_UNTIL ?? "") > Date.now());
      check("CLOUD_BILLING_MODE", env.CLOUD_BILLING_MODE !== "live");
      check("CLOUD_EMAIL", env.CLOUD_EMAIL === "true");
    }
  }
  if (web) {
    if (env.CLOUD_BILLING_MODE === "test") check("CLOUD_BILLING_MODE", billingReady());
    check("CLOUD_OPERATORS", env.CLOUD_OPERATORS?.trim());
    check("CLIENT_IP_HEADER", env.CLIENT_IP_HEADER);
    check("POLICY_VERSION", env.POLICY_VERSION);
    try {
      const site = siteOrigins().site.origin;
      const policy = operatorPolicy();
      check("PUBLIC_SITE_URL", site.startsWith("https://"));
      check("TERMS_URL", policy.terms === site + "/terms");
      check("PRIVACY_URL", policy.privacy === site + "/privacy");
      check("DATA_DELETION_URL", policy.deletion === site + "/deletion");
    } catch {
      issues.add("PUBLIC_SITE_URL");
    }
  } else {
    for (const name of [
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "GOOGLE_LOGIN_CLIENT_SECRET",
      "APPLE_CLIENT_SECRET",
      "CLOUD_OPERATOR_TOTP",
    ])
      check(name, !env[name]);
  }
  if (issues.size) {
    console.error("Check the following settings for " + service + " (" + phase + ")");
    for (const name of [...issues].sort()) console.error("  " + name);
    process.exitCode = 1;
  } else
    console.log("Settings passed for " + service + " (" + phase + "). No external calls or changes.");
}
