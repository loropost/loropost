import { test, type TestContext } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { nonce } from "../packages/core/security";
import { billingReady, catalog, priceKey } from "../packages/core/cloud/catalog";
import { approvedNetworks } from "../packages/core/cloud/networks";
import {
  chatgptPluginId,
  configurationIssues,
  deliveryWindowMs,
  mcpClients,
} from "../packages/core/runtime";

function isolated(t: TestContext) {
  const saved = process.env;
  t.after(() => {
    process.env = saved;
  });
  process.env = {
    PATH: saved.PATH,
    NODE_ENV: "test",
    APP_URL: "http://127.0.0.1:3410",
    DATABASE_URL: "postgresql://test:password@db:5432/loropost",
    S3_BUCKET: "example",
    S3_ENDPOINT: "http://s3:8333",
    S3_REGION: "us-east-1",
    S3_PUBLIC_ENDPOINT: "http://127.0.0.1:18333",
    S3_ACCESS_KEY: nonce(),
    S3_SECRET_KEY: nonce(),
    TOKEN_KEYS: "1:" + nonce(),
    DEMO_ENABLED: "true",
  };
  return process.env;
}

test("only supported installation modes pass validation", (t) => {
  const env = isolated(t);
  for (const mode of ["self-hosted", "cloud"]) {
    env.DEPLOYMENT_MODE = mode;
    assert.deepEqual(configurationIssues(), []);
  }
  env.DEPLOYMENT_MODE = "hosted";
  assert.deepEqual(configurationIssues(), ["DEPLOYMENT_MODE"]);
});

test("Stripe sandbox keys can never enable live billing or an incomplete catalog", (t) => {
  const env = isolated(t);
  env.DEPLOYMENT_MODE = "cloud";
  env.STRIPE_WEBHOOK_SECRET = "whsec_" + nonce();
  for (const { plan, cadence } of catalog()) env[priceKey(plan, cadence)] = "price_" + plan + cadence;
  for (const prefix of ["sk_test_", "rk_test_", "rkcs_test_"]) {
    env.STRIPE_SECRET_KEY = prefix + nonce();
    env.CLOUD_BILLING_MODE = "test";
    assert.equal(billingReady(), true);
    for (const other of ["off", "live", ""]) {
      env.CLOUD_BILLING_MODE = other;
      assert.equal(billingReady(), false);
    }
  }
  env.CLOUD_BILLING_MODE = "test";
  for (const invalid of ["rkcs_test_", "rkcs_live_X", "pk_test_X", "sk_live_X", "rk_test_X\n"]) {
    env.STRIPE_SECRET_KEY = invalid;
    assert.equal(billingReady(), false);
  }
  env.STRIPE_SECRET_KEY = "rkcs_test_" + nonce();
  for (const malformed of ["whsec_", "whsec_ ", "whsec_a\nb"]) {
    env.STRIPE_WEBHOOK_SECRET = malformed;
    assert.equal(billingReady(), false);
  }
  env.STRIPE_WEBHOOK_SECRET = "whsec_" + nonce();
  delete env.STRIPE_CREATOR_MONTH;
  assert.equal(billingReady(), false);
});

test("Cloud LinkedIn access and scheduled publishing have separate permissions", (t) => {
  const env = isolated(t);
  Object.assign(env, {
    DEPLOYMENT_MODE: "cloud",
    DEMO_ENABLED: "false",
    LIVE_PROVIDERS: "linkedin",
    LINKEDIN_CLIENT_ID: "client",
    LINKEDIN_CLIENT_SECRET: nonce(),
    DISABLE_DELIVERIES: "true",
  });
  assert.deepEqual(configurationIssues("worker"), []);
  env.CLOUD_PUBLIC_PROVIDERS = "linkedin";
  assert.deepEqual(approvedNetworks(), []);
  assert.deepEqual(configurationIssues("web"), ["CLOUD_PUBLIC_PROVIDERS"]);
  env.DISABLE_DELIVERIES = "false";
  for (const service of ["web", "worker"] as const)
    assert.deepEqual(configurationIssues(service), [
      "CLOUD_LINKEDIN_SCHEDULING_APPROVED",
      "CLOUD_PUBLIC_PROVIDERS",
    ]);
  env.CLOUD_LINKEDIN_SCHEDULING_APPROVED = "true";
  assert.deepEqual(configurationIssues("worker"), []);
  assert.deepEqual(approvedNetworks(), ["linkedin"]);
  env.DEPLOYMENT_MODE = "self-hosted";
  delete env.CLOUD_LINKEDIN_SCHEDULING_APPROVED;
  assert.deepEqual(configurationIssues("worker"), []);
});

test("the public site needs its own canonical hostname and a secure origin", (t) => {
  const env = isolated(t);
  for (const value of [
    "http://127.0.0.1:3411",
    "https://127.0.0.1",
    "http://example.org",
    "https://example.org/path",
    "https://user@example.org",
    "https://example.org.",
    "https://example.org?x=1",
    "invalid",
  ]) {
    env.PUBLIC_SITE_URL = value;
    assert.deepEqual(configurationIssues("web"), ["PUBLIC_SITE_URL"]);
    assert.deepEqual(configurationIssues("worker"), []);
  }
  env.PUBLIC_SITE_URL = "http://localhost:3410";
  assert.deepEqual(configurationIssues(), []);
  env.APP_URL = "https://app.example.org";
  env.PUBLIC_SITE_URL = "https://example.org";
  assert.deepEqual(configurationIssues(), []);
});

test("offline defaults allow a simulation and require explicit delivery settings when going live", (t) => {
  const env = isolated(t);
  assert.deepEqual(configurationIssues(), []);
  assert.equal(deliveryWindowMs(), 3600000);
  env.LIVE_PROVIDERS = "youtube";
  assert.equal(deliveryWindowMs(), null);
  assert.deepEqual(configurationIssues(), [
    "DISABLE_DELIVERIES",
    "PRIVACY_URL",
    "TERMS_URL",
    "YOUTUBE_CLIENT_ID",
    "YOUTUBE_CLIENT_SECRET",
  ]);
  Object.assign(env, {
    DISABLE_DELIVERIES: "true",
    YOUTUBE_CLIENT_ID: nonce(),
    YOUTUBE_CLIENT_SECRET: nonce(),
  });
  assert.deepEqual(configurationIssues("worker"), []);
  assert.deepEqual(configurationIssues("web"), ["PRIVACY_URL", "TERMS_URL"]);
  assert.equal(deliveryWindowMs(), null);
  env.DISABLE_DELIVERIES = "false";
  env.MAX_LATE_SECONDS = "15";
  assert.equal(deliveryWindowMs(), 15000);
  env.MAX_LATE_SECONDS = "0";
  assert.equal(deliveryWindowMs(), 0);
  for (const value of ["", "-2", "Infinity", "4s", "0.1", "1e5", "9007199254740991"]) {
    env.MAX_LATE_SECONDS = value;
    assert.equal(deliveryWindowMs(), null);
    assert.deepEqual(configurationIssues("worker"), ["MAX_LATE_SECONDS"]);
  }
});

test("doctor only identifies known settings, including malformed URL and key material", (t) => {
  const env = isolated(t);
  const privateValue = nonce();
  Object.assign(env, {
    DATABASE_URL: "https://owner:" + privateValue + "@db",
    TOKEN_KEYS: "1:" + privateValue + "::",
    S3_PUBLIC_ENDPOINT: "https://" + privateValue + "@media.example.invalid",
    BOOTSTRAP_HASH: privateValue,
    LIVE_PROVIDERS: privateValue,
    MCP_CLIENTS: "bad-" + privateValue,
    DISABLE_DELIVERIES: "True",
  });
  const expected = [
    "BOOTSTRAP_HASH",
    "DATABASE_URL",
    "DISABLE_DELIVERIES",
    "LIVE_PROVIDERS",
    "MCP_CLIENTS",
    "S3_PUBLIC_ENDPOINT",
    "TOKEN_KEYS",
  ];
  assert.deepEqual(configurationIssues(), expected);
  const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/doctor.ts"], {
    env,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), "Invalid or missing settings: " + expected.join(", "));
  assert(!result.stderr.includes(privateValue));
});

test("the optional ChatGPT listing accepts only a plugin ID on Web", (t) => {
  const env = isolated(t);
  assert.equal(chatgptPluginId(), undefined);
  env.CHATGPT_PLUGIN_ID = "plugin_asdk_app_example";
  assert.equal(chatgptPluginId(), "plugin_asdk_app_example");
  assert.deepEqual(configurationIssues("web"), []);
  for (const id of [
    "https://chatgpt.com/plugins",
    "plugin_",
    "plugin_x?key=1",
    "plugin_x/..",
    "plugin_x#settings",
    "plugin_x%2fy",
  ]) {
    env.CHATGPT_PLUGIN_ID = id;
    assert.equal(chatgptPluginId(), undefined);
    assert.deepEqual(configurationIssues("web"), ["CHATGPT_PLUGIN_ID"]);
    assert.deepEqual(configurationIssues("worker"), []);
  }
});

test("MCP rejects unsafe callback registrations consistently", (t) => {
  const env = isolated(t);
  for (const callback of [
    "https://client.example.invalid/callback",
    "http://[::1]:4000/callback",
    "http://127.0.0.1:4000/",
  ]) {
    env.MCP_CLIENTS = JSON.stringify({ client: [callback] });
    assert.deepEqual(mcpClients(), { client: [callback] });
  }
  for (const callback of [
    "http://client.example.invalid",
    "https://foo@studio.example.invalid/",
    "https://host.example.invalid/#",
    "file:///etc",
    "javascript:void(0)",
  ]) {
    env.MCP_CLIENTS = JSON.stringify({ client: [callback] });
    assert.deepEqual(configurationIssues("web"), ["MCP_CLIENTS"]);
    assert.throws(mcpClients);
  }
});

test("configuration checks reject unsafe resource limits and detect wrong service settings", (t) => {
  const env = isolated(t);
  Object.assign(env, {
    DB_POOL_SIZE: "65",
    WORKER_CONCURRENCY: "0",
    MAX_PENDING_UPLOADS: "-1",
    MAX_UPLOAD_MB: "4096",
    MAX_STORAGE_MB: "1.25",
    S3_COPY_ON_VERIFY: "yes",
    TIKTOK_MODE: "automatic",
    SOURCE_URL: "http://bad.example.invalid",
    CLIENT_IP_HEADER: "x-real-ip: 203.0.113.7",
  });
  assert.deepEqual(configurationIssues(), [
    "CLIENT_IP_HEADER",
    "DB_POOL_SIZE",
    "MAX_PENDING_UPLOADS",
    "MAX_STORAGE_MB",
    "MAX_UPLOAD_MB",
    "S3_COPY_ON_VERIFY",
    "SOURCE_URL",
    "TIKTOK_MODE",
    "WORKER_CONCURRENCY",
  ]);
});

test("shared Meta credentials require distinct Instagram and Page configurations", (t) => {
  const env = isolated(t);
  Object.assign(env, {
    LIVE_PROVIDERS: "facebook,instagram",
    INSTAGRAM_CLIENT_ID: "1234567",
    INSTAGRAM_CLIENT_SECRET: nonce(),
    INSTAGRAM_CONFIG_ID: "12345678",
    FACEBOOK_USE_INSTAGRAM_APP: "true",
    FACEBOOK_CONFIG_ID: "87654321",
    DISABLE_DELIVERIES: "true",
  });
  assert.deepEqual(configurationIssues(), []);
  env.FACEBOOK_CLIENT_SECRET = nonce();
  assert.deepEqual(configurationIssues(), ["FACEBOOK_USE_INSTAGRAM_APP"]);
  delete env.FACEBOOK_CLIENT_SECRET;
  env.FACEBOOK_CONFIG_ID = env.INSTAGRAM_CONFIG_ID;
  assert(configurationIssues().includes("FACEBOOK_CONFIG_ID"));
  delete env.FACEBOOK_CONFIG_ID;
  assert.deepEqual(configurationIssues(), ["FACEBOOK_USE_INSTAGRAM_APP"]);
  env.FACEBOOK_USE_INSTAGRAM_APP = "false";
  assert.deepEqual(configurationIssues(), ["FACEBOOK_CLIENT_ID", "FACEBOOK_CLIENT_SECRET"]);
  env.FACEBOOK_CONFIG_ID = "invalid";
  assert(configurationIssues().includes("FACEBOOK_CONFIG_ID"));
});

test("a Cloud launch preflight is strict without blocking account controls during an emergency pause", (t) => {
  const env = isolated(t);
  Object.assign(env, {
    APP_URL: "https://studio.example.org",
    PUBLIC_SITE_URL: "https://example.org",
    TERMS_URL: "https://example.org/terms",
    PRIVACY_URL: "https://example.org/privacy",
    DATA_DELETION_URL: "https://example.org/deletion",
    POLICY_VERSION: "1",
    CLOUD_REGISTRATION: "open",
    S3_PUBLIC_ENDPOINT: "https://objects.example.org",
    CLOUD_EMAIL: "true",
    CLOUD_FROM: "team@example.org",
    CLOUD_REPLY_TO: "help@example.org",
    CLOUD_OPERATORS: "owner@example.org",
    CLOUD_OPERATOR_TOTP: "A".repeat(32),
    CLOUD_GOOGLE: "true",
    GOOGLE_LOGIN_CLIENT_ID: "signin",
    GOOGLE_LOGIN_CLIENT_SECRET: nonce(),
    CLIENT_IP_HEADER: "x-real-ip",
    DEPLOYMENT_MODE: "cloud",
    DEMO_ENABLED: "false",
    LIVE_PROVIDERS: "youtube",
    CLOUD_PUBLIC_PROVIDERS: "youtube",
    YOUTUBE_CLIENT_ID: "publish",
    YOUTUBE_CLIENT_SECRET: nonce(),
    DISABLE_DELIVERIES: "true",
    CLOUD_BILLING_MODE: "live",
    CLOUD_PUBLISH_LEGAL: "true",
    CLOUD_LEGAL_NAME: "Sample",
    CLOUD_LEGAL_ADDRESS: "Sample",
    CLOUD_LEGAL_TAX_ID: "Sample",
    STRIPE_SECRET_KEY: "sk_live_" + nonce(),
    STRIPE_WEBHOOK_SECRET: "whsec_" + nonce(),
    STRIPE_CREATOR_MONTH: "price_am",
    STRIPE_CREATOR_YEAR: "price_ay",
    STRIPE_PRO_MONTH: "price_bm",
    STRIPE_PRO_YEAR: "price_by",
    STRIPE_AGENCY_MONTH: "price_cm",
    STRIPE_AGENCY_YEAR: "price_cy",
  });
  const preflight = () => configurationIssues("web", { launch: true });
  assert.deepEqual(configurationIssues("web"), []);
  assert.deepEqual(preflight(), ["DISABLE_DELIVERIES"]);
  env.DISABLE_DELIVERIES = "false";
  assert.deepEqual(preflight(), []);
  env.S3_PUBLIC_ENDPOINT = "http://127.0.0.1:18333";
  assert.deepEqual(preflight(), ["S3_PUBLIC_ENDPOINT"]);
  env.S3_PUBLIC_ENDPOINT = "https://objects.example.org";
  env.CLOUD_EMAIL = "false";
  assert.deepEqual(configurationIssues("worker", { launch: true }), ["CLOUD_EMAIL"]);
  env.CLOUD_EMAIL = "true";
  assert.deepEqual(configurationIssues("worker", { launch: true }), ["RESEND_API_KEY"]);
  env.GOOGLE_LOGIN_CLIENT_ID = env.YOUTUBE_CLIENT_ID;
  env.STRIPE_SECRET_KEY = "sk_test_" + nonce();
  env.PRIVACY_URL = "https://other.example.org/privacy";
  delete env.CLOUD_OPERATOR_TOTP;
  assert.deepEqual(preflight(), [
    "CLOUD_BILLING_MODE",
    "CLOUD_OPERATOR_TOTP",
    "GOOGLE_LOGIN_CLIENT_ID",
    "PRIVACY_URL",
  ]);
});

test("worker cadence honors long intervals, retries failures and drains ready batches without extra waits", async (t) => {
  const { createTicker } = await import("../apps/worker/tick");
  t.mock.method(Math, "random", () => 0);
  const warnings = t.mock.method(console, "error", () => {});
  for (const [interval, firstRetry, secondRetry] of [
    [1000, 2000, 4000],
    [12000, 24000, 48000],
    [60000, 60000, 60000],
    [300000, 60000, 120000],
    [3600000, 60000, 120000],
  ]) {
    const stop = new AbortController();
    let elapsed = 0;
    const times: number[] = [];
    const tick = createTicker(stop.signal, async (ms) => {
      elapsed += ms;
      if (times.length === 6) stop.abort();
    });
    await tick(
      "probe",
      async () => {
        times.push(elapsed);
        if (times.length === 2 || times.length === 3) throw new Error("offline");
        return times.length === 4;
      },
      interval,
      true,
    );
    const afterFailure = 2 * interval + firstRetry + secondRetry;
    assert.deepEqual(times, [
      interval,
      interval * 2,
      interval * 2 + firstRetry,
      afterFailure,
      afterFailure,
      afterFailure + interval,
    ]);
    assert.equal(elapsed, afterFailure + 2 * interval);
  }
  assert.equal(warnings.mock.callCount(), 10);
  const stop = new AbortController();
  const tick = createTicker(stop.signal);
  let calls = 0;
  await tick(
    "exit",
    async () => {
      calls++;
      stop.abort();
      return false;
    },
    3600000,
  );
  assert.equal(calls, 1);
});

test("pilot enrollment is an exact address exception only for a closed, unpaid and paused Cloud", async (t) => {
  const env = isolated(t);
  const { pilot, operator } = await import("../packages/core/cloud/workspaces");
  const email = "pilot@example.org";
  Object.assign(env, {
    DEPLOYMENT_MODE: "cloud",
    CLOUD_REGISTRATION: "closed",
    DISABLE_DELIVERIES: "true",
    CLOUD_BILLING_MODE: "off",
    CLOUD_PILOTS: "  Pilot@example.org ",
  });
  assert(pilot(email));
  assert(!operator(email));
  assert(!pilot("pilot+other@example.org"));
  assert(!pilot("outsider@example.org"));
  for (const [key, value] of [
    ["DEPLOYMENT_MODE", "self-hosted"],
    ["CLOUD_REGISTRATION", "open"],
    ["DISABLE_DELIVERIES", "false"],
    ["CLOUD_BILLING_MODE", "live"],
    ["CLOUD_BILLING_MODE", "test"],
  ]) {
    const original = env[key];
    env[key] = value;
    assert(!pilot(email));
    delete env[key];
    assert(!pilot(email));
    env[key] = original;
  }
  env.CLOUD_PILOTS = "*@,invalid";
  assert(configurationIssues("web").includes("CLOUD_PILOTS"));
});
