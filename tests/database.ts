import pg from "pg";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";

export const secret = () => randomBytes(32).toString("base64url");
export function localServices() {
  const database = new URL(process.env.DATABASE_URL || "");
  const endpoint = new URL(process.env.S3_ENDPOINT || "");
  const external = new URL(process.env.S3_PUBLIC_ENDPOINT || endpoint.href);
  if (
    ![database, endpoint, external].every((url) => ["127.0.0.1", "localhost"].includes(url.hostname)) ||
    database.pathname !== "/loropost" ||
    database.search ||
    database.port !== "55438" ||
    endpoint.origin !== external.origin ||
    endpoint.port !== "18333" ||
    process.env.S3_BUCKET !== "loropost" ||
    process.env.LIVE_PROVIDERS ||
    process.env.DEMO_ENABLED !== "true"
  )
    throw new Error("Tests require the local demo services from pnpm local and pnpm services");
  return { database, endpoint };
}

export function testImageTag() {
  const tag =
    process.env.LOROPOST_TEST_TAG ??
    (process.env.TEST_RAILWAY_IMAGES === "1" ? "railway-check" : "local");
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(tag)) throw new Error("Invalid local image tag");
  return tag;
}
export async function testDatabase(mode: "cloud" | "self-hosted" = "self-hosted") {
  const { database, endpoint } = localServices();
  const name = "loropost_test_" + randomBytes(8).toString("hex");
  const admin = new pg.Client({ connectionString: database.href });
  await admin.connect();
  let created = false;
  const close = async () => {
    try {
      if (created) {
        // The pool can finish closing before Postgres has released its last socket.
        // Let those sessions drain before forcing cleanup of a stuck test.
        const drop = "DROP DATABASE " + name;
        try {
          await admin.query(drop);
        } catch (error) {
          if (!(error instanceof pg.DatabaseError) || error.code !== "55006") throw error;
          await admin.query(drop + " WITH (FORCE)");
        }
      }
    } finally {
      await admin.end();
    }
  };
  try {
    await admin.query("CREATE DATABASE " + name);
    created = true;
    database.pathname = "/" + name;
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      DATABASE_URL: database.href,
      DEMO_ENABLED: "true",
      DISABLE_DELIVERIES: "false",
      MAX_LATE_SECONDS: "3600",
      LIVE_PROVIDERS: "",
      DEPLOYMENT_MODE: mode,
      PUBLIC_SITE_URL: "",
      INSTAGRAM_CONFIG_ID: "",
      FACEBOOK_CONFIG_ID: "",
      FACEBOOK_USE_INSTAGRAM_APP: "false",
      PUBLIC_FACEBOOK_POLICY: "false",
      PUBLIC_INSTAGRAM_POLICY: "false",
      PUBLIC_TIKTOK_INBOX_POLICY: "false",
      PRIVACY_URL: "",
      TERMS_URL: "",
      DATA_DELETION_URL: "",
      POLICY_VERSION: "",
      YOUTUBE_UPLOAD_NOTICE_EN: "",
      YOUTUBE_UPLOAD_NOTICE_ES: "",
      NEXT_TELEMETRY_DISABLED: "1",
      TOKEN_KEYS: "1:" + secret(),
      BOOTSTRAP_HASH: "",
      S3_FORCE_PATH_STYLE: "true",
      TIKTOK_MODE: "inbox",
      TIKTOK_PULL_PREFIX: "",
      TIKTOK_AUDITED: "false",
      YOUTUBE_NATIVE_SCHEDULE: "false",
      ENGAGEMENT_PROVIDERS: "",
      LINKEDIN_PAGES: "false",
      LINKEDIN_VERSION: "",
    };
    for (const key of Object.keys(env)) {
      if (/^(CLOUD_|RESEND_|STRIPE_|GOOGLE_LOGIN_|APPLE_|TIKTOK_MEDIA_)/.test(key)) delete env[key];
      if (/^(FACEBOOK|INSTAGRAM|YOUTUBE|TIKTOK|LINKEDIN)_CLIENT_/.test(key)) delete env[key];
    }
    execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], { env });
    return { env, endpoint, name, database, close };
  } catch (error) {
    await close();
    throw error;
  }
}
