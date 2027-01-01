import { spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import { once } from "node:events";
import pg from "pg";
import { S3Client, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { mkdirSync } from "node:fs";
// A separate port per run lets independent spec files share the machine.
const port = process.env.TEST_PORT || "3411";
export const root = "http://127.0.0.1:" + port;
import { expect, type Page } from "@playwright/test";
import { unseal } from "../../packages/core/security";
import { secret, testDatabase, testImageTag } from "../database";
export { secret };
export async function cloudHeaders(page: Page) {
  const view = await page.locator('meta[name="loropost-view"]').getAttribute("content");
  if (!view) throw Error("Missing Cloud browser context");
  return { Origin: root, "X-LoroPost-View": view };
}
export async function standalone(
  withPolicies = false,
  withSite = false,
  options: {
    mode?: "self-hosted" | "cloud";
    chatgptPluginId?: string;
    localYouTube?: boolean;
    localTikTok?: boolean;
    directTikTok?: boolean;
    localFacebook?: boolean;
    localInstagram?: boolean;
    publicYouTubePolicies?: boolean;
    publicTikTokInboxPolicy?: boolean;
    publicInstagramPolicy?: boolean;
    publicFacebookPolicy?: boolean;
  } = {},
) {
  const test = await testDatabase(options.mode);
  const { database, endpoint } = test;
  const db = new pg.Pool({ connectionString: database.href });
  const setupCode = secret();
  const policies =
    withPolicies || options.localYouTube
      ? {
          PRIVACY_URL: "https://studio.example.invalid/privacy",
          TERMS_URL: "https://studio.example.invalid/terms",
          DATA_DELETION_URL: "https://studio.example.invalid/remove",
        }
      : {};
  // Disposable credentials let the browser test exercise the local OAuth start
  // endpoint. The browser never follows the provider URL or receives a grant.
  const live = [
    options.localYouTube && "youtube",
    options.localTikTok && "tiktok",
    options.localInstagram && "instagram",
    options.localFacebook && "facebook",
  ].filter(Boolean);
  const providers = {
    ...(options.directTikTok ? { TIKTOK_MODE: "direct" } : {}),
    ...(options.mode === "cloud" && options.localTikTok
      ? { TIKTOK_PULL_PREFIX: "https://media.example.invalid/" }
      : {}),
    LIVE_PROVIDERS: live.join(","),
    ...(live.length ? { DISABLE_DELIVERIES: "true" } : {}),
    ...(options.localYouTube
      ? { YOUTUBE_CLIENT_ID: "local-only.example.invalid", YOUTUBE_CLIENT_SECRET: secret() }
      : {}),
    ...(options.localTikTok
      ? { TIKTOK_CLIENT_ID: "local-tiktok", TIKTOK_CLIENT_SECRET: secret() }
      : {}),
    ...(options.localFacebook
      ? {
          FACEBOOK_CLIENT_ID: "567898765",
          FACEBOOK_CLIENT_SECRET: secret(),
          FACEBOOK_CONFIG_ID: "56789000",
        }
      : {}),
    ...(options.localInstagram
      ? {
          INSTAGRAM_CLIENT_ID: "12345678",
          INSTAGRAM_CLIENT_SECRET: secret(),
          INSTAGRAM_CONFIG_ID: "87654321",
        }
      : {}),
  };
  const publicPolicies = {
    PUBLIC_YOUTUBE_OPERATOR: options.publicYouTubePolicies ? "Studio & Team" : "",
    PUBLIC_YOUTUBE_CONTACT: options.publicYouTubePolicies ? "contact@example.invalid" : "",
    PUBLIC_TIKTOK_INBOX_POLICY: options.publicTikTokInboxPolicy ? "true" : "false",
    PUBLIC_FACEBOOK_POLICY: options.publicFacebookPolicy ? "true" : "false",
    PUBLIC_INSTAGRAM_POLICY: options.publicInstagramPolicy ? "true" : "false",
  };
  const hosted =
    options.mode === "cloud"
      ? {
          CLOUD_EMAIL: "true",
          CLOUD_REGISTRATION: "closed",
          CLOUD_OPERATORS: "owner@example.org",
          CLOUD_FROM: "test@example.org",
          CLOUD_REPLY_TO: "help@example.org",
          CLOUD_APPLE: "false",
          CLOUD_BILLING_MODE: "test",
          STRIPE_SECRET_KEY: "sk_test_" + secret(),
          STRIPE_WEBHOOK_SECRET: "whsec_" + secret(),
          STRIPE_CREATOR_MONTH: "price_cam",
          STRIPE_CREATOR_YEAR: "price_cay",
          STRIPE_PRO_MONTH: "price_pam",
          STRIPE_PRO_YEAR: "price_pay",
          STRIPE_AGENCY_MONTH: "price_aam",
          STRIPE_AGENCY_YEAR: "price_aay",
          STRIPE_RECOVERY_COUPON: "test80",
        }
      : {};
  const env = {
    ...hosted,
    ...test.env,
    ...publicPolicies,
    ...policies,
    NODE_ENV: "production" as const,
    NEXT_TELEMETRY_DISABLED: "1",
    DEPLOYMENT_MODE: options.mode ?? "self-hosted",
    PUBLIC_SITE_URL: withSite ? "http://localhost:" + port : "",
    APP_URL: root,
    DATABASE_URL: database.href,
    TOKEN_KEYS: "1:" + secret(),
    BOOTSTRAP_HASH: createHash("sha256").update(setupCode).digest("hex"),
    DEMO_ENABLED: "true",
    ...providers,
    MCP_CLIENTS: JSON.stringify({ studio: ["http://127.0.0.1:4137/callback"] }),
    CHATGPT_PLUGIN_ID: options.chatgptPluginId ?? "",
  };
  mkdirSync(".local", { mode: 0o700, recursive: true });
  let worker: ChildProcess | undefined, web: ChildProcess | undefined;
  const docker = process.env.TEST_DOCKER === "1";
  function start(service: "worker" | "web") {
    const stdio = ["ignore", "ignore", "inherit"] as ["ignore", "ignore", "inherit"];
    if (!docker)
      return spawn(
        process.execPath,
        service === "web"
          ? ["node_modules/next/dist/bin/next", "start", "apps/web", "-H", "127.0.0.1", "-p", port]
          : ["--import", "tsx", "apps/worker/main.ts"],
        { env, stdio },
      );
    const url = new URL(database);
    url.hostname = "db";
    url.port = "5432";
    const variables = {
      ...hosted,
      ...publicPolicies,
      ...policies,
      DATABASE_URL: url.href,
      DEPLOYMENT_MODE: env.DEPLOYMENT_MODE,
      PUBLIC_SITE_URL: env.PUBLIC_SITE_URL,
      APP_URL: root,
      MCP_CLIENTS: env.MCP_CLIENTS,
      CHATGPT_PLUGIN_ID: env.CHATGPT_PLUGIN_ID,
      TOKEN_KEYS: env.TOKEN_KEYS,
      BOOTSTRAP_HASH: env.BOOTSTRAP_HASH,
      DEMO_ENABLED: "true",
      ...providers,
      S3_ENDPOINT: "http://s3:8333",
      S3_PUBLIC_ENDPOINT: endpoint.origin,
      S3_BUCKET: process.env.S3_BUCKET,
      S3_REGION: process.env.S3_REGION,
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY,
      S3_SECRET_KEY: process.env.S3_SECRET_KEY,
    };
    return spawn(
      "docker",
      [
        "run",
        "--rm",
        "--init",
        "--pull=never",
        "--read-only",
        "--security-opt=no-new-privileges",
        "--cap-drop=ALL",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,nodev,size=1152m,mode=1777",
        "--network",
        "loropost_default",
        "--name",
        test.name + "_" + service,
        ...(service === "web" ? ["-p", `127.0.0.1:${port}:3410`] : []),
        ...Object.keys(variables).flatMap((name) => ["--env", name]),
        "loropost-" + service + ":" + testImageTag(),
      ],
      { env: { ...process.env, ...variables }, stdio },
    );
  }
  const startWorker = async () => {
    worker = start("worker");
    for (let attempt = 0; attempt < 80; attempt++) {
      if (worker.exitCode !== null) throw new Error("Worker startup failed");
      if ((await db.query("SELECT 1 FROM worker_heartbeats")).rowCount) return;
      await delay(150);
    }
    throw new Error("Worker not ready");
  };
  async function stop(child?: ChildProcess) {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const done = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 7000);
    try {
      await done;
    } finally {
      clearTimeout(timer);
    }
  }
  const stopWorker = async () => stop(worker);
  async function close() {
    await stopWorker();
    await stop(web);
    const s3 = new S3Client({
      endpoint: endpoint.origin,
      region: process.env.S3_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY!,
        secretAccessKey: process.env.S3_SECRET_KEY!,
      },
    });
    const rows = (
      await db
        .query("SELECT workspace_id,id,object_key,preview_key FROM media_assets")
        .catch(() => ({ rows: [] }))
    ).rows;
    for (const row of rows)
      for (const Key of [
        row.object_key,
        row.preview_key,
        `incoming/${row.workspace_id}/${row.id}`,
      ].filter(Boolean)) {
        await s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key })).catch(() => {});
      }
    s3.destroy();
    await db.end();
    await test.close();
  }
  try {
    web = start("web");
    const deadline = Date.now() + 20000;
    let ready = false;
    while (Date.now() < deadline) {
      if (web.exitCode !== null || web.signalCode) throw new Error("Server startup failed");
      ready = await fetch(root + "/api/health", {
        redirect: "error",
        signal: AbortSignal.timeout(1500),
      })
        .then(async (res) => {
          await res.body?.cancel().catch(() => {});
          return res.ok;
        })
        .catch(() => false);
      if (ready) break;
      await delay(150);
    }
    if (!ready) throw new Error("Web health check failed");
    await startWorker();
    async function signInCloud(page: Page) {
      await page.goto("/");
      await page.locator("input[name=acceptedPolicy]").check();
      await page.getByRole("textbox").fill("owner@example.org");
      await page.getByRole("button", { name: "Email me a link" }).click();
      await expect(page.getByRole("heading", { name: "Check your inbox" })).toBeVisible();
      const message = (
        await db.query(
          "SELECT id,message FROM cloud_mail WHERE purpose='signin' ORDER BY expires_at DESC LIMIT 1",
        )
      ).rows[0];
      const saved = process.env.TOKEN_KEYS;
      let url: string | undefined;
      try {
        process.env.TOKEN_KEYS = env.TOKEN_KEYS;
        url = unseal<{ text: string }>(message.message, "mail:" + message.id).text.split("\n")[2];
      } finally {
        if (saved === undefined) delete process.env.TOKEN_KEYS;
        else process.env.TOKEN_KEYS = saved;
      }
      if (!url.startsWith(root + "/#verify=")) throw new Error("Missing test link");
      await page.goto("about:blank");
      await page.goto(url);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Confirm sign-in" })).toHaveCount(0);
    }
    return { setupCode, db, startWorker, stopWorker, close, env, signInCloud };
  } catch (error) {
    await close();
    throw error;
  }
}
