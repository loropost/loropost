import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { instagram, facebook } from "../packages/providers/meta";
import { publishYoutube, recoveredOffset, uploadSession } from "../packages/providers/youtube";
import { publishTikTok, chunks, creatorInfo } from "../packages/providers/tiktok";
import { verifyEvent } from "../packages/providers/webhooks";
import { collectNetwork } from "../packages/providers/metrics";
import { parse, ProviderError, trustedUrl } from "../packages/providers/http";
import { redeem } from "../packages/providers/accounts";
import { connectionIssue } from "../packages/providers/tiktok-login";
import { nonce } from "../packages/core/security";
import type { Network, Checkpoint } from "../packages/providers/contract";
import type { Delivery } from "../packages/providers/delivery";
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const token = nonce();
const secret = nonce();
Object.assign(process.env, {
  APP_URL: "http://127.0.0.1:3410",
  TIKTOK_CLIENT_ID: "client",
  TIKTOK_CLIENT_SECRET: secret,
  FACEBOOK_CLIENT_ID: "client",
  FACEBOOK_CLIENT_SECRET: secret,
  INSTAGRAM_CLIENT_ID: "client",
  INSTAGRAM_CLIENT_SECRET: secret,
  YOUTUBE_CLIENT_ID: "client",
  YOUTUBE_CLIENT_SECRET: secret,
  S3_ACCESS_KEY: "example",
  S3_SECRET_KEY: nonce(),
  S3_BUCKET: "test-media",
  S3_REGION: "us-east-1",
  S3_PUBLIC_ENDPOINT: "https://media.example.invalid",
});
function mock(responses: unknown[]) {
  const calls: { url: URL; options: RequestInit }[] = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ url: new URL(String(input)), options });
    const result = responses.shift();
    if (result instanceof Error) throw result;
    assert.notEqual(result, undefined);
    return result instanceof Response ? result : Response.json(result);
  };
  return calls;
}
function task(network: Network, checkpoint?: Checkpoint): Delivery {
  const accountId = randomUUID(),
    id = randomUUID();
  const value: Delivery = {
    id: randomUUID(),
    accountId,
    postId: randomUUID(),
    workspaceId: randomUUID(),
    brandId: randomUUID(),
    network,
    remoteId: "account",
    grantId: randomUUID(),
    operation: checkpoint ? "poll" : "send",
    revision: 1,
    attempt: 1,
    polls: 0,
    simulated: false,
    behavior: "success",
    lease: randomUUID(),
    runAt: new Date(),
    scheduledAt: new Date(),
    checkpoint,
    creatorMode: "inbox",
    content: {
      title: "Title",
      text: "Caption",
      mediaIds: [id],
      targets: [{ accountId, privacy: "public" }],
    },
    media: [{ id, mime: "video/mp4", key: "test", size: 50000000, durationMs: 6000 }],
    async check() {},
    async save(next) {
      value.checkpoint = next;
    },
  };
  return value;
}
test("Instagram only publishes a finished container and never replays an unacknowledged publish", async () => {
  const delivery = task("instagram");
  const calls = mock([
    { id: "container" },
    { status_code: "IN_PROGRESS" },
    { status_code: "FINISHED" },
    { id: "post" },
    { permalink: "https://www.instagram.com/reel/abc/" },
  ]);
  assert.equal((await instagram(delivery, token)).state, "processing");
  assert.equal((await instagram(delivery, token)).state, "processing");
  assert.equal((await instagram(delivery, token)).state, "published");
  assert.equal(calls.filter((call) => call.url.pathname.endsWith("/media_publish")).length, 1);
  assert.equal((calls[0].options.body as URLSearchParams).get("media_type"), "REELS");
  const recovery = mock([{ status_code: "PUBLISHED" }]);
  assert.equal(
    (await instagram(task("instagram", { id: "container", step: "publishing" }), token, true)).state,
    "uncertain",
  );
  assert.equal(recovery.length, 1);
  assert.equal(recovery[0].options.method, undefined);
});
test("Facebook verifies publication for pages and uploaded reels", async () => {
  const page = task("facebook");
  page.content.mediaIds = [];
  const calls = mock([{ id: "page_post" }, { id: "page_post", is_published: true }]);
  assert.equal((await facebook(page, token)).state, "published");
  assert(calls[0].url.pathname.endsWith("/account/feed"));
  const reel = task("facebook");
  const videoCalls = mock([
    { video_id: "video" },
    { success: true },
    { success: true },
    { status: { publishing_phase: { status: "complete", publish_status: "published" } } },
  ]);
  assert.equal((await facebook(reel, token)).state, "processing");
  assert.equal((await facebook(reel, token)).state, "published");
  assert.equal(videoCalls[1].url.hostname, "rupload.facebook.com");
});
test("YouTube uses the server offset after a lost response and checks actual channel and visibility", async () => {
  const session =
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=test";
  assert.equal(recoveredOffset("bytes=0-524287", 1000000), 524288);
  assert.throws(() => recoveredOffset("bytes=0-999", 30));
  assert.throws(() => uploadSession("https://example.invalid/upload/youtube/v3/videos?upload_id=test"));
  const call = mock([new Response(null, { status: 308, headers: { Range: "bytes=0-524287" } })]);
  const result = await publishYoutube(
    task("youtube", { step: "uploading", session, offset: 0 }),
    token,
    true,
  );
  assert(result.state === "processing");
  assert.equal(result.checkpoint.offset, 524288);
  assert.equal(new Headers(call[0].options.headers).get("content-range"), "bytes */50000000");
  const upload = task("youtube", { step: "video", remoteId: "video" });
  const sample = (channelId: string, privacyStatus: string) => ({
    items: [
      { id: "video", snippet: { channelId }, status: { uploadStatus: "processed", privacyStatus } },
    ],
  });
  mock([sample("different", "public"), sample("account", "private"), sample("account", "public")]);
  assert.equal((await publishYoutube(upload, token)).state, "uncertain");
  assert.equal((await publishYoutube(upload, token)).state, "action_required");
  assert.equal((await publishYoutube(upload, token)).state, "published");
  upload.nativeAt = new Date(Date.now() + 900000);
  mock([
    {
      items: [
        {
          id: "video",
          snippet: { channelId: "account" },
          status: {
            uploadStatus: "processed",
            privacyStatus: "private",
            publishAt: upload.nativeAt.toISOString(),
          },
        },
      ],
    },
  ]);
  assert.equal((await publishYoutube(upload, token)).state, "processing");
});
test("TikTok keeps an inbox draft pending, preserves 64-bit IDs, honors creator permissions", async () => {
  const pending = task("tiktok", { id: "publish", step: "tiktok_status" });
  mock([
    { data: { status: "SEND_TO_USER_INBOX" }, error: { code: "ok" } },
    new Response(
      '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7123456789012345678]},"error":{"code":"ok"}}',
    ),
  ]);
  assert.equal((await publishTikTok(pending, token)).state, "action_required");
  const receipt = await publishTikTok(pending, token);
  assert(receipt.state === "published");
  assert.equal(receipt.remoteId, "7123456789012345678");
  assert.equal(chunks(4000000).count, 1);
  const { count, chunkSize } = chunks(52429999);
  assert.equal(count, 3);
  assert(52429999 - (count - 1) * chunkSize >= 5242880);
  process.env.TIKTOK_AUDITED = "false";
  const creator = {
    data: {
      creator_username: "palm",
      creator_nickname: "Palm",
      privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
      comment_disabled: true,
      duet_disabled: true,
      stitch_disabled: false,
      max_video_post_duration_sec: 90,
    },
  };
  mock([creator, creator]);
  const info = await creatorInfo(token);
  assert.deepEqual(info.options, ["SELF_ONLY"]);
  assert(!info.comments);
  process.env.TIKTOK_MODE = "direct";
  const changed = task("tiktok");
  const calls = mock([]);
  assert.deepEqual(await publishTikTok(changed, token), {
    state: "action_required",
    reason: "consent_required",
  });
  changed.creatorMode = null;
  assert.equal((await publishTikTok(changed, token)).state, "action_required");
  assert.equal(calls.length, 0);
  process.env.TIKTOK_MODE = "inbox";
});
test("TikTok's web exchange checks identity, preserves the code and only returns known errors", async () => {
  const code = "once+only/*=&%";
  const grant = {
    access_token: token,
    refresh_token: nonce(),
    open_id: "creator",
    expires_in: 7200,
    scope: "video.upload,user.info.stats,video.list,user.info.basic",
  };
  const user = { open_id: "creator", display_name: "Test channel" };
  const calls = mock([grant, { data: { user }, error: { code: "ok" } }]);
  const [candidate] = await redeem("tiktok", code, nonce());
  assert.equal(candidate.id, "creator");
  assert.equal(calls[0].url.href, "https://open.tiktokapis.com/v2/oauth/token/");
  assert.ok(calls[1].url.searchParams.get("fields")?.split(",").includes("avatar_url_100"));
  assert.equal(
    new Headers(calls[0].options.headers).get("Content-Type"),
    "application/x-www-form-urlencoded",
  );
  const body = new URLSearchParams(String(calls[0].options.body));
  assert.equal(body.get("code"), code);
  assert.equal(body.get("client_key"), "client");
  assert.equal(body.get("redirect_uri"), process.env.APP_URL + "/api/connect/callback/tiktok");
  assert.equal(body.has("client_id"), false);
  assert.equal(new Headers(calls[1].options.headers).get("Authorization"), "Bearer " + token);
  for (const [responses, issue] of [
    [[{ error: "invalid_grant", error_description: secret }], "tiktok_grant"],
    [[{ error: "invalid_client", error_description: secret }], "tiktok_client"],
    [[{ error: secret }], "tiktok_exchange"],
    [[{ ...grant, scope: "user.info.basic" }], "tiktok_scope"],
    [[grant, { error: { code: "scope_not_authorized" } }], "tiktok_scope"],
    [[grant, { data: { user: { ...user, open_id: "other" } } }], "tiktok_identity"],
    [[grant, { data: { user: { ...user, open_id: "../other" } } }], "tiktok_identity"],
    [[grant, { data: { user: {} } }], "tiktok_profile_data"],
    [[grant, { error: { code: secret } }], "tiktok_profile"],
  ] as [unknown[], string][]) {
    mock(responses);
    await assert.rejects(redeem("tiktok", code, nonce()), (error) => connectionIssue(error) === issue);
  }
  assert.equal(connectionIssue(new Error(secret)), "1");
});
test("untrusted hosts, invalid OAuth identities and indeterminate network responses fail closed", async () => {
  for (const url of [
    "https://example.invalid",
    "http://graph.facebook.com",
    "https://www.googleapis.com@other.invalid/",
    "https://open.tiktokapis.com:404/",
  ])
    assert.throws(() => trustedUrl(url));
  await assert.rejects(
    parse(new Response("{}", { status: 429, headers: { "retry-after": "120" } })),
    (error) => error instanceof ProviderError && error.kind === "rate_limited" && error.delay === 120,
  );
  mock([
    { access_token: token, refresh_token: nonce() },
    {
      items: [
        { id: "a", snippet: { title: "A" } },
        { id: "b", snippet: { title: "B" } },
      ],
    },
  ]);
  await assert.rejects(redeem("youtube", "code", nonce()), /choose_one_channel/);
  const calls = mock([
    { access_token: token },
    { access_token: token },
    { id: "owner" },
    {
      data: ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"].map(
        (permission) => ({ permission, status: "granted" }),
      ),
    },
    {
      data: [
        { id: "page", name: "Selected", access_token: nonce(), tasks: ["CREATE_CONTENT"] },
        { id: "other", name: "Read only", access_token: nonce(), tasks: ["ANALYZE"] },
      ],
    },
  ]);
  assert.deepEqual(
    (await redeem("facebook", "code", nonce())).map((item) => item.id),
    ["page"],
  );
  assert.equal(calls.length, 5);
});
test("webhooks require a valid timestamp, signature and app binding", () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    event: "authorization.removed",
    user_openid: "viewer",
    client_key: "client",
  });
  const signed = (time: number) =>
    new Headers({
      "TikTok-Signature":
        "t=" +
        time +
        ",s=" +
        createHmac("sha256", secret)
          .update(time + "." + body)
          .digest("hex"),
    });
  assert.equal(verifyEvent("tiktok", body, signed(timestamp)).identity, "viewer");
  assert.throws(() => verifyEvent("tiktok", body + " ", signed(timestamp)));
  assert.throws(() => verifyEvent("tiktok", body, signed(timestamp - 600)));
  const payload = Buffer.from(
    JSON.stringify({ algorithm: "HMAC-SHA256", user_id: "viewer", issued_at: timestamp }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  assert.equal(
    verifyEvent("facebook", "signed_request=" + signature + "." + payload, new Headers()).identity,
    "viewer",
  );
  assert.throws(() => verifyEvent("facebook", "signed_request=invalid." + payload, new Headers()));
});
test("metric collectors preserve zero and keep YouTube channels separate", async () => {
  const account = {
    id: randomUUID(),
    network: "youtube" as Network,
    remoteId: "mine",
    name: "Test",
    workspaceId: randomUUID(),
    brandId: randomUUID(),
    grantId: randomUUID(),
    simulated: false,
    state: "active",
  };
  mock([
    {
      items: [
        {
          id: "mine",
          snippet: { title: "Official channel", customUrl: "@official-channel" },
          statistics: { subscriberCount: "500", hiddenSubscriberCount: true, viewCount: "501" },
          contentDetails: { relatedPlaylists: { uploads: "list" } },
        },
      ],
    },
    { items: [] },
    {
      items: [
        { id: "clip", snippet: { title: "Clip", channelId: "mine" }, statistics: { viewCount: "0" } },
        {
          id: "other",
          snippet: { title: "Unrelated", channelId: "other" },
          statistics: { viewCount: "27" },
        },
      ],
    },
    { columnHeaders: [{ name: "day" }, { name: "averageViewDuration" }], rows: [["2026-01-10", 12.5]] },
  ]);
  const result = await collectNetwork(account, token, ["clip"]);
  assert.equal(result.profileName, "Official channel");
  assert.equal(result.profileHandle, "@official-channel");
  assert.deepEqual(result.checkedVideos, { available: ["clip"], missing: [] });
  assert(!result.samples.some((row) => row.metric === "subscribers" || row.remoteId === "other"));
  assert(result.samples.some((row) => row.remoteId === "clip" && row.value === 0));
  assert(result.samples.some((row) => row.metric === "average_duration" && row.value === 12.5));
  mock([
    { followers_count: 200 },
    { data: [{ id: "1", like_count: 0, media_type: "IMAGE" }] },
    { data: [] },
  ]);
  const ig = await collectNetwork({ ...account, network: "instagram" }, token, []);
  assert(ig.samples.some((row) => row.metric === "likes" && row.value === 0));
  assert(!ig.samples.some((row) => row.metric === "reach"));
});

test("Facebook reads aggregate post insights in one call and keeps available counters without Insights", async () => {
  const account = {
    id: randomUUID(),
    network: "facebook" as const,
    remoteId: "page",
    name: "Page",
    workspaceId: randomUUID(),
    brandId: randomUUID(),
    grantId: randomUUID(),
    simulated: false,
    state: "active",
  };
  const profile = { followers_count: 51 };
  const reels = { data: [{ id: "reel", views: 70 }] };
  const metric = (name: string, value: unknown) => ({ name, values: [{ value }] });
  const calls = mock([
    profile,
    {
      data: [
        {
          id: "post",
          shares: { count: 0 },
          insights: {
            data: [
              metric("post_media_view", 524),
              metric("post_activity_by_action_type", { comment: 0, like: 3, share: 2 }),
              metric("post_reactions_by_type_total", { love: "2", like: 3 }),
            ],
          },
        },
        {
          id: "second",
          insights: {
            data: [
              metric("post_activity_by_action_type", { share: 4 }),
              metric("post_reactions_by_type_total", {}),
            ],
          },
        },
      ],
    },
    reels,
  ]);
  const result = await collectNetwork(account, token, []);
  assert.equal(result.warning, undefined);
  assert.equal(calls.length, 3);
  const fields = calls[1].url.searchParams.get("fields")!;
  assert.match(
    fields,
    /insights.metric\(post_media_view,post_activity_by_action_type,post_reactions_by_type_total\)/,
  );
  assert.doesNotMatch(fields, /(comments|reactions)\.limit/);
  assert.deepEqual(
    result.samples.map((row) => [row.remoteId, row.metric, row.value]),
    [
      [undefined, "followers", 51],
      ["post", "views", 524],
      ["post", "reactions", 5],
      ["post", "comments", 0],
      ["post", "shares", 0],
      ["second", "shares", 4],
      ["reel", "views", 70],
    ],
  );
  const denied = () => Response.json({ error: { code: 10 } }, { status: 400 });
  const fallback = mock([profile, denied(), { data: [{ id: "basic", shares: { count: 8 } }] }, reels]);
  const partial = await collectNetwork(account, token, []);
  assert.equal(partial.warning, "partial_metrics");
  assert.deepEqual(
    partial.samples.map((row) => row.value),
    [51, 8, 70],
  );
  assert(!fallback[2].url.searchParams.get("fields")?.includes("insights"));
  mock([profile, denied(), denied(), reels]);
  const restricted = await collectNetwork(account, token, []);
  assert.equal(restricted.warning, "permission_denied");
  assert.deepEqual(
    restricted.samples.map((row) => row.value),
    [51, 70],
  );
  mock([profile, new Response("{}", { status: 429 })]);
  await assert.rejects(collectNetwork(account, token, []), /rate_limited/);
});

test("TikTok thumbnails strip refresh parameters and try the smaller official image when needed", async () => {
  const { thumbnail, photoUrl } = await import("../packages/providers/profile");
  const { default: sharp } = await import("sharp");
  const base = "https://p16-common-sign.tiktokcdn-eu.com/test.jpeg";
  const signed = "x-expires=1900000000&x-signature=sample%2Btest%3D&shp=cdn~value";
  const primary = base + "?refresh_token=" + secret + "&" + signed + "&refresh_token=duplicate";
  const small = base + "?size=100&" + signed;
  assert.equal(photoUrl("tiktok", primary)?.href, base + "?" + signed);
  assert.equal(photoUrl("tiktok", primary + "&access_token=reject"), undefined);
  assert.equal(photoUrl("tiktok", primary + "&%72efresh_token=reject"), undefined);
  assert.equal(photoUrl("tiktok", base + "?refresh_token=reject"), undefined);
  assert.equal(photoUrl("youtube", primary), undefined);
  assert.equal(photoUrl("tiktok", primary.replace("eu.com/", "eu.com.invalid/")), undefined);
  const image = await sharp({ create: { width: 100, height: 100, channels: 3, background: "#143563" } })
    .jpeg()
    .toBuffer();
  const calls = mock([
    new Response(null, { status: 403 }),
    new Response(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg" } }),
  ]);
  const converted = await thumbnail("tiktok", primary, 3200, small);
  assert.ok(converted);
  assert.equal((await sharp(converted).metadata()).width, 100);
  assert.deepEqual(
    calls.map((c) => c.url.href),
    [base + "?" + signed, small],
  );
  assert.ok(
    calls.every(
      (c) => c.options.credentials === "omit" && !new Headers(c.options.headers).has("authorization"),
    ),
  );
});

test("profile photos are bounded, re-encoded and fetched without account credentials", async () => {
  const { thumbnail, profileHandle, photoUrl } = await import("../packages/providers/profile");
  const { default: sharp } = await import("sharp");
  const address = "https://yt3.ggpht.com/fixture";
  const image = await sharp({ create: { width: 220, height: 260, channels: 3, background: "#6cd8de" } })
    .withMetadata()
    .jpeg()
    .toBuffer();
  const calls = mock([
    new Response(new Uint8Array(image), { headers: { "Content-Type": "image/jpeg" } }),
    new Response("redirect", { status: 302, headers: { location: "https://example.invalid" } }),
    new Response("<svg/>", { headers: { "Content-Type": "image/png" } }),
    new Response(new Uint8Array(525000), { headers: { "Content-Type": "image/png" } }),
  ]);
  assert.equal(profileHandle("@loro-studio"), "@loro-studio");
  assert.equal(profileHandle("a/b"), undefined);
  assert.ok(photoUrl("tiktok", "https://p19-sign.tiktokcdn-us.com/image"));
  assert.ok(photoUrl("facebook", "https://scontent.xx.fbcdn.net/sample"));
  for (const url of [
    "https://example.invalid/x",
    "https://yt3.ggpht.com.invalid/x",
    "http://yt3.ggpht.com/x",
    address + "?access_token=x",
    "https://a@yt3.ggpht.com/x",
    "https://yt3.ggpht.com:8080/x",
  ])
    assert.equal(await thumbnail("youtube", url), null);
  const bytes = await thumbnail("youtube", address);
  assert.ok(bytes && bytes.length <= 24576);
  const meta = await sharp(bytes).metadata();
  assert.equal(meta.format, "webp");
  assert.equal(meta.exif, undefined);
  assert.equal(meta.height, 192);
  assert.equal(meta.width, 192);
  for (let i = 0; i < 3; i++) assert.equal(await thumbnail("youtube", address), undefined);
  assert.equal(calls.length, 4);
  for (const { options } of calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "manual");
    assert.equal(new Headers(options.headers).has("authorization"), false);
  }
});
