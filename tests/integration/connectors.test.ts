import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { fixture } from "./fixture";
import { first, pool, closeDb } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { nonce, seal, unseal } from "../../packages/core/security";
import { startConnection, callback, selectConnection } from "../../packages/providers/accounts";
import sharp from "sharp";
import { accessToken } from "../../packages/providers/tokens";
import { live } from "../../packages/providers/live";
import { receiveEvent } from "../../packages/providers/webhooks";
import { deliverOne } from "../../apps/worker/queue";
after(closeDb);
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
  const authorization = await start();
  const code = "one+/time=*&";
  const parameters = new URLSearchParams({ state: authorization.searchParams.get("state")!, code });
  const scope = authorization.searchParams.get("scope");
  assert.equal(scope, "user.info.basic,user.info.stats,video.list,video.upload");
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "open.tiktokapis.com");
    if (url.pathname === "/v2/oauth/token/") {
      assert.equal(new URLSearchParams(String(options?.body)).get("code"), code);
      return Response.json({
        open_id: "example",
        access_token: nonce(),
        refresh_token: nonce(),
        expires_in: 7200,
        scope,
      });
    }
    assert.equal(url.pathname, "/v2/user/info/");
    return Response.json({
      data: { user: { open_id: "example", display_name: "Test account" } },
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
  const result = await selectConnection(actor, { brandId, pending, identity: "example" }, true);
  assert.ok(result.accountId);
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
