import { test, after } from "node:test";
import { randomUUID, randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { storage, bucket, removeObject } from "../../packages/core/storage";
import { execute } from "../../packages/core/operations";
import { nonce, seal } from "../../packages/core/security";
import { closeDb, first, pool } from "../../packages/db/index";
import { providerScopes } from "../../packages/providers/accounts";
import { live } from "../../packages/providers/live";
import { deliverOne } from "../../apps/worker/queue";
import { fixture } from "./fixture";
after(closeDb);

test("native YouTube requires verified update access, checks the exact booking and verifies a lost cancellation reply", async (t) => {
  const context = await fixture(),
    oldEnv = { ...process.env },
    originalFetch = globalThis.fetch;
  const { actor, brandId, workspaceId } = context;
  const key = "verified/" + workspaceId + "/" + randomUUID() + "/clip.mp4";
  t.after(async () => {
    process.env = oldEnv;
    globalThis.fetch = originalFetch;
    await removeObject(key);
    await context.dispose();
  });
  const accountId = await context.addAccount("success", "youtube"),
    mediaId = randomUUID(),
    grantId = randomUUID();
  const bytes = randomBytes(2048);
  await storage().send(
    new PutObjectCommand({ Bucket: bucket(), Key: key, Body: bytes, ContentType: "video/mp4" }),
  );
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  await pool().query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime,status,duration_ms,width,height) VALUES($1,$2,$3,'clip.mp4',$4,$5,'video/mp4','ready',4000,720,1280)",
    [mediaId, workspaceId, brandId, key, bytes.length],
  );
  Object.assign(process.env, { LIVE_PROVIDERS: "youtube", YOUTUBE_NATIVE_SCHEDULE: "true" });
  const scopes = providerScopes("youtube");
  const auth = { token: nonce(), refresh: nonce(), scopes, scopesVerified: true };
  await pool().query(
    `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,scopes_verified) VALUES($1,$2,$3,'youtube','channel',$4,$5,true)`,
    [grantId, workspaceId, brandId, seal(auth, "grant:" + grantId), scopes.slice(0, -1)],
  );
  await pool().query("UPDATE social_accounts SET remote_id='channel',grant_id=$1 WHERE id=$2", [
    grantId,
    accountId,
  ]);
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: {
      title: "Controlled native schedule",
      mediaIds: [mediaId],
      targets: [{ accountId, privacy: "public", madeForKids: false, synthetic: false }],
    },
  });
  const piece = { brandId, postId, revision: 1 };
  assert.equal((await execute(actor, "preview_post", piece)).nativeEligible, false);
  const at = new Date(Date.now() + 3600000).toISOString();
  const firstBooking = await execute(actor, "schedule_post", {
    ...piece,
    at,
    timezone: "UTC",
    requestId: randomUUID(),
  });
  assert.equal(
    (await first(pool(), "SELECT native_at FROM post_targets WHERE post_id=$1 AND revision=$2", [
      postId,
      firstBooking.revision,
    ]))!.native_at,
    null,
  );
  await pool().query("UPDATE oauth_grants SET scopes=$2 WHERE id=$1", [grantId, scopes]);
  assert.equal((await execute(actor, "preview_post", piece)).nativeEligible, true);
  const booked = await execute(actor, "reschedule_post", {
    ...piece,
    at,
    timezone: "UTC",
    requestId: randomUUID(),
  });
  assert.equal(booked.revision, 2);
  const due = new Date(Date.parse(at) - 900000);
  assert.equal(await deliverOne({ live, workspaceId, now: new Date(+due - 1000) }), false);
  let remoteTime: string | undefined = at,
    uploads = 0,
    changes = 0,
    checks = 0;
  let channel = "channel";
  let duringCancellation: (() => Promise<void>) | undefined;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://www.googleapis.com");
    if (duringCancellation) await duringCancellation();
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer " + auth.token);
    if (init.method === "POST") {
      const config = JSON.parse(String(init.body));
      assert.equal(config.status.privacyStatus, "private");
      assert.equal(config.status.publishAt, at);
      return new Response(null, {
        status: 200,
        headers: { location: "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=sample" },
      });
    }
    if (url.searchParams.has("upload_id")) {
      assert.equal(init.method, "PUT");
      const body = Buffer.from(await new Response(init.body).arrayBuffer());
      assert.deepEqual(body, bytes);
      uploads++;
      return Response.json({ id: "video" });
    }
    if (init.method === "PUT") {
      changes++;
      const change = JSON.parse(String(init.body));
      assert.equal(change.id, "video");
      assert.equal(change.status.privacyStatus, "private");
      assert.equal(change.status.publishAt, undefined);
      remoteTime = undefined;
      throw new Error("Network closed after server committed the change");
    }
    checks++;
    return Response.json({
      items: [
        {
          id: "video",
          snippet: { channelId: channel },
          status: { uploadStatus: "processed", privacyStatus: "private", publishAt: remoteTime },
        },
      ],
    });
  };
  assert.equal(await deliverOne({ live, workspaceId, now: due }), true);
  const status = () => execute(actor, "get_post_results", { brandId, postId });
  assert.equal((await status()).state, "processing");
  assert.equal(uploads, 1);
  const monitor = await execute(actor, "get_operations", { brandId });
  assert.equal(monitor.nativeCount, 1);
  assert.equal(monitor.native[0].started, true);
  const cancel = { brandId, postId, revision: 2, requestId: randomUUID() };
  const unlocked = async () => {
    await pool().query("SELECT id FROM posts WHERE id=$1 FOR UPDATE NOWAIT", [postId]);
    await pool().query("SELECT id FROM post_targets WHERE post_id=$1 FOR UPDATE NOWAIT", [postId]);
  };
  duringCancellation = unlocked;
  channel = "unrelated";
  await assert.rejects(execute(actor, "cancel_schedule", cancel), /remote_schedule_changed/);
  channel = "channel";
  remoteTime = new Date(Date.parse(at) + 3600000).toISOString();
  await assert.rejects(execute(actor, "cancel_schedule", cancel), /remote_schedule_changed/);
  assert.equal(changes, 0);
  assert.equal((await status()).state, "processing");
  // A paused or revoked grant can move a remote reservation to manual review.
  await pool().query(
    "UPDATE post_targets SET state='action_required',error_code='approval_revoked' WHERE post_id=$1 AND revision=2",
    [postId],
  );
  assert.equal((await status()).state, "action_required");
  remoteTime = at;
  duringCancellation = async () => {
    await unlocked();
    await pool().query(
      "UPDATE social_accounts SET authorization_version=authorization_version+1 WHERE id=$1",
      [accountId],
    );
  };
  await assert.rejects(execute(actor, "cancel_schedule", cancel), /publish_permission/);
  assert.equal(changes, 0);
  duringCancellation = async () => {
    duringCancellation = unlocked;
    await unlocked();
    await assert.rejects(execute(actor, "cancel_schedule", cancel), /delivery_started/);
  };
  await execute(actor, "cancel_schedule", cancel);
  await execute(actor, "cancel_schedule", cancel);
  assert.equal((await status()).state, "cancelled");
  assert.equal(changes, 1);
  assert.equal(checks, 6);
  assert.equal(
    (
      await pool().query(
        "SELECT lease_id,lease_until FROM post_targets WHERE post_id=$1 AND revision=2",
        [postId],
      )
    ).rows[0].lease_id,
    null,
  );
  assert.equal((await execute(actor, "get_operations", { brandId })).nativeCount, 0);
  await assert.rejects(
    execute(actor, "delete_draft", { ...cancel, requestId: randomUUID() }),
    /delivery_started/,
  );
  assert.equal(await deliverOne({ live, workspaceId, now: new Date(Date.parse(at) + 1) }), false);
});
