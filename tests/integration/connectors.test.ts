import { test, after, type TestContext } from "node:test";
import pg from "pg";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { fixture } from "./fixture";
import { plans } from "../../packages/contracts/cloud";
import { first, pool, closeDb, transaction } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { nonce, seal, unseal } from "../../packages/core/security";
import { startConnection, callback, selectConnection } from "../../packages/providers/accounts";
import sharp from "sharp";
import { accessToken, disconnect, retryRevocation } from "../../packages/providers/tokens";
import { live } from "../../packages/providers/live";
import { receiveEvent } from "../../packages/providers/webhooks";
import { graph, type Credentials } from "../../packages/providers/http";
import { unifiedPermissions } from "../../packages/providers/instagram-login";
import { accountPermissions } from "../../packages/providers/permissions";
import { deliverOne } from "../../apps/worker/queue";
after(closeDb);
test("Instagram Unified Login isolates selected assets, enforces expiry and accepts signed Meta removals", async (t) => {
  const context = await fixture();
  const oldEnv = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = oldEnv;
    await context.dispose();
  });
  const appSecret = nonce(),
    token = nonce(),
    config = "12345678901234",
    appId = "456789012345";
  Object.assign(process.env, {
    LIVE_PROVIDERS: "instagram",
    INSTAGRAM_CONFIG_ID: config,
    INSTAGRAM_CLIENT_ID: appId,
    INSTAGRAM_CLIENT_SECRET: appSecret,
  });
  const { actor, workspaceId } = context;
  const { id: brandId } = await execute(actor, "create_brand", {
    requestId: randomUUID(),
    name: "Unified profile",
    timezone: "UTC",
    simulated: false,
  });
  const start = async () =>
    new URL((await startConnection(actor, { brandId, network: "instagram" })).url);
  const url = await start();
  assert.equal(url.origin + url.pathname, "https://www.facebook.com/dialog/oauth");
  assert.equal(url.searchParams.get("client_id"), appId);
  assert.equal(url.searchParams.get("config_id"), config);
  assert.equal(url.searchParams.get("prompt"), "login");
  assert.equal(url.searchParams.get("override_default_response_type"), "true");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.has("scope"), false);
  assert(!url.href.includes(appSecret));
  const params = (u: URL) =>
    new URLSearchParams({ state: u.searchParams.get("state")!, code: "one+/time=*&" });
  const denied = params(await start());
  denied.set("error", "access_denied");
  await assert.rejects(callback(actor, "instagram", denied), /instagram_cancelled/);
  const changed = params(await start());
  process.env.INSTAGRAM_CONFIG_ID = "4938392934";
  await assert.rejects(callback(actor, "instagram", changed), /invalid_state/);
  process.env.INSTAGRAM_CONFIG_ID = config;
  let extra = false;
  const before = Date.now();
  globalThis.fetch = async (input, options) => {
    const u = new URL(String(input));
    assert.equal(u.hostname, "graph.facebook.com");
    assert(!u.href.includes(token) && !u.href.includes(appSecret));
    const path = u.pathname.replace(/^\/v\d+\.0\//, "");
    if (path === "oauth/access_token") {
      assert.equal(options?.method, "POST");
      const body = new URLSearchParams(String(options.body));
      assert.equal(body.get("client_id"), appId);
      assert.equal(body.get("client_secret"), appSecret);
      assert.equal(body.get("code"), "one+/time=*&");
      assert.equal(body.get("redirect_uri"), url.searchParams.get("redirect_uri"));
      return Response.json({ access_token: token, expires_in: 90 * 86400 });
    }
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer " + token);
    if (path === "me") return Response.json({ id: "system", client_business_id: "portfolio" });
    if (path === "me/permissions")
      return Response.json({
        data: [...unifiedPermissions, ...(extra ? ["instagram_manage_messages"] : [])].map(
          (permission) => ({ permission, status: "granted" }),
        ),
      });
    assert.equal(path, "me/assigned_instagram_accounts");
    return Response.json(
      u.searchParams.has("after")
        ? { data: [{ id: "second", username: "second" }] }
        : {
            data: [{ id: "first", username: "first" }],
            paging: { next: "https://other.invalid/private", cursors: { after: "next" } },
          },
    );
  };
  extra = true;
  await assert.rejects(callback(actor, "instagram", params(await start())), /instagram_scope/);
  extra = false;
  const pending = await callback(actor, "instagram", params(url));
  await assert.rejects(callback(actor, "instagram", params(url)), /invalid_state/);
  const choices = await selectConnection(actor, { brandId, pending }, false);
  assert.deepEqual(choices, {
    network: "instagram",
    items: [
      { id: "first", name: "@first" },
      { id: "second", name: "@second" },
    ],
  });
  const { accountId } = await selectConnection(actor, { brandId, pending, identity: "second" }, true);
  const rows = await pool().query(
    "SELECT a.grant_id,a.remote_id,g.credentials,g.scopes,g.scopes_verified FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id WHERE a.brand_id=$1",
    [brandId],
  );
  assert.equal(rows.rowCount, 1);
  const row = rows.rows[0];
  assert.equal(row.remote_id, "second");
  assert(!row.credentials.includes(token));
  const auth = unseal<Credentials>(row.credentials, "grant:" + row.grant_id);
  assert.deepEqual(auth.instagram, { configId: config, businessId: "portfolio", appId });
  assert.equal(auth.subject, "system");
  assert(
    auth.expires &&
      auth.expires >= before + 60 * 86400000 &&
      auth.expires <= Date.now() + 60 * 86400000,
  );
  const who = { network: "instagram" as const, workspaceId, brandId, accountId, grantId: row.grant_id };
  assert.deepEqual(
    accountPermissions(
      { ...who, state: "active", scopes: row.scopes, verified: row.scopes_verified },
      false,
    ),
    {
      publishPermission: "granted",
      analyticsPermission: "granted",
      commentPermission: "missing",
      coverPermission: "granted",
      nativeSchedule: false,
    },
  );
  const statements = t.mock.method(pg.Client.prototype, "query");
  assert.equal(await accessToken(who), token);
  const readCount = statements.mock.callCount();
  statements.mock.restore();
  assert.equal(readCount, 1, "reuse a valid token without opening a transaction");
  assert.equal(new URL(graph("instagram", "second/media")).hostname, "graph.facebook.com");
  await assert.rejects(accessToken(who, token), /reconnect/);
  delete process.env.INSTAGRAM_CONFIG_ID;
  await assert.rejects(accessToken(who), /reconnect/);
  assert.equal(new URL(graph("instagram", "second/media")).hostname, "graph.instagram.com");
  process.env.INSTAGRAM_CONFIG_ID = config;
  await pool().query("UPDATE oauth_grants SET credentials=$2 WHERE id=$1", [
    row.grant_id,
    seal({ ...auth, expires: Date.now() - 1 }, "grant:" + row.grant_id),
  ]);
  await assert.rejects(accessToken(who), /reconnect/);
  const data = Buffer.from(
    JSON.stringify({
      user_id: "system",
      issued_at: Math.floor(Date.now() / 1000),
      algorithm: "HMAC-SHA256",
    }),
  ).toString("base64url");
  const signed = (secret: string) =>
    "signed_request=" + createHmac("sha256", secret).update(data).digest("base64url") + "." + data;
  await assert.rejects(receiveEvent("facebook", signed(nonce()), new Headers()), /invalid_signature/);
  const state = async () =>
    (await first(pool(), "SELECT state FROM social_accounts WHERE id=$1", [accountId]))?.state;
  assert.equal(await state(), "active");
  await receiveEvent("facebook", signed(appSecret), new Headers());
  assert.equal(await state(), "disconnected");
});
test("TikTok browser authorization consumes each state once and only connects the chosen profile", async (t) => {
  const context = await fixture();
  const oldEnv = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = oldEnv;
    await context.dispose();
  });
  Object.assign(process.env, {
    LIVE_PROVIDERS: "tiktok",
    TIKTOK_CLIENT_ID: "test",
    TIKTOK_CLIENT_SECRET: nonce(),
    TIKTOK_MODE: "inbox",
  });
  const { actor } = context;
  const { id: brandId } = await execute(actor, "create_brand", {
    requestId: randomUUID(),
    name: "Test inbox",
    timezone: "UTC",
    simulated: false,
  });
  const start = async () => new URL((await startConnection(actor, { brandId, network: "tiktok" })).url);
  const url = await start();
  const state = url.searchParams.get("state")!;
  const denied = new URLSearchParams({ state, error: "access_denied", error_description: nonce() });
  await assert.rejects(callback(actor, "tiktok", denied), /tiktok_cancelled/);
  await assert.rejects(callback(actor, "tiktok", denied), /invalid_state/);
  const notListed = new URLSearchParams({
    state: (await start()).searchParams.get("state")!,
    error: "invalid_request",
    error_description: "non_sandbox_target: " + nonce(),
  });
  await assert.rejects(callback(actor, "tiktok", notListed), { message: "tiktok_sandbox" });
  const authorization = await start();
  const code = "one+/time=*&";
  const parameters = new URLSearchParams({ state: authorization.searchParams.get("state")!, code });
  const scope = authorization.searchParams.get("scope");
  assert.equal(scope, "user.info.basic,user.info.stats,video.list,video.upload");
  let openId = "example";
  let refuseRevoke = true;
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "open.tiktokapis.com");
    if (url.pathname === "/v2/oauth/revoke/")
      return refuseRevoke ? new Response("", { status: 503 }) : Response.json({});
    if (url.pathname === "/v2/oauth/token/") {
      assert.equal(new URLSearchParams(String(options?.body)).get("code"), code);
      return Response.json({
        open_id: openId,
        access_token: nonce(),
        refresh_token: nonce(),
        expires_in: 7200,
        scope,
      });
    }
    assert.equal(url.pathname, "/v2/user/info/");
    return Response.json({
      data: { user: { open_id: openId, display_name: "Test account" } },
      error: { code: "ok" },
    });
  };
  const pending = await callback(actor, "tiktok", new URLSearchParams(parameters.toString()));
  await assert.rejects(callback(actor, "tiktok", parameters), /invalid_state/);
  assert.deepEqual(await selectConnection(actor, { brandId, pending }, false), {
    network: "tiktok",
    items: [{ id: "example", name: "Test account" }],
  });
  assert.equal(
    (await pool().query("SELECT id FROM social_accounts WHERE brand_id=$1", [brandId])).rowCount,
    0,
  );
  const racing = await callback(
    actor,
    "tiktok",
    new URLSearchParams({ state: (await start()).searchParams.get("state")!, code }),
  );
  const [result, again] = await Promise.all(
    [pending, racing].map((key) =>
      selectConnection(actor, { brandId, pending: key, identity: "example" }, true),
    ),
  );
  assert.ok(result.accountId);
  assert.equal(again.accountId, result.accountId);
  assert.equal(
    (
      await pool().query("SELECT authorization_version FROM social_accounts WHERE id=$1", [
        result.accountId,
      ])
    ).rows[0].authorization_version,
    1,
  );
  openId = "second";
  const second = await callback(
    actor,
    "tiktok",
    new URLSearchParams({ state: (await start()).searchParams.get("state")!, code }),
  );
  const next = await selectConnection(actor, { brandId, pending: second, identity: openId }, true);
  assert.notEqual(result.accountId, next.accountId);
  assert.equal(
    (
      await pool().query(
        "SELECT id FROM social_accounts WHERE brand_id=$1 AND network='tiktok' AND state='active'",
        [brandId],
      )
    ).rowCount,
    2,
  );
  const choose = async (id: string) => {
    openId = id;
    const pending = await callback(
      actor,
      "tiktok",
      new URLSearchParams({ state: (await start()).searchParams.get("state")!, code }),
    );
    return () => selectConnection(actor, { brandId, pending, identity: id }, true);
  };
  const old = await choose("second");
  const unrelated = await choose("example");
  const removed = await execute(actor, "disconnect_account", {
    brandId,
    accountId: next.accountId,
    requestId: randomUUID(),
  });
  assert.equal(removed.revocationPending, true);
  await assert.rejects(old(), /invalid_state/);
  await execute(actor, "pause_account", {
    brandId,
    accountId: result.accountId,
    paused: true,
    requestId: randomUUID(),
  });
  const renewed = await unrelated();
  assert.equal(renewed.accountId, result.accountId);
  assert.equal(
    (await first(pool(), "SELECT state FROM social_accounts WHERE id=$1", [result.accountId]))!.state,
    "paused",
  );
  assert.ok("paused" in renewed && renewed.paused);
  const retry = await choose("second");
  await assert.rejects(retry(), /revocation_pending/);
  refuseRevoke = false;
  await pool().query("UPDATE pending_revocations SET next_attempt=now()");
  assert(await retryRevocation());
  await assert.rejects(retry(), /invalid_state/);
  assert.ok((await (await choose("second"))()).accountId);
});
test("OAuth state is single use, encrypted refreshes serialize and disconnect removes remote data", async (t) => {
  const context = await fixture();
  const oldEnv = { ...process.env },
    fetchOriginal = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = fetchOriginal;
    process.env = oldEnv;
    await context.dispose();
  });
  const token = nonce(),
    newToken = nonce(),
    appSecret = nonce();
  Object.assign(process.env, {
    LIVE_PROVIDERS: "facebook,instagram",
    FACEBOOK_CLIENT_ID: "example",
    FACEBOOK_CLIENT_SECRET: appSecret,
    INSTAGRAM_CLIENT_ID: "example",
    INSTAGRAM_CLIENT_SECRET: appSecret,
  });
  const { actor, workspaceId } = context;
  const brandId = (
    await execute(actor, "create_brand", {
      requestId: randomUUID(),
      name: "Provider fixture",
      timezone: "UTC",
      simulated: false,
    })
  ).id;
  const start = await startConnection(actor, { brandId, network: "instagram" });
  const state = new URL(start.url).searchParams.get("state")!;
  const params = new URLSearchParams({ code: nonce(), state });
  const photo = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#124366" } })
    .png()
    .toBuffer();
  const routes: unknown[] = [
    { access_token: nonce() },
    { access_token: token, expires_in: 30 },
    {
      user_id: "account",
      username: "studio",
      profile_picture_url: "https://cdninstagram.com/test.png",
    },
    { access_token: newToken, expires_in: 5184000 },
  ];
  let calls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "cdninstagram.com")
      return new Response(new Uint8Array(photo), { headers: { "Content-Type": "image/png" } });
    assert(["graph.instagram.com", "api.instagram.com"].includes(url.hostname));
    calls++;
    assert(routes.length);
    return Response.json(routes.shift());
  };
  const pending = await callback(actor, "instagram", params);
  await assert.rejects(callback(actor, "instagram", params), /invalid_state/);
  assert.equal(calls, 3);
  const choices = await selectConnection(actor, { pending, brandId }, false);
  assert.equal(choices.network, "instagram");
  await assert.rejects(
    selectConnection(actor, { pending, brandId, identities: ["account"] }, true),
    /invalid_input/,
  );
  const avatar = choices.items?.[0].avatar;
  assert.ok(avatar);
  assert.deepEqual(choices, {
    network: "instagram",
    items: [{ id: "account", name: "@studio", avatar }],
  });
  const metadata = await sharp(Buffer.from(avatar, "base64")).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 192);
  const { accountId } = await selectConnection(actor, { pending, brandId, identity: "account" }, true);
  await assert.rejects(
    selectConnection(actor, { pending, brandId, identity: "account" }, true),
    /invalid_state/,
  );
  const stateRow = await first(
    pool(),
    "SELECT a.grant_id,g.credentials FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id WHERE a.id=$1",
    [accountId],
  );
  assert(stateRow && !stateRow.credentials.includes(token));
  assert.equal(
    (
      await first(pool(), "SELECT profile_image FROM social_accounts WHERE id=$1", [accountId])
    )?.profile_image.toString("base64"),
    avatar,
  );
  const who = {
    network: "instagram" as const,
    grantId: stateRow.grant_id,
    brandId,
    workspaceId,
    accountId,
  };
  assert.deepEqual(await Promise.all([accessToken(who), accessToken(who)]), [newToken, newToken]);
  assert.equal(calls, 4);
  const updated = await first(pool(), "SELECT credentials FROM oauth_grants WHERE id=$1", [
    who.grantId,
  ]);
  assert.equal(unseal<{ token: string }>(updated!.credentials, "grant:" + who.grantId).token, newToken);
  const payload = Buffer.from(
    JSON.stringify({
      user_id: "account",
      issued_at: Math.floor(Date.now() / 1000),
      algorithm: "HMAC-SHA256",
    }),
  ).toString("base64url");
  const body =
    "signed_request=" +
    createHmac("sha256", appSecret).update(payload).digest("base64url") +
    "." +
    payload;
  await Promise.all([
    receiveEvent("instagram", body, new Headers()),
    receiveEvent("instagram", body, new Headers()),
  ]);
  const row = await first(
    pool(),
    "SELECT state,remote_id,grant_id,profile_image,profile_handle,profile_image_at FROM social_accounts WHERE id=$1",
    [accountId],
  );
  assert.equal(row?.state, "disconnected");
  assert.equal(row?.profile_image, null);
  assert.equal(row?.profile_image_at, null);
  assert.equal(row?.profile_handle, null);
  assert.notEqual(row?.remote_id, "account");
  assert.equal(row?.grant_id, null);
  await assert.rejects(accessToken(who), /reconnect/);
});
test("disconnecting TikTok renews an expired token before revoking it and keeps the new pair", async (t) => {
  const context = await fixture();
  const environment = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = environment;
    await context.dispose();
  });
  Object.assign(process.env, { TIKTOK_CLIENT_ID: "example", TIKTOK_CLIENT_SECRET: nonce() });
  const connect = async (expires: number) => {
    const accountId = await context.addAccount("success", "tiktok");
    const grantId = randomUUID();
    const saved = { token: "old-access", refresh: "old-refresh", scopes: [], expires };
    await pool().query(
      `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes)
       VALUES($1,$2,$3,'tiktok',$4,$5,'{}')`,
      [grantId, context.workspaceId, context.brandId, nonce(), seal(saved, "grant:" + grantId)],
    );
    await pool().query("UPDATE social_accounts SET grant_id=$1 WHERE id=$2", [grantId, accountId]);
    const input = { accountId, brandId: context.brandId, requestId: randomUUID() };
    const leave = () => execute(context.actor, "disconnect_account", input);
    const pending = () =>
      first(pool(), "SELECT credentials FROM pending_revocations WHERE grant_id=$1", [grantId]);
    return { grantId, accountId, leave, pending };
  };
  const calls: string[][] = [];
  let answers: Response[] = [];
  globalThis.fetch = async (input, options) => {
    const body = new URLSearchParams(String(options?.body));
    const sent = body.get("token") ?? body.get("refresh_token") ?? "";
    calls.push([new URL(String(input)).pathname, sent]);
    return answers.shift()!;
  };
  const lapsed = await connect(Date.now() - 1000);
  assert.equal((await lapsed.leave()).revocationPending, true);
  assert.deepEqual(calls, [], "nothing is sent inside the transaction");
  answers = [
    Response.json({ access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200 }),
    // TikTok explains a refusal only in the body.
    Response.json({ error: "invalid_request" }),
    Response.json({}),
  ];
  assert.equal(await retryRevocation(), true);
  const { credentials } = (await lapsed.pending())!;
  const kept = unseal<Credentials>(credentials, "revoke:" + lapsed.grantId);
  assert.deepEqual([kept.token, kept.refresh], ["new-access", "new-refresh"]);
  await pool().query("UPDATE pending_revocations SET next_attempt=now()");
  await retryRevocation();
  assert.equal(await lapsed.pending(), undefined);
  assert.deepEqual(calls, [
    ["/v2/oauth/token/", "old-refresh"],
    ["/v2/oauth/revoke/", "new-access"],
    ["/v2/oauth/revoke/", "new-access"],
  ]);
  // A valid token is revoked at once. A grant already removed at TikTok needs nothing else.
  const valid = await connect(Date.now() + 3600000);
  const before = calls.length;
  await assert.rejects(
    transaction(async (db) => {
      await disconnect(db, valid.accountId);
      throw new Error("cancel");
    }),
    /cancel/,
  );
  assert.equal(calls.length, before, "a rolled-back transaction must never revoke a provider grant");
  assert.equal(await valid.pending(), undefined);
  const transport = globalThis.fetch;
  globalThis.fetch = async (input, params) => {
    const current = await first(
      pool(),
      "SELECT state FROM social_accounts WHERE id=$1 FOR UPDATE NOWAIT",
      [valid.accountId],
    );
    assert.equal(current?.state, "disconnected");
    assert(await valid.pending());
    return transport(input, params);
  };
  answers = [new Response("")];
  assert.equal((await valid.leave()).revocationPending, false);
  assert.equal((await valid.leave()).revocationPending, false);
  assert.equal(calls.length, before + 1);
  assert.equal(await valid.pending(), undefined);
  globalThis.fetch = transport;
  const gone = await connect(Date.now() - 1000);
  await gone.leave();
  answers = [Response.json({ error: "invalid_grant" }, { status: 400 })];
  await retryRevocation();
  assert.equal(await gone.pending(), undefined);
});
test("a real adapter with mock transport checkpoints a page receipt without retrying its feed", async (t) => {
  const context = await fixture(),
    oldEnv = { ...process.env },
    fetchOriginal = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = fetchOriginal;
    process.env = oldEnv;
    await context.dispose();
  });
  const { actor, workspaceId } = context;
  Object.assign(process.env, {
    LIVE_PROVIDERS: "facebook",
    FACEBOOK_CLIENT_ID: "example",
    FACEBOOK_CLIENT_SECRET: nonce(),
  });
  const brandId = (
    await execute(actor, "create_brand", {
      requestId: randomUUID(),
      name: "Local transport",
      timezone: "UTC",
      simulated: false,
    })
  ).id;
  const start = await startConnection(actor, { brandId, network: "facebook" });
  const params = new URLSearchParams({
    code: nonce(),
    state: new URL(start.url).searchParams.get("state")!,
  });
  const routes = [
    { access_token: nonce() },
    { access_token: nonce() },
    { id: "owner" },
    {
      data: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"].map((permission) => ({
        permission,
        status: "granted",
      })),
    },
    { data: [{ id: "page", name: "Test page", access_token: nonce(), tasks: ["CREATE_CONTENT"] }] },
    { id: "receipt" },
    { id: "receipt", is_published: false },
    { id: "receipt", is_published: true },
    { id: "second" },
    { id: "second", is_published: false },
  ];
  let sent = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/feed")) sent++;
    if (url.pathname.endsWith("/second") && routes.length === 0)
      return Response.json({ error: { code: 190 } }, { status: 401 });
    assert(routes.length);
    return Response.json(routes.shift());
  };
  const pending = await callback(actor, "facebook", params);
  const { accountId } = await selectConnection(actor, { pending, brandId, identity: "page" }, true);
  const {
    items: [permissions],
  } = await execute(actor, "get_capabilities", { brandId, accountId });
  assert.equal(permissions.publishPermission, "granted");
  assert.equal(permissions.analyticsPermission, "missing");
  assert.equal(permissions.nativeSchedule, false);
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "test", targets: [{ accountId }] },
  });
  await execute(actor, "publish_now", { brandId, postId, revision: 1, requestId: randomUUID() });
  await deliverOne({ live, workspaceId });
  assert.equal((await execute(actor, "get_post", { postId, brandId })).state, "processing");
  // A confirmed receipt remains observable even after the publication window closes.
  await deliverOne({ live, workspaceId, now: new Date(Date.now() + 7200000) });
  assert.equal((await execute(actor, "get_post", { postId, brandId })).state, "published");
  assert.equal(sent, 1);
  const second = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "One more", targets: [{ accountId }] },
  });
  const piece = { brandId, postId: second.postId, revision: 1 };
  await execute(actor, "publish_now", { ...piece, requestId: randomUUID() });
  await deliverOne({ live, workspaceId });
  await deliverOne({ live, workspaceId, now: new Date(Date.now() + 61000) });
  const uncertain = await execute(actor, "get_post", { postId: second.postId, brandId });
  assert.equal(uncertain.state, "uncertain");
  assert.equal(uncertain.targets[0].errorCode, "reconnect");
  assert.equal((await execute(actor, "list_accounts", { brandId })).items[0].state, "reconnect");
  const saved = await first(pool(), "SELECT checkpoint FROM post_targets WHERE id=$1", [
    uncertain.targets[0].id,
  ]);
  assert.ok(saved?.checkpoint);
  assert.equal(
    unseal<{ remoteId: string }>(saved!.checkpoint, "delivery:" + uncertain.targets[0].id).remoteId,
    "second",
  );
  await pool().query("UPDATE social_accounts SET state='active' WHERE id=$1", [accountId]);
  await assert.rejects(
    execute(actor, "retry_failed_targets", {
      ...piece,
      accountIds: [accountId],
      requestId: randomUUID(),
    }),
    /not_retryable/,
  );
  assert.equal(sent, 2);
  await execute(actor, "disconnect_account", { brandId, accountId, requestId: randomUUID() });
  const result = await execute(actor, "get_post_results", { postId, brandId });
  assert(!JSON.stringify(result).includes('"receipt"'));
});

test("an Instagram container that finishes after the deadline never turns into a late publication", async (t) => {
  const context = await fixture();
  const environment = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = environment;
    await context.dispose();
  });
  const { actor, workspaceId, brandId } = context;
  const accountId = await context.addAccount("success", "instagram");
  const mediaId = randomUUID(),
    grantId = randomUUID();
  const scopes = ["instagram_business_basic", "instagram_business_content_publish"];
  const auth = { token: nonce(), scopes, scopesVerified: true };
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  await pool().query(
    "INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,scopes_verified) VALUES($1,$2,$3,'instagram','creator',$4,$5,true)",
    [grantId, workspaceId, brandId, seal(auth, "grant:" + grantId), scopes],
  );
  await pool().query("UPDATE social_accounts SET remote_id='creator',grant_id=$1 WHERE id=$2", [
    grantId,
    accountId,
  ]);
  await pool().query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime,status,duration_ms,width,height) VALUES($1,$2,$3,'reel.mp4',$4,4096,'video/mp4','ready',5000,720,1280)",
    [mediaId, workspaceId, brandId, "verified/" + mediaId],
  );
  Object.assign(process.env, {
    LIVE_PROVIDERS: "instagram",
    S3_PUBLIC_ENDPOINT: "https://storage.example.invalid",
    MAX_LATE_SECONDS: "3600",
    DISABLE_DELIVERIES: "false",
  });
  let containers = 0,
    checks = 0,
    publishes = 0;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "graph.instagram.com");
    if (url.pathname.endsWith("/creator/media")) {
      containers++;
      return Response.json({ id: "container" });
    }
    if (url.pathname.endsWith("/container")) {
      checks++;
      return Response.json({ status_code: "FINISHED" });
    }
    if (url.pathname.endsWith("/creator/media_publish")) {
      publishes++;
      return Response.json({ id: "receipt" });
    }
    assert.equal(init.method ?? "GET", "GET");
    return Response.json({ permalink: "https://www.instagram.com/reel/receipt/" });
  };
  const submit = async () => {
    const { postId } = await execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { text: "Time-sensitive reel", mediaIds: [mediaId], targets: [{ accountId }] },
    });
    const query = { brandId, postId };
    await execute(actor, "publish_now", { ...query, revision: 1, requestId: randomUUID() });
    assert.equal(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 1000) }), true);
    assert.equal((await execute(actor, "get_post", query)).state, "processing");
    return query;
  };
  const late = await submit();
  const afterRestart = { live, workspaceId, now: new Date(Date.now() + 7200000) };
  assert.equal(await deliverOne(afterRestart), true);
  assert.equal(await deliverOne(afterRestart), false);
  assert.deepEqual({ containers, checks, publishes }, { containers: 1, checks: 1, publishes: 0 });
  const blocked = (await execute(actor, "get_post", late)).targets[0];
  assert.equal(blocked.state, "action_required");
  assert.equal(blocked.errorCode, "too_late");
  assert.equal(blocked.attempt, 1);
  const saved = await first(pool(), "SELECT checkpoint FROM post_targets WHERE id=$1", [blocked.id]);
  assert.equal(unseal<{ id: string }>(saved!.checkpoint, "delivery:" + blocked.id).id, "container");
  const timely = await submit();
  assert.equal(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 90000) }), true);
  assert.equal((await execute(actor, "get_post", timely)).state, "published");
  assert.deepEqual({ containers, checks, publishes }, { containers: 2, checks: 2, publishes: 1 });
});

test("Facebook Login for Business uses its own configuration and saves only the chosen Page token", async (t) => {
  const context = await fixture();
  const old = process.env,
    originalFetch = globalThis.fetch;
  t.after(async () => {
    process.env = old;
    globalThis.fetch = originalFetch;
    await context.dispose();
  });
  const appSecret = nonce(),
    config = "4567812345",
    userToken = nonce(),
    pageToken = nonce();
  process.env = {
    ...old,
    LIVE_PROVIDERS: "instagram,facebook",
    INSTAGRAM_CLIENT_ID: "123456789",
    INSTAGRAM_CLIENT_SECRET: appSecret,
    INSTAGRAM_CONFIG_ID: "987654321",
    FACEBOOK_CONFIG_ID: config,
    FACEBOOK_USE_INSTAGRAM_APP: "true",
  };
  const { actor } = context;
  const { id: brandId } = await execute(actor, "create_brand", {
    requestId: randomUUID(),
    name: "Page test",
    timezone: "UTC",
    simulated: false,
  });
  const directId = "2109876543212345";
  const restrictedId = "99123456";
  const start = async (facebookPageId?: string) => {
    const url = new URL(
      (await startConnection(actor, { brandId, network: "facebook", facebookPageId })).url,
    );
    if (facebookPageId) assert(!url.href.includes(facebookPageId));
    assert.equal(url.origin, "https://www.facebook.com");
    assert.equal(url.searchParams.get("config_id"), config);
    assert.equal(url.searchParams.get("client_id"), "123456789");
    assert.equal(url.searchParams.get("response_type"), "code");
    assert(url.searchParams.get("redirect_uri")?.endsWith("/api/connect/callback/facebook"));
    assert(!url.searchParams.has("scope") && !url.href.includes(appSecret));
    return new URLSearchParams({ state: url.searchParams.get("state")!, code: nonce() });
  };
  const denied = await start();
  denied.set("error", "access_denied");
  await assert.rejects(callback(actor, "facebook", denied), /facebook_cancelled/);
  await assert.rejects(callback(actor, "facebook", denied), /invalid_state/);
  const stale = await start();
  process.env.FACEBOOK_CONFIG_ID = "9999999";
  await assert.rejects(callback(actor, "facebook", stale), /invalid_state/);
  process.env.FACEBOOK_CONFIG_ID = config;
  const page = {
    id: "target",
    name: "Studio",
    username: "studio",
    access_token: pageToken,
    tasks: ["PROFILE_PLUS_CREATE_CONTENT", "ANALYZE"],
  };
  await assert.rejects(start("../accounts"));
  await assert.rejects(
    startConnection(actor, { brandId, network: "instagram", facebookPageId: directId }),
  );
  const pages = [{ ...page, id: restrictedId, tasks: ["ANALYZE"] }];
  let directToken: string | undefined,
    canPost = false,
    tokenSubject = "other",
    secondPage = false;
  const targetToken = nonce();
  const permissions = ["pages_manage_posts", "pages_read_engagement", "read_insights"];
  globalThis.fetch = async (input, init) => {
    const u = new URL(String(input));
    assert.equal(u.hostname, "graph.facebook.com");
    for (const secret of [appSecret, userToken, pageToken, targetToken])
      assert(!u.href.includes(secret));
    if (u.pathname.endsWith("/oauth/access_token")) {
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get("client_secret"), appSecret);
      return Response.json({ access_token: body.has("fb_exchange_token") ? userToken : nonce() });
    }
    const token = new Headers(init?.headers).get("authorization");
    if (token === "Bearer " + targetToken) {
      assert(u.pathname.endsWith("/me"));
      assert(u.searchParams.get("fields")?.includes("can_post"));
      return Response.json({
        id: tokenSubject,
        name: "Directory",
        username: "directory",
        can_post: canPost,
      });
    }
    assert.equal(token, "Bearer " + userToken);
    if (u.pathname.endsWith("/" + directId))
      return Response.json({ id: directId, access_token: directToken });
    if (u.pathname.endsWith("/me")) return Response.json({ id: "operator" });
    if (u.pathname.endsWith("/me/permissions"))
      return Response.json({
        data: permissions.map((permission) => ({ permission, status: "granted" })),
      });
    assert(u.pathname.endsWith("/me/accounts"));
    if (secondPage) {
      if (u.searchParams.get("after") === "cursor")
        return Response.json({
          data: [{ ...page, id: directId, tasks: ["PROFILE_PLUS_FULL_CONTROL"] }],
        });
      return Response.json({
        data: pages,
        paging: { next: "https://other.invalid/private", cursors: { after: "cursor" } },
      });
    }
    return Response.json({ data: pages });
  };
  await assert.rejects(callback(actor, "facebook", await start()), /facebook_scope/);
  permissions.push("pages_show_list");
  await assert.rejects(callback(actor, "facebook", await start()), /facebook_empty/);
  pages.push(page);
  await assert.rejects(callback(actor, "facebook", await start(restrictedId)), /facebook_tasks/);
  await assert.rejects(callback(actor, "facebook", await start(directId)), /facebook_page_access/);
  directToken = userToken;
  await assert.rejects(callback(actor, "facebook", await start(directId)), /facebook_page_access/);
  directToken = targetToken;
  await assert.rejects(callback(actor, "facebook", await start(directId)), /facebook_page_access/);
  tokenSubject = directId;
  await assert.rejects(callback(actor, "facebook", await start(directId)), /facebook_tasks/);
  canPost = true;
  const directPending = await callback(actor, "facebook", await start(directId));
  assert.deepEqual((await selectConnection(actor, { brandId, pending: directPending }, false)).items, [
    { id: directId, name: "Directory", handle: "@directory" },
  ]);
  await assert.rejects(
    selectConnection(actor, { brandId, pending: directPending, identity: page.id }, true),
  );
  secondPage = true;
  const paged = await callback(actor, "facebook", await start(directId));
  assert.deepEqual((await selectConnection(actor, { brandId, pending: paged }, false)).items, [
    { id: directId, name: page.name, handle: "@studio" },
  ]);
  secondPage = false;
  const pending = await callback(actor, "facebook", await start());
  const choices = await selectConnection(actor, { pending, brandId }, false);
  assert.deepEqual(choices.items, [{ id: "target", name: "Studio", handle: "@studio" }]);
  const { accountId } = await selectConnection(actor, { brandId, pending, identity: "target" }, true);
  const row = await first(
    pool(),
    "SELECT id,credentials FROM oauth_grants WHERE brand_id=$1 AND provider='facebook'",
    [brandId],
  );
  assert(row && !row.credentials.includes(pageToken));
  const saved = unseal<Credentials>(row.credentials, "grant:" + row.id);
  assert.equal(saved.token, pageToken);
  assert(!JSON.stringify(saved).includes(userToken));
  const { accountId: directAccount } = await selectConnection(
    actor,
    { brandId, pending: directPending, identity: directId },
    true,
  );
  const {
    items: [access],
  } = await execute(actor, "get_capabilities", { brandId, accountId: directAccount });
  assert.equal(access.publishPermission, "granted");
  assert.equal(access.analyticsPermission, "granted");
  const payload = Buffer.from(
    JSON.stringify({
      user_id: "operator",
      algorithm: "HMAC-SHA256",
      issued_at: Math.floor(Date.now() / 1000),
    }),
  ).toString("base64url");
  const signed =
    "signed_request=" +
    createHmac("sha256", appSecret).update(payload).digest("base64url") +
    "." +
    payload;
  await receiveEvent("facebook", signed, new Headers());
  assert.equal(
    (await first(pool(), "SELECT state FROM social_accounts WHERE id=$1", [accountId]))?.state,
    "disconnected",
  );
});

async function facebookPicker(t: TestContext) {
  const old = process.env,
    originalFetch = globalThis.fetch;
  t.after(() => {
    process.env = old;
    globalThis.fetch = originalFetch;
  });
  process.env = { ...old, DEPLOYMENT_MODE: "cloud" };
  const space = await fixture(true);
  t.after(space.dispose);
  const { actor, workspaceId, brandId } = space;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  Object.assign(process.env, {
    LIVE_PROVIDERS: "facebook",
    FACEBOOK_CLIENT_ID: "123456789",
    FACEBOOK_CLIENT_SECRET: nonce(),
    FACEBOOK_CONFIG_ID: "393939393",
  });
  const pages = ["North", "East", "South", "West"].map((name, i) => ({
    id: String(100001 + i),
    name,
    access_token: nonce(),
    tasks: ["CREATE_CONTENT"],
  }));
  const [a, b, c, d] = pages.map((x) => x.id);
  let calls = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    calls++;
    assert.equal(url.hostname, "graph.facebook.com");
    if (url.pathname.endsWith("/oauth/access_token")) return Response.json({ access_token: nonce() });
    if (url.pathname.endsWith("/me")) return Response.json({ id: "owner" });
    if (url.pathname.endsWith("/me/permissions"))
      return Response.json({
        data: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"].map((permission) => ({
          permission,
          status: "granted",
        })),
      });
    assert(url.pathname.endsWith("/me/accounts"));
    // Two batches, one duplicated Page and one Page without the required task.
    return Response.json(
      url.searchParams.get("after") === "next"
        ? { data: pages.slice(1) }
        : {
            data: [pages[0], pages[1], { ...pages[2], id: "999999", tasks: ["ANALYZE"] }],
            paging: { next: "https://other.invalid/private", cursors: { after: "next" } },
          },
    );
  };
  const flow = async (target = brandId) => {
    const { url } = await startConnection(actor, { brandId: target, network: "facebook" });
    const pending = await callback(
      actor,
      "facebook",
      new URLSearchParams({ state: new URL(url).searchParams.get("state")!, code: nonce() }),
    );
    const input = { brandId: target, pending };
    return {
      input,
      choices: () => selectConnection(actor, input, false),
      confirm: (...identities: string[]) => selectConnection(actor, { ...input, identities }, true),
    };
  };
  const saved = async () =>
    (
      await pool().query(
        `SELECT a.id,a.brand_id,a.remote_id,a.state,a.authorization_version,g.credentials,g.id AS grant_id,g.scopes,
       (SELECT count(*)::int FROM audit_events WHERE subject_id=a.id AND action='connect_facebook') AS events
      FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id
      WHERE a.workspace_id=$1 AND a.network='facebook' ORDER BY a.remote_id`,
        [workspaceId],
      )
    ).rows;
  return { ...space, flow, saved, pages, a, b, c, d, calls: () => calls };
}

test("Facebook confirms only checked Pages in one flow and renews paused Pages explicitly", async (t) => {
  const { actor, flow, saved, pages, a, b, c, d, calls } = await facebookPicker(t);
  const firstLogin = await flow();
  const before = calls();
  assert.deepEqual(
    (await firstLogin.choices()).items,
    pages.map(({ id, name }) => ({ id, name })),
  );
  await assert.rejects(firstLogin.confirm());
  await assert.rejects(firstLogin.confirm(a, a), /invalid_input/);
  await assert.rejects(firstLogin.confirm(a, "999999"), /invalid_input/);
  await assert.rejects(firstLogin.confirm(...Array.from({ length: 501 }, (_, i) => String(i))));
  await assert.rejects(
    selectConnection(actor, { ...firstLogin.input, identity: a, identities: [b] }, true),
    /invalid_input/,
  );
  assert.deepEqual(await saved(), []);
  const result = await firstLogin.confirm(c, a);
  assert.equal(calls(), before);
  await assert.rejects(firstLogin.confirm(b), /invalid_state/);
  const rows = await saved();
  assert.deepEqual(
    rows.map((row) => row.remote_id),
    [a, c],
  );
  assert.deepEqual(result.accounts, [{ accountId: rows[1].id }, { accountId: rows[0].id }]);
  for (const row of rows) {
    assert.equal(row.events, 1);
    assert.equal(row.authorization_version, 0);
    const page = pages.find((item) => item.id === row.remote_id)!;
    const auth = unseal<Credentials>(row.credentials, "grant:" + row.grant_id);
    assert.equal(auth.token, page.access_token);
    assert.deepEqual(auth.scopes, row.scopes);
    assert(!row.credentials.includes(page.access_token));
  }
  await pool().query("UPDATE social_accounts SET state='paused' WHERE id=$1", [rows[1].id]);
  const secondLogin = await flow();
  assert.deepEqual(
    (await secondLogin.choices()).items.map((item) => item.connection),
    ["active", undefined, "paused", undefined],
  );
  const renewed = await secondLogin.confirm(d, c);
  assert.deepEqual(renewed.accounts[1], { accountId: rows[1].id, paused: true });
  const updated = await saved();
  assert.deepEqual(updated[0], rows[0]);
  assert.equal(updated[1].events, 2);
  assert.equal(updated[1].grant_id, rows[1].grant_id);
  assert.equal(updated[1].authorization_version, 1);
  assert.equal(updated[1].state, "paused");
  assert.equal(updated[2].remote_id, d);
});

test("Facebook never partially connects a batch across brands, replay, or disconnect", async (t) => {
  const { flow, saved, actor, brandId, workspaceId, a, b, c, d } = await facebookPicker(t);
  const other = randomUUID();
  await pool().query(
    "INSERT INTO brands(id,workspace_id,name,timezone,simulated) VALUES($1,$2,'Elsewhere','UTC',false)",
    [other, workspaceId],
  );
  const firstLogin = await flow();
  await assert.rejects(
    selectConnection(actor, { ...firstLogin.input, brandId: other, identities: [a, b] }, true),
    /invalid_state/,
  );
  const replay = await Promise.allSettled([firstLogin.confirm(b, a), firstLogin.confirm(a, b)]);
  assert.equal(replay.filter((r) => r.status === "fulfilled").length, 1);
  assert(replay.some((r) => r.status === "rejected" && r.reason.message === "invalid_state"));
  const original = await saved();
  assert.equal(original.length, 2);
  assert(original.every((row) => row.events === 1 && row.brand_id === brandId));
  const different = await flow(other);
  const choices = await different.choices();
  assert.equal(choices.items[0].connection, "other_brand");
  assert(!JSON.stringify(choices).includes(brandId));
  await assert.rejects(different.confirm(c, b), /account_already_connected/);
  assert.deepEqual(await saved(), original);
  await different.confirm(c);
  const late = await flow();
  await transaction((db) => disconnect(db, original[0].id));
  await assert.rejects(late.confirm(d, a), /invalid_state/);
  assert.deepEqual(
    (await saved()).map((row) => row.remote_id),
    [b, c],
  );
});

test("Facebook serializes overlapping logins in opposite orders without duplicate grants", async (t) => {
  const { flow, saved, a, b, c, d } = await facebookPicker(t);
  const [left, right] = await Promise.all([flow(), flow()]);
  const [x, y] = await Promise.all([left.confirm(a, b, c), right.confirm(d, c, b)]);
  assert.equal(x.accounts[1].accountId, y.accounts[2].accountId);
  assert.equal(x.accounts[2].accountId, y.accounts[1].accountId);
  const rows = await saved();
  assert.equal(new Set(rows.map((r) => r.grant_id)).size, 4);
  assert.deepEqual(
    rows.map((r) => r.events),
    [1, 2, 2, 1],
  );
  assert.deepEqual(
    rows.map((r) => r.authorization_version),
    [0, 1, 1, 0],
  );
});

test("Facebook checks the whole workspace quota once and leaves failed selections retryable", async (t) => {
  const { flow, saved, workspaceId, brandId, a, b, c, d } = await facebookPicker(t);
  await pool().query(
    `INSERT INTO social_accounts(workspace_id,brand_id,network,remote_id,name)
     SELECT $1,$2,'instagram',i::text,'Existing' FROM generate_series(1,$3::int) i`,
    [workspaceId, brandId, plans.creator.accounts - 2],
  );
  const left = await flow(),
    right = await flow();
  const grants = async () =>
    (await pool().query("SELECT id FROM oauth_grants WHERE workspace_id=$1", [workspaceId])).rowCount;
  await assert.rejects(left.confirm(a, b, c), { code: "accounts_quota", fields: { available: 2 } });
  assert.deepEqual(await saved(), []);
  assert.equal(await grants(), 0);
  const outcomes = await Promise.allSettled([left.confirm(a, b), right.confirm(c, d)]);
  assert.equal(outcomes.filter((r) => r.status === "fulfilled").length, 1);
  assert(outcomes.some((r) => r.status === "rejected" && r.reason.message === "accounts_quota"));
  const rows = await saved();
  assert.equal(rows.length, 2);
  assert.equal(await grants(), 2);
  const retry = outcomes[0].status === "rejected" ? left : right;
  await assert.rejects(retry.confirm(rows[0].remote_id, outcomes[0].status === "rejected" ? a : c), {
    code: "accounts_quota",
    fields: { available: 0 },
  });
  assert.deepEqual(await saved(), rows);
  const updated = await retry.confirm(rows[0].remote_id);
  assert.equal(updated.accounts[0].accountId, rows[0].id);
  assert.equal((await saved())[0].events, 2);
});
