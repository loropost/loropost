import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { localOnly } from "./fixture";
import { closeDb, first, pool } from "../../packages/db/index";
import { beginLogin, signInOptions } from "../../packages/core/cloud/identity";
import { accountOverview, team } from "../../packages/core/cloud/workspaces";
import { deliverMail } from "../../packages/core/cloud/mail";
import { validAddress } from "../../packages/core/cloud/email";
import { authenticate, nonce, signIn } from "../../packages/core/security";
import { execute } from "../../packages/core/operations";
import { operatorPolicy } from "../../packages/core/policies";
import { drain } from "../../apps/worker/queue";
import { NextRequest } from "next/server";
import { GET as media } from "../../apps/web/app/api/media/[id]/route";
import { cookieName } from "../../apps/web/server/http";

localOnly();
const primary = randomUUID() + "@example.org",
  other = randomUUID() + "@example.org",
  tester = randomUUID() + "@example.org";
Object.assign(process.env, {
  DEPLOYMENT_MODE: "cloud",
  CLOUD_REGISTRATION: "closed",
  CLOUD_EMAIL: "true",
  CLOUD_OPERATORS: primary,
  CLOUD_REVIEWERS: other,
  CLOUD_REVIEW_UNTIL: new Date(Date.now() + 3600000).toISOString(),
  TERMS_URL: "https://studio.example.org/terms",
  PRIVACY_URL: "https://studio.example.org/privacy",
  APP_URL: "https://app.example.org",
  CLOUD_APPLE: "false",
  GOOGLE_LOGIN_CLIENT_ID: "",
  GOOGLE_LOGIN_CLIENT_SECRET: "",
});
after(async () => {
  const ids = (
    await pool().query("SELECT id FROM users WHERE email=ANY($1)", [[primary, other, tester]])
  ).rows.map((u) => u.id);
  const workspaces = (
    await pool().query("SELECT workspace_id FROM memberships WHERE user_id=ANY($1) AND role='owner'", [
      ids,
    ])
  ).rows.map((r) => r.workspace_id);
  await pool().query("DELETE FROM posts WHERE workspace_id=ANY($1)", [workspaces]);
  await pool().query("DELETE FROM workspaces WHERE id=ANY($1)", [workspaces]);
  await pool().query("DELETE FROM users WHERE id=ANY($1)", [ids]);
  await pool().query("DELETE FROM cloud_installation WHERE singleton");
  await closeDb();
});
async function login(email: string) {
  const input = { method: "email", email, locale: "es", acceptedPolicy: operatorPolicy().fingerprint };
  const { browser } = await beginLogin(input);
  let message = "";
  assert(
    await deliverMail(async (payload) => {
      message = payload.text;
      assert.equal(payload.to, email);
      return true;
    }),
  );
  const token = message.match(/#verify=([A-Za-z0-9_-]+)/)?.[1];
  assert(token);
  const redeem = (cookie?: string) => beginLogin({ method: "verify", token }, cookie);
  await assert.rejects(redeem(nonce()), /invalid_link/);
  const attempts = await Promise.allSettled([redeem(browser), redeem(browser)]);
  const passed = attempts.filter((x) => x.status === "fulfilled");
  assert.equal(passed.length, 1);
  await assert.rejects(redeem(browser), /invalid_link/);
  return authenticate(passed[0].value.session?.token, "web");
}
test("a Cloud flag alone cannot issue a sign-in challenge against an unassigned database", async () => {
  const context = {
    method: "email",
    email: primary,
    locale: "es",
    acceptedPolicy: operatorPolicy().fingerprint,
  };
  await assert.rejects(beginLogin(context), /invalid_configuration/);
  await assert.rejects(
    beginLogin({ ...context, email: "unlisted@example.org" }),
    /invalid_configuration/,
  );
  assert.equal((await pool().query("SELECT 1 FROM cloud_challenges")).rowCount, 0);
  assert.equal((await pool().query("SELECT 1 FROM cloud_mail WHERE purpose='signin'")).rowCount, 0);
});
test("a closed registration never bootstraps the service, magic links require consent, one browser and one use", async () => {
  await pool().query("INSERT INTO cloud_installation(singleton) VALUES(true)");
  assert.deepEqual(signInOptions(), { email: true, open: false, google: false, apple: false });
  assert.throws(() => validAddress("bad@incoming.mailinator.com"), /temporary_email/);
  assert.equal(validAddress("relay@privaterelay.appleid.com"), "relay@privaterelay.appleid.com");
  await assert.rejects(signIn({}, true), /not_found/);
  await assert.rejects(
    beginLogin({ method: "email", email: primary, locale: "es", acceptedPolicy: "0".repeat(64) }),
    /policy_consent_required/,
  );
  await beginLogin({
    method: "email",
    email: "outsider@example.org",
    locale: "es",
    acceptedPolicy: operatorPolicy().fingerprint,
  });
  assert.equal(
    await deliverMail(async () => {
      throw new Error("no send");
    }),
    false,
  );
  const owner = await login(primary);
  const editor = await login(other);
  await assert.rejects(
    team(editor, { action: "invite", email: "outsider@example.org", role: "editor", locale: "en" }),
    /forbidden/,
  );
  const create = (name: string) =>
    execute(owner, "create_brand", { name, requestId: randomUUID(), timezone: "UTC", simulated: true });
  const a = await create("Allowed"),
    b = await create("Other");
  const invite = { action: "invite", email: other, role: "editor", brandId: a.id, locale: "es" };
  await assert.rejects(team(owner, { ...invite, brandId: randomUUID() }), /not_found/);
  await team(owner, invite);
  const { invitations } = await accountOverview(editor);
  assert.equal(invitations.length, 1);
  const accept = { action: "accept", id: invitations[0].id };
  await assert.rejects(team(owner, accept), /not_found/);
  const { token } = await team(editor, accept);
  const restricted = await authenticate(token, "web");
  await assert.rejects(team(restricted, accept), /not_found/);
  const catalog = await execute(restricted, "list_brands", {});
  assert.deepEqual(
    catalog.items.map((row: { id: string }) => row.id),
    [a.id],
  );
  await assert.rejects(execute(restricted, "list_accounts", { brandId: b.id }), /forbidden/);
  await assert.rejects(execute(restricted, "create_brand", {}), /forbidden/);
  await assert.rejects(team(restricted, invite), /forbidden/);
  const asset = await first(
    pool(),
    `INSERT INTO media_assets(workspace_id,brand_id,name,object_key,size_bytes,mime,status)
 VALUES($1,$2,'x',gen_random_uuid()::text,512,'image/jpeg','ready') RETURNING id`,
    [owner.workspaceId, b.id],
  );
  const req = new NextRequest("https://app.example.org/api/media/" + asset!.id + "?original=1", {
    headers: { cookie: cookieName() + "=" + token },
  });
  assert.equal((await media(req, { params: Promise.resolve({ id: asset!.id }) })).status, 404);
  const account = await execute(owner, "add_simulated_account", {
    brandId: a.id,
    network: "instagram",
    behavior: "success",
    name: "Team",
    requestId: randomUUID(),
  });
  const draft = await execute(restricted, "create_draft", {
    brandId: a.id,
    requestId: randomUUID(),
    content: { text: "test", targets: [{ accountId: account.id }] },
  });
  const now = new Date(Date.now() + 180000);
  await execute(restricted, "schedule_post", {
    brandId: a.id,
    postId: draft.postId,
    revision: 1,
    timezone: "UTC",
    at: now.toISOString(),
    requestId: randomUUID(),
  });
  await team(owner, { action: "remove", id: editor.userId });
  await assert.rejects(authenticate(token, "web"), /unauthorized/);
  await assert.rejects(execute(restricted, "list_brands", {}), /unauthorized/);
  assert.equal(await drain(1, { workspaceId: owner.workspaceId, now }), 0);
  const old = await first(pool(), "SELECT state FROM post_targets WHERE post_id=$1", [draft.postId]);
  assert.equal(old?.state, "action_required");
  assert.equal((await accountOverview(owner)).members.length, 1);
  // The review workspace expires and is erased, but historical authorship
  // on another team remains. A new sign-in must never rejoin that team.
  await pool().query("DELETE FROM workspaces WHERE id=$1", [editor.workspaceId]);
  const reader = await login(other);
  const replacement = await accountOverview(reader);
  assert.equal(replacement.current.status, "pending");
  assert.notEqual(replacement.current.workspaceId, owner.workspaceId);
  await assert.rejects(
    team(reader, { action: "switch", id: owner.workspaceId }),
    /workspace_unavailable/,
  );
});

test("a named pilot gets a separate paused Agency workspace without operator or billing access", async (t) => {
  const previous = process.env;
  t.after(() => {
    process.env = previous;
  });
  process.env = {
    ...previous,
    CLOUD_PILOTS: tester.toUpperCase(),
    DISABLE_DELIVERIES: "true",
    CLOUD_BILLING_MODE: "off",
    CLOUD_PUBLIC_PROVIDERS: "",
  };
  const actor = await login(tester);
  const overview = await accountOverview(actor);
  assert.equal(overview.operator, false);
  assert.equal(overview.current.status, "internal");
  assert.equal(overview.current.plan, "agency");
  assert.equal(overview.current.role, "owner");
  assert.equal(overview.current.hasCustomer, false);
  assert.equal(overview.current.contractId, null);
  assert.equal(overview.spaces.length, 1);
  assert.equal(overview.members.length, 1);
  const { operations } = await import("../../packages/core/cloud/operations");
  await assert.rejects(operations(actor, { action: "status" }), /forbidden/);
  const networks = ["instagram", "facebook", "youtube", "tiktok", "linkedin"];
  process.env.LIVE_PROVIDERS = networks.join(",");
  assert.deepEqual((await execute(actor, "list_brands", {})).liveNetworks, networks);
  const { approvedNetworks, publishingNetworks } = await import("../../packages/core/cloud/networks");
  assert.deepEqual(approvedNetworks(), []);
  assert(!publishingNetworks().includes("linkedin"));
  const { id: brandId } = await execute(actor, "create_brand", {
    name: "Pilot",
    requestId: randomUUID(),
    timezone: "UTC",
    simulated: true,
  });
  const account = await execute(actor, "add_simulated_account", {
    brandId,
    network: "instagram",
    behavior: "success",
    name: "Test",
    requestId: randomUUID(),
  });
  const draft = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "test", targets: [{ accountId: account.id }] },
  });
  const now = new Date(Date.now() + 180000);
  await execute(actor, "schedule_post", {
    brandId,
    postId: draft.postId,
    revision: 1,
    timezone: "UTC",
    at: now.toISOString(),
    requestId: randomUUID(),
  });
  assert.equal(
    (await first(pool(), "SELECT paused FROM workspaces WHERE id=$1", [actor.workspaceId]))?.paused,
    true,
  );
  assert.equal(await drain(1, { workspaceId: actor.workspaceId, now }), 0);
  process.env.DISABLE_DELIVERIES = "false";
  assert.equal(await drain(1, { workspaceId: actor.workspaceId, now }), 0);
  assert.equal(
    (await first(pool(), "SELECT state FROM post_targets WHERE post_id=$1", [draft.postId]))?.state,
    "queued",
  );
  const { token } = await team(actor, { action: "create", name: "Additional workspace", locale: "en" });
  const next = await accountOverview(await authenticate(token, "web"));
  assert.equal(next.current.status, "pending");
});
