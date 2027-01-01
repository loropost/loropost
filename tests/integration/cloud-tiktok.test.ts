import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { fixture } from "./fixture";
import { first, pool, closeDb } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { seal, nonce, grant, authenticate } from "../../packages/core/security";
import { serveVideo, readRange, videoSource } from "../../packages/core/tiktok-transfer";
import { deliverOne } from "../../apps/worker/queue";
import { live } from "../../packages/providers/live";
import { storage, bucket } from "../../packages/core/storage";
import { workspaceNetworks } from "../../packages/core/cloud/networks";
import type { Delivery } from "../../packages/providers/delivery";
after(closeDb);

test("TikTok Direct Post checks latest preferences, requires review and exposes only the approved file while processing", async (t) => {
  process.env.DEPLOYMENT_MODE = "cloud";
  const room = await fixture(true);
  t.after(room.dispose);
  const { actor, brandId, workspaceId } = room;
  const originalFetch = globalThis.fetch;
  const previous = process.env;
  process.env = {
    ...previous,
    LIVE_PROVIDERS: "tiktok",
    TIKTOK_MODE: "direct",
    TIKTOK_AUDITED: "false",
    APP_URL: "https://studio.example.org",
    TIKTOK_PULL_PREFIX: "https://studio.example.org/api/transfers/tiktok/",
    CLOUD_PUBLIC_PROVIDERS: "tiktok",
  };
  const id = randomUUID(),
    key = workspaceId + "/" + id;
  const client = storage(),
    Bucket = bucket(),
    body = Buffer.alloc(5000, 17);
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = previous;
    await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
  });
  await client.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: "video/mp4" }));
  const accountId = await room.addAccount("success", "tiktok"),
    gid = randomUUID(),
    token = nonce();
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  await pool().query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime,status,duration_ms,width,height) VALUES($1,$2,$3,'clip.mp4',$4,$5,'video/mp4','ready',4000,720,1280)",
    [id, workspaceId, brandId, key, body.length],
  );
  await pool().query(
    `WITH approved AS (INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,scopes_verified)
    VALUES($4,$1,$2,'tiktok','example',$5,'{video.publish}',true) RETURNING id)
    UPDATE social_accounts SET grant_id=(SELECT id FROM approved) WHERE id=$3`,
    [
      workspaceId,
      brandId,
      accountId,
      gid,
      seal({ token, scopes: ["video.publish"], scopesVerified: true }, "grant:" + gid),
    ],
  );
  let link = "",
    creators = 0,
    init = 0;
  let maxSeconds = 3,
    changeAttempt = false,
    loseResponse = false;
  globalThis.fetch = async (input, params) => {
    const url = new URL(String(input));
    assert.equal(url.hostname, "open.tiktokapis.com");
    if (url.pathname.endsWith("/creator_info/query/")) {
      creators++;
      if (changeAttempt)
        await pool().query("UPDATE post_targets SET attempt=attempt+1 WHERE post_id=$1", [post.postId]);
      return Response.json({
        data: {
          creator_username: "palm",
          creator_nickname: "Palm Studio",
          privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
          comment_disabled: true,
          duet_disabled: true,
          stitch_disabled: true,
          max_video_post_duration_sec: maxSeconds,
        },
      });
    }
    if (url.pathname.endsWith("/video/init/")) {
      init++;
      const data = JSON.parse(String(params?.body));
      assert.equal(data.source_info.source, "PULL_FROM_URL");
      assert.equal(data.post_info.privacy_level, "SELF_ONLY");
      assert.equal(data.post_info.disable_comment, true);
      link = data.source_info.video_url;
      if (loseResponse) throw new Error("test transport interrupted after init");
      return Response.json({ data: { publish_id: "test_publisher" } });
    }
    assert(url.pathname.endsWith("/status/fetch/"));
    return Response.json({ data: { status: "PUBLISH_COMPLETE" } });
  };
  const draft = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Sunlight", mediaIds: [id], targets: [{ accountId, privacy: "SELF_ONLY" }] },
  });
  const post = { brandId, postId: draft.postId, revision: 1 };
  const approve = { ...post, requestId: randomUUID(), creatorMode: "direct" };
  await assert.rejects(execute(actor, "publish_now", approve), /review_required/);
  const tooLong = await execute(actor, "preview_post", post);
  assert.equal(tooLong.valid, false, JSON.stringify(tooLong.issues));
  assert.equal(tooLong.issues[0].code, "invalid_duration");
  maxSeconds = 60;
  const reviewed = await execute(actor, "preview_post", post);
  assert(reviewed.valid);
  assert.match(reviewed.variants[0].account, /Palm Studio/);
  const machine = await grant(pool(), actor, {
    kind: "token",
    brandId,
    label: "machine",
    audience: "api",
    scopes: ["read", "publish"],
    seconds: 600,
  });
  await assert.rejects(
    execute(await authenticate(machine.token, "api"), "publish_now", approve),
    /validation_failed/,
  );
  assert.equal(init, 0);
  await execute(actor, "publish_now", approve);
  const retry = { ...approve, requestId: randomUUID(), accountIds: [accountId] };
  await assert.rejects(
    execute(actor, "preview_post", { ...post, retryAccountId: accountId }),
    /not_retryable/,
  );
  // Emulate a definitive failure before any provider has accepted bytes.
  await pool().query(
    "UPDATE post_targets SET state='failed',run_at=NULL,error_code='permission_denied' WHERE post_id=$1",
    [post.postId],
  );
  await assert.rejects(execute(actor, "retry_failed_targets", retry), /review_required/);
  await assert.rejects(
    execute(actor, "retry_failed_targets", { ...retry, creatorMode: undefined }),
    /consent_required/,
  );
  changeAttempt = true;
  await assert.rejects(
    execute(actor, "preview_post", { ...post, retryAccountId: accountId }),
    /stale_revision/,
  );
  changeAttempt = false;
  await assert.rejects(execute(actor, "retry_failed_targets", retry), /review_required/);
  await execute(actor, "preview_post", { ...post, retryAccountId: accountId });
  await pool().query(
    "UPDATE social_accounts SET authorization_version=authorization_version+1 WHERE id=$1",
    [accountId],
  );
  await assert.rejects(execute(actor, "retry_failed_targets", retry), /review_required/);
  const retryPreview = await execute(actor, "preview_post", { ...post, retryAccountId: accountId });
  assert(retryPreview.valid);
  assert.equal(retryPreview.variants.length, 1);
  await assert.rejects(
    execute(await authenticate(machine.token, "api"), "retry_failed_targets", retry),
    /consent_required/,
  );
  await execute(actor, "retry_failed_targets", retry);
  assert.equal(
    (await pool().query("SELECT 1 FROM creator_reviews WHERE grant_id=$1", [actor.grantId])).rowCount,
    0,
  );
  assert(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 2000) }));
  assert.equal(creators, 6);
  assert.equal(init, 1);
  assert(link.startsWith("https://studio.example.org/api/transfers/tiktok/video.mp4?ticket="));
  for (const privateValue of [key, token, gid, workspaceId]) assert(!link.includes(privateValue));
  const head = await serveVideo(new Request(link, { method: "HEAD" }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), String(body.length));
  assert.equal(head.headers.get("location"), null);
  assert.equal((await serveVideo(new Request(link + "x"))).status, 404);
  assert.equal((await serveVideo(new Request(link + ".extra", { method: "HEAD" }))).status, 404);
  const stopped = new AbortController();
  stopped.abort();
  assert.equal(
    (await serveVideo(new Request(link, { signal: stopped.signal, method: "HEAD" }))).status,
    404,
  );
  process.env.DISABLE_DELIVERIES = "true";
  assert.equal((await serveVideo(new Request(link, { method: "HEAD" }))).status, 404);
  process.env.DISABLE_DELIVERIES = "false";
  await pool().query("UPDATE post_targets SET attempt=attempt+1 WHERE post_id=$1", [post.postId]);
  assert.equal((await serveVideo(new Request(link, { method: "HEAD" }))).status, 404);
  await pool().query("UPDATE post_targets SET attempt=attempt-1 WHERE post_id=$1", [post.postId]);
  assert.equal((await serveVideo(new Request(link + "&anything=1"))).status, 404);
  await pool().query(
    "UPDATE social_accounts SET authorization_version=authorization_version+1 WHERE id=$1",
    [accountId],
  );
  assert.equal((await serveVideo(new Request(link, { method: "HEAD" }))).status, 404);
  await pool().query(
    "UPDATE social_accounts SET authorization_version=authorization_version-1 WHERE id=$1",
    [accountId],
  );
  const whole = await serveVideo(new Request(link));
  assert.equal(whole.status, 200);
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), body);
  for (const [range, size] of [
    ["bytes=7-12", 6],
    ["bytes=-101", 101],
    ["bytes=4999-", 1],
  ] as const) {
    const piece = await serveVideo(new Request(link, { headers: { range } }));
    assert.equal(piece.status, 206);
    assert.deepEqual(Buffer.from(await piece.arrayBuffer()), Buffer.alloc(size, 17));
  }
  assert.equal(
    (await serveVideo(new Request(link, { headers: { range: "bytes=5500-9000" } }))).status,
    416,
  );
  assert.equal(
    (await serveVideo(new Request(link, { headers: { range: "bytes=1-2,3-4" } }))).status,
    416,
  );
  await pool().query(
    "UPDATE cloud_workspaces SET status='active',paid_until=now()+interval '1 day' WHERE workspace_id=$1",
    [workspaceId],
  );
  assert.deepEqual(await workspaceNetworks(pool(), workspaceId), []);
  assert.equal((await serveVideo(new Request(link, { method: "HEAD" }))).status, 404);
  await pool().query(
    "UPDATE cloud_workspaces SET status='internal',suspended_at=now() WHERE workspace_id=$1",
    [workspaceId],
  );
  assert.equal((await serveVideo(new Request(link))).status, 404);
  await pool().query("UPDATE cloud_workspaces SET suspended_at=NULL WHERE workspace_id=$1", [
    workspaceId,
  ]);
  assert(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 30000) }));
  assert.equal(init, 1);
  const result = await first(pool(), "SELECT error_code FROM post_targets WHERE post_id=$1", [
    post.postId,
  ]);
  assert.equal(result?.error_code, "private_or_moderating");
  assert.equal((await serveVideo(new Request(link))).status, 404);
  // A pull-from-URL request can already be downloading without returning its
  // publish_id. An ambiguous init must never automatically post again.
  loseResponse = true;
  const copied = await execute(actor, "duplicate_post", {
    brandId,
    postId: draft.postId,
    requestId: randomUUID(),
  });
  const second = { ...post, postId: copied.postId };
  assert.equal((await execute(actor, "preview_post", second)).valid, true);
  await execute(actor, "publish_now", { ...second, requestId: randomUUID(), creatorMode: "direct" });
  assert(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 2000) }));
  const pending = await first(
    pool(),
    "SELECT state, run_at,checkpoint FROM post_targets WHERE post_id=$1",
    [second.postId],
  );
  assert.equal(pending?.state, "uncertain");
  assert.equal(pending.run_at, null);
  assert(pending.checkpoint);
  assert.equal(await deliverOne({ live, workspaceId, now: new Date(Date.now() + 60000) }), false);
  assert.equal(init, 2);
});

test("only a matching verified storage prefix can bypass the relay", async (t) => {
  const previous = process.env;
  t.after(() => {
    process.env = previous;
  });
  process.env = {
    ...previous,
    DEPLOYMENT_MODE: "cloud",
    APP_URL: "https://app.example.org",
    S3_PUBLIC_ENDPOINT: "https://media.example.org",
    TIKTOK_PULL_PREFIX: "https://other.example.org/",
  };
  const task = { network: "tiktok" } as Delivery;
  const item = {
    id: randomUUID(),
    size: 100,
    key: "owned/media.mp4",
    mime: "video/mp4",
    durationMs: 5000,
  };
  await assert.rejects(videoSource(task, item), /tiktok_media_unverified/);
  process.env.TIKTOK_PULL_PREFIX = "https://media.example.org/" + bucket() + "/";
  const link = new URL((await videoSource(task, item))!);
  assert.equal(link.hostname, "media.example.org");
  assert(link.searchParams.has("X-Amz-Signature"));
  assert.equal(readRange("bytes=-0", 1234), undefined);
});
