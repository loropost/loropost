import { test, after } from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { closeDb, first, pool } from "../../packages/db/index";
import {
  authenticate,
  grant,
  hashPassword,
  nonce,
  seal,
  signIn,
  verifyPassword,
} from "../../packages/core/security";
import { manageFactor } from "../../packages/core/factors";
import { execute } from "../../packages/core/operations";
import { drain } from "../../apps/worker/queue";
import { fixture, localOnly } from "./fixture";
after(closeDb);

const entry = ["--import", "tsx", "scripts/owner-reset-password.ts"];
// Exercise both real operator entry points, never an externally supplied database or image.
function prompt(answers: (string | null)[], expected: string) {
  localOnly();
  const env = { ...process.env };
  let command = ["pnpm", "owner:reset-password"];
  if (env.TEST_DOCKER === "1") {
    const url = new URL(env.DATABASE_URL!);
    url.hostname = "db";
    url.port = "5432";
    env.DATABASE_URL = url.href;
    const tag = env.TEST_RAILWAY_IMAGES === "1" ? "railway-check" : "local";
    command = [
      "docker",
      "run",
      "--rm",
      "-it",
      "--pull=never",
      "--read-only",
      "--tmpfs",
      "/tmp:rw,noexec,nosuid,nodev",
      "--network",
      "loropost_default",
      "-e",
      "DATABASE_URL",
      "loropost-worker:" + tag,
      "node",
      ...entry,
    ];
  }
  const child = spawnSync("python3", ["tests/terminal.py", ...command], {
    env,
    input: JSON.stringify(answers),
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(
    child.stdout.trim(),
    expected,
    child.stderr.slice(-380) || "Unexpected CLI outcome: " + child.stdout.trim(),
  );
  assert.equal(child.status, expected === "Owner password reset." ? 0 : 1);
}

test("administrative reset requires a hidden terminal and never creates an owner", () => {
  localOnly();
  const password = nonce();
  const child = spawnSync(process.execPath, entry, { input: password + "\n", encoding: "utf8" });
  assert.equal(child.status, 1);
  assert.equal(child.stdout, "");
  assert.match(child.stderr, /private interactive terminal/);
  assert(!child.stderr.includes(password));
  prompt([password, password], "No installation owner.");
  prompt([null], "Cancelled.");
  prompt([password, nonce()], "Passwords do not match.");
  prompt(["short"], "Invalid password.");
  prompt(["a".repeat(257)], "Invalid password.");
});

test("server reset targets only the owner, keeps two-factor credentials, keys and scheduled deliveries", async (t) => {
  const context = await fixture(),
    other = await fixture();
  const { actor, brandId, workspaceId } = context;
  const { userId, email } = actor;
  const db = pool();
  t.after(async () => {
    await db.query("DELETE FROM installation WHERE owner_id=$1", [userId]);
    await context.dispose();
    await other.dispose();
  });
  const password = nonce(),
    replacement = "á 🦜 " + nonce() + " $!";
  await db.query("UPDATE users SET password_hash=$1 WHERE id=$2", [
    await hashPassword(password),
    userId,
  ]);
  await db.query("INSERT INTO installation(owner_id) VALUES($1)", [userId]);
  const timestamp = Date.now();
  t.mock.method(Date, "now", () => timestamp);
  const start = await manageFactor(actor, { action: "start", password });
  assert("secret" in start.data);
  const factor = new TOTP({ secret: Secret.fromBase32(start.data.secret!) });
  const enabled = await manageFactor(actor, {
    action: "confirm",
    pending: start.data.pending,
    code: factor.generate({ timestamp: timestamp - 30000 }),
  });
  assert("token" in enabled && "codes" in enabled.data && enabled.data.codes);
  const owner = await authenticate(enabled.token, "web");
  const second = await grant(db, owner, {
    kind: "session",
    label: "Other browser",
    audience: "web",
    scopes: ["read", "admin"],
    seconds: 600,
  });
  const api = await grant(db, owner, {
    kind: "token",
    label: "Keep key",
    audience: "api",
    scopes: ["read"],
    seconds: 600,
  });
  const mcp = await grant(db, owner, {
    kind: "token",
    label: "Keep MCP",
    audience: "mcp",
    scopes: ["read"],
    seconds: 600,
  });
  await db.query(
    "INSERT INTO auth_flows(digest,workspace_id,user_id,purpose,data,expires_at) VALUES($1,$2,$3,'authorization','{}',now()+interval '1 minute')",
    [nonce(), workspaceId, userId],
  );
  const accountId = await context.addAccount();
  const grantId = randomUUID();
  const credentials = seal({ accessToken: nonce() }, "grant:" + grantId);
  await db.query(
    "INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes) VALUES($1,$2,$3,'instagram',$4,$5,'{}')",
    [grantId, workspaceId, brandId, nonce(), credentials],
  );
  await db.query("UPDATE social_accounts SET grant_id=$1 WHERE id=$2", [grantId, accountId]);
  const draft = await execute(owner, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Owner test", targets: [{ accountId }] },
  });
  const key = { brandId, postId: draft.postId };
  await execute(owner, "schedule_post", {
    ...key,
    requestId: randomUUID(),
    revision: 1,
    at: new Date(timestamp + 300000).toISOString(),
    timezone: "UTC",
  });
  const snapshot = async () =>
    Promise.all(
      [
        "authenticators",
        "social_accounts",
        "oauth_grants",
        "posts",
        "post_revisions",
        "approvals",
        "post_targets",
      ].map(async (table) => {
        const result = await first(
          db,
          `SELECT md5(jsonb_agg(to_jsonb(r))::text) AS checksum FROM ${table} r WHERE ${table === "authenticators" ? "user_id" : "workspace_id"}=$1`,
          [table === "authenticators" ? userId : workspaceId],
        );
        assert(result?.checksum);
        return result.checksum;
      }),
    );
  const before = await snapshot();
  // Force the audit insertion to fail after the password and grants were updated.
  // Rolling the transaction back must restore every previous login and auth flow.
  await db.query("UPDATE memberships SET role='editor' WHERE user_id=$1", [userId]);
  prompt([replacement, replacement], "Owner membership missing.");
  await db.query("UPDATE memberships SET role='owner' WHERE user_id=$1", [userId]);
  await authenticate(second.token, "web");
  assert.equal((await db.query("SELECT 1 FROM auth_flows WHERE user_id=$1", [userId])).rowCount, 1);
  prompt([password, password], "Choose a different password.");
  await authenticate(enabled.token, "web");
  prompt([replacement, replacement], "Owner password reset.");
  assert.deepEqual(await snapshot(), before);
  await assert.rejects(authenticate(enabled.token, "web"), /unauthorized/);
  await assert.rejects(authenticate(second.token, "web"), /unauthorized/);
  await authenticate(other.token, "web");
  await authenticate(api.token, "api");
  await authenticate(mcp.token, "mcp");
  assert.equal((await db.query("SELECT 1 FROM auth_flows WHERE user_id=$1", [userId])).rowCount, 0);
  const audits = await db.query(
    "SELECT * FROM audit_events WHERE workspace_id=$1 AND action='owner_password_reset'",
    [workspaceId],
  );
  assert.equal(audits.rowCount, 1);
  assert.equal(audits.rows[0].grant_id, null);
  assert(!JSON.stringify(audits.rows).includes(replacement));
  assert(
    await verifyPassword(
      replacement,
      (await first(db, "SELECT password_hash FROM users WHERE id=$1", [userId]))!.password_hash,
    ),
  );
  await assert.rejects(signIn({ email, password }, false), /invalid_credentials/);
  await assert.rejects(signIn({ email, password: replacement }, false), /factor_required/);
  const login = await signIn({ email, password: replacement, factor: enabled.data.codes[0] }, false);
  const restored = await authenticate(login.token, "web");
  assert.equal(restored.userId, userId);
  assert.equal(await drain(1, { workspaceId, now: new Date(timestamp + 301000) }), 1);
  const result = await execute(restored, "get_post_results", key);
  assert.equal(result.state, "published");
});
