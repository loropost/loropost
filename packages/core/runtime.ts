import { z } from "zod";
import { sharedMetaApp, validConfigId, facebookConfigId } from "./meta-config";
import { network } from "../contracts/index";
import { AppError, engagementNetworks, keys, liveNetworks, origin } from "./security";
import { deploymentMode } from "./deployment";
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

export function configurationIssues(service: Service = "all") {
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
