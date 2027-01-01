import { z } from "zod";
import { sharedMetaApp, validConfigId, facebookConfigId } from "./meta-config";
import { network } from "../contracts/index";
import { AppError, engagementNetworks, keys, liveNetworks, origin } from "./security";
import { pullPrefix } from "./tiktok-transfer";
import { approvedNetworks } from "./cloud/networks";
import { billingReady } from "./cloud/catalog";
import { legalIdentity } from "./cloud/legal";
import { deploymentMode, cloud } from "./deployment";
import { siteOrigins, publicYouTubeOperator } from "./public-site";
import { publicLink } from "./policies";
import { storageEndpoint } from "./storage-endpoint";

type Service = "worker" | "web" | "all";

function integer(value: string | undefined, min: number, max = Number.MAX_SAFE_INTEGER) {
  return value !== undefined && /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;
}

// Recheck before claims and transfers. A misspelled stop or lateness setting must never enable sends.
export function deliveryWindowMs() {
  const stop = process.env.DISABLE_DELIVERIES;
  if (stop !== "false" && (stop !== undefined || liveNetworks().length > 0)) return null;
  const seconds = process.env.MAX_LATE_SECONDS ?? "3600";
  return integer(seconds, 0, Math.floor(Number.MAX_SAFE_INTEGER / 1000))
    ? Number(seconds) * 1000
    : null;
}

function safeRedirect(value: string) {
  try {
    const url = new URL(value);
    return (
      value === value.trim() &&
      !value.includes("#") &&
      !url.username &&
      !url.password &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "[::1]", "127.0.0.1"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}
const registry = z.record(
  z
    .string()
    .min(1)
    .refine((value) => value === value.trim()),
  z.array(z.string().refine(safeRedirect)).min(1),
);
export function mcpClients() {
  try {
    return registry.parse(JSON.parse(process.env.MCP_CLIENTS || "{}"));
  } catch {
    throw new AppError("invalid_configuration", 503);
  }
}

// Only the public identifier is configurable. The dashboard owns the destination host.
export function chatgptPluginId() {
  const id = process.env.CHATGPT_PLUGIN_ID;
  return id && /^plugin_[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id) ? id : undefined;
}

export function configurationIssues(service: Service = "all", options: { launch?: boolean } = {}) {
  const issues = new Set<string>();
  const check = (name: string, test: () => unknown) => {
    try {
      if (test()) return;
    } catch {
      // URL and validation errors can contain credentials. Only return known variable names.
    }
    issues.add(name);
  };
  const requireValue = (name: string) => check(name, () => process.env[name]?.trim());
  const optional = (name: string, test: (value: string) => unknown) => {
    const value = process.env[name];
    if (value) check(name, () => test(value));
  };
  const flags = [
    "DEMO_ENABLED",
    "S3_FORCE_PATH_STYLE",
    "S3_COPY_ON_VERIFY",
    "TIKTOK_AUDITED",
    "YOUTUBE_NATIVE_SCHEDULE",
    "FACEBOOK_USE_INSTAGRAM_APP",
    "LINKEDIN_PAGES",
    "DISABLE_DELIVERIES",
  ];
  for (const name of flags) {
    const value = process.env[name];
    if (value !== undefined && value !== "true" && value !== "false") issues.add(name);
  }
  check("DEPLOYMENT_MODE", () => ["self-hosted", "cloud"].includes(deploymentMode()));
  check("APP_URL", origin);
  check("DATABASE_URL", () => {
    const url = new URL(process.env.DATABASE_URL || "");
    return (
      ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname &&
      url.pathname.length > 1 &&
      !url.hash
    );
  });
  check("TOKEN_KEYS", keys);
  for (const name of ["S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_REGION", "S3_BUCKET"]) requireValue(name);
  check("S3_ENDPOINT", () => storageEndpoint());
  if (process.env.S3_PUBLIC_ENDPOINT) check("S3_PUBLIC_ENDPOINT", () => storageEndpoint(true));
  optional("DB_POOL_SIZE", (value) => integer(value, 1, 64));
  optional("MAX_UPLOAD_MB", (value) => integer(value, 1, 2048));
  optional("MAX_PENDING_UPLOADS", (value) => integer(value, 1));
  optional("MAX_STORAGE_MB", (value) =>
    integer(value, 0, Math.floor(Number.MAX_SAFE_INTEGER / 1048576)),
  );
  optional("TIKTOK_MODE", (value) => ["direct", "inbox"].includes(value));
  optional("META_GRAPH_VERSION", (value) => /^v[0-9]{2}\.0$/.test(value));
  optional("LINKEDIN_VERSION", (value) => /^20\d{2}(0[1-9]|1[0-2])$/.test(value));
  check("ENGAGEMENT_PROVIDERS", () =>
    engagementNetworks().every((value) => ["instagram", "facebook", "youtube"].includes(value)),
  );
  optional("INSTAGRAM_CONFIG_ID", validConfigId);
  optional("FACEBOOK_CONFIG_ID", () => !!facebookConfigId());
  const shared = process.env.FACEBOOK_USE_INSTAGRAM_APP === "true";
  if (shared) check("FACEBOOK_USE_INSTAGRAM_APP", sharedMetaApp);
  const live = liveNetworks();
  if (new Set(live).size !== live.length) issues.add("LIVE_PROVIDERS");
  if (process.env.TIKTOK_PULL_PREFIX || (cloud() && live.includes("tiktok")))
    check("TIKTOK_PULL_PREFIX", pullPrefix);
  if (cloud()) {
    // Permission to share as a member does not establish a right to automate posts.
    // Keep connection testing possible with deliveries explicitly paused.
    optional("CLOUD_LINKEDIN_SCHEDULING_APPROVED", (value) => value === "true" || value === "false");
    if (live.includes("linkedin") && process.env.DISABLE_DELIVERIES !== "true")
      check(
        "CLOUD_LINKEDIN_SCHEDULING_APPROVED",
        () => process.env.CLOUD_LINKEDIN_SCHEDULING_APPROVED === "true",
      );
    optional("CLOUD_PUBLISH_LEGAL", (value) => value === "true" || value === "false");
    if (service !== "worker" && process.env.CLOUD_PUBLISH_LEGAL === "true")
      check("CLOUD_PUBLISH_LEGAL", legalIdentity);
    optional("CLOUD_REGISTRATION", (value) => value === "open" || value === "closed");
    optional("CLOUD_BILLING_MODE", (value) => ["off", "test", "live"].includes(value));
    optional("CLOUD_PUBLIC_PROVIDERS", (value) =>
      value.split(",").every((item) => approvedNetworks().includes(item.trim())),
    );
    optional("CLOUD_EMAIL", (value) => value === "true" || value === "false");
    for (const [flag, id, secret] of [
      ["CLOUD_GOOGLE", "GOOGLE_LOGIN_CLIENT_ID", "GOOGLE_LOGIN_CLIENT_SECRET"],
      ["CLOUD_APPLE", "APPLE_SERVICES_ID", "APPLE_CLIENT_SECRET"],
    ]) {
      optional(flag, (value) => value === "true" || value === "false");
      if (service !== "worker" && process.env[flag] === "true") {
        requireValue(id);
        requireValue(secret);
      }
    }
    for (const name of [
      "CLOUD_YOUTUBE_DAILY_UPLOADS",
      "CLOUD_TIKTOK_POSTS",
      "CLOUD_TIKTOK_CREATOR_LIMIT",
      "CLOUD_LINKEDIN_MEMBER_POSTS",
      "CLOUD_LINKEDIN_APP_POSTS",
    ])
      optional(name, (value) => integer(value, 1));
    optional("CLOUD_MAIL_DAILY", (value) => integer(value, 1));
    optional("CLOUD_MAIL_MONTHLY", (value) => integer(value, 1));
    if (process.env.CLOUD_EMAIL === "true") {
      check("CLOUD_FROM", () => z.email().safeParse(process.env.CLOUD_FROM).success);
      check("CLOUD_REPLY_TO", () => z.email().safeParse(process.env.CLOUD_REPLY_TO).success);
      if (service !== "web" && process.env.APP_URL?.startsWith("https://"))
        requireValue("RESEND_API_KEY");
    }
    for (const list of ["CLOUD_REVIEWERS", "CLOUD_PILOTS"])
      optional(list, (value) =>
        value.split(",").every((address) => z.email().safeParse(address.trim()).success),
      );
    if (process.env.CLOUD_REVIEWERS)
      check("CLOUD_REVIEW_UNTIL", () =>
        Number.isFinite(Date.parse(process.env.CLOUD_REVIEW_UNTIL ?? "")),
      );
    if (process.env.CLOUD_REGISTRATION === "open" || options.launch) {
      check("APP_URL", () => origin().startsWith("https://"));
      check("DEMO_ENABLED", () => process.env.DEMO_ENABLED === "false");
      check("S3_PUBLIC_ENDPOINT", () => storageEndpoint(true).publicOrigin.startsWith("https://"));
      check("CLOUD_EMAIL", () => process.env.CLOUD_EMAIL === "true");
      check("CLOUD_PUBLIC_PROVIDERS", () => approvedNetworks().length > 0);
      // A deliberate emergency pause closes new sales without locking out
      // existing customers from cancellation, export or withdrawal.
      if (options.launch) check("DISABLE_DELIVERIES", () => process.env.DISABLE_DELIVERIES === "false");
      else requireValue("DISABLE_DELIVERIES");
      if (service !== "worker") {
        check("CLOUD_GOOGLE", () => process.env.CLOUD_GOOGLE === "true");
        check("CLOUD_BILLING_MODE", () => process.env.CLOUD_BILLING_MODE === "live" && billingReady());
        check("CLOUD_PUBLISH_LEGAL", legalIdentity);
        check("PUBLIC_SITE_URL", () => siteOrigins().site.protocol === "https:");
        check("CLOUD_OPERATORS", () =>
          process.env.CLOUD_OPERATORS?.split(",").every(
            (email) => z.email().safeParse(email.trim()).success,
          ),
        );
        check("CLOUD_OPERATOR_TOTP", () =>
          /^[A-Z2-7]{32}$/.test(process.env.CLOUD_OPERATOR_TOTP ?? ""),
        );
        check(
          "GOOGLE_LOGIN_CLIENT_ID",
          () => process.env.GOOGLE_LOGIN_CLIENT_ID !== process.env.YOUTUBE_CLIENT_ID,
        );
        for (const [name, path] of [
          ["PRIVACY_URL", "/privacy"],
          ["TERMS_URL", "/terms"],
          ["DATA_DELETION_URL", "/deletion"],
        ]) {
          check(name, () => process.env[name] === siteOrigins().site.origin + path);
        }
        requireValue("CLIENT_IP_HEADER");
        for (const name of [
          "PRIVACY_URL",
          "TERMS_URL",
          "DATA_DELETION_URL",
          "POLICY_VERSION",
          "CLOUD_LEGAL_NAME",
          "CLOUD_LEGAL_ADDRESS",
          "CLOUD_LEGAL_TAX_ID",
          "GOOGLE_LOGIN_CLIENT_ID",
          "GOOGLE_LOGIN_CLIENT_SECRET",
          "STRIPE_SECRET_KEY",
          "STRIPE_WEBHOOK_SECRET",
          "STRIPE_CREATOR_MONTH",
          "STRIPE_CREATOR_YEAR",
          "STRIPE_PRO_MONTH",
          "STRIPE_PRO_YEAR",
          "STRIPE_AGENCY_MONTH",
          "STRIPE_AGENCY_YEAR",
        ])
          requireValue(name);
      }
    }
  }
  for (const value of live) {
    if (!network.safeParse(value).success) {
      issues.add("LIVE_PROVIDERS");
      continue;
    }
    const prefix = value === "facebook" && shared ? "INSTAGRAM" : value.toUpperCase();
    requireValue(prefix + "_CLIENT_ID");
    requireValue(prefix + "_CLIENT_SECRET");
  }
  if (service !== "web") {
    if (live.length && process.env.DISABLE_DELIVERIES === undefined) issues.add("DISABLE_DELIVERIES");
    check("MAX_LATE_SECONDS", () =>
      integer(process.env.MAX_LATE_SECONDS ?? "3600", 0, Math.floor(Number.MAX_SAFE_INTEGER / 1000)),
    );
    optional("WORKER_CONCURRENCY", (value) => integer(value, 1, 32));
  }
  if (service !== "worker") {
    optional("PUBLIC_SITE_URL", siteOrigins);
    optional("CLIENT_IP_HEADER", (value) => /^[a-z][a-z0-9-]{0,63}$/i.test(value));
    optional("PUBLIC_TIKTOK_INBOX_POLICY", (value) => value === "true" || value === "false");
    optional("PUBLIC_INSTAGRAM_POLICY", (value) => value === "true" || value === "false");
    optional("PUBLIC_FACEBOOK_POLICY", (value) => value === "true" || value === "false");
    const inboxPolicy = process.env.PUBLIC_TIKTOK_INBOX_POLICY === "true";
    if (inboxPolicy && process.env.TIKTOK_MODE === "direct") issues.add("PUBLIC_TIKTOK_INBOX_POLICY");
    if (
      process.env.PUBLIC_YOUTUBE_OPERATOR ||
      process.env.PUBLIC_YOUTUBE_CONTACT ||
      inboxPolicy ||
      process.env.PUBLIC_INSTAGRAM_POLICY === "true" ||
      process.env.PUBLIC_FACEBOOK_POLICY === "true"
    ) {
      requireValue("PUBLIC_SITE_URL");
      if (!publicYouTubeOperator()) {
        issues.add("PUBLIC_YOUTUBE_OPERATOR");
        issues.add("PUBLIC_YOUTUBE_CONTACT");
      }
    }
    optional("BOOTSTRAP_HASH", (value) => /^[a-f0-9]{64}$/.test(value));
    check("MCP_CLIENTS", mcpClients);
    optional("CHATGPT_PLUGIN_ID", chatgptPluginId);
    optional(
      "STORAGE_USD_PER_GB_MONTH",
      (value) => /^\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)),
    );
    for (const name of ["PRIVACY_URL", "TERMS_URL", "DATA_DELETION_URL", "SOURCE_URL"])
      optional(name, publicLink);
    for (const name of ["YOUTUBE_UPLOAD_NOTICE_EN", "YOUTUBE_UPLOAD_NOTICE_ES"])
      optional(name, (value) => value.trim().length > 0 && value.trim().length <= 2000);
    if (live.includes("youtube")) {
      requireValue("PRIVACY_URL");
      requireValue("TERMS_URL");
    }
  }
  return [...issues].sort();
}
