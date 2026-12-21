import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { execute } from "../../packages/core/operations";
import { fixture } from "./fixture";
import { closeDb, first, pool } from "../../packages/db/index";
import {
  beginUpload,
  completeUpload,
  uploadUrl,
  readUrl,
  removeObject,
} from "../../packages/core/storage";
import { workMedia, purgeIncoming } from "../../apps/worker/media";
after(closeDb);
test("a verified video is immutable even if a temporary upload URL is replayed", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { brandId, actor } = context;
  const bytes = execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=teal:s=320x480:r=24:d=3",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  const requestId = randomUUID();
  const { mediaId } = await beginUpload(pool(), actor, {
    brandId,
    requestId,
    name: "clip.mp4",
    size: bytes.length,
    mime: "video/mp4",
  });
  const upload = await uploadUrl(pool(), actor, brandId, mediaId);
  const put = (body: Buffer) =>
    fetch(upload.url, { method: "PUT", body: new Uint8Array(body), headers: upload.headers });
  assert.equal((await put(bytes)).status, 200);
  await completeUpload(pool(), actor, { brandId, mediaId, requestId });
  await workMedia();
  const row = await first(pool(), "SELECT * FROM media_assets WHERE id=$1", [mediaId]);
  assert.equal(row?.status, "ready", row?.error_code);
  assert.equal(row.width, 320);
  assert.equal(row.height, 480);
  assert.equal(row.duration_ms, 3000);
  const url = await readUrl(row.object_key);
  assert.equal((await fetch(url.split("?")[0])).status, 403);
  await put(Buffer.alloc(bytes.length));
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
  await pool().query("UPDATE media_assets SET purge_incoming_at=now() WHERE id=$1", [mediaId]);
  await purgeIncoming();
  const expired = await readUrl(`incoming/${actor.workspaceId}/${mediaId}`);
  assert.equal((await fetch(expired)).status, 404);
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes);
  await Promise.all(
    [row.object_key, row.preview_key, `incoming/${actor.workspaceId}/${mediaId}`].map(removeObject),
  );
});

test("a workspace cannot exceed concurrent upload or byte reservations, including parallel clients", async (t) => {
  const context = await fixture();
  const original = { ...process.env };
  t.after(async () => {
    process.env = original;
    await context.dispose();
  });
  const { actor, brandId } = context;
  process.env.MAX_PENDING_UPLOADS = "2";
  process.env.MAX_STORAGE_MB = "1";
  const reserve = (size: number) =>
    execute(actor, "create_upload", {
      brandId,
      requestId: randomUUID(),
      mime: "image/jpeg",
      name: "file.jpg",
      size,
    });
  const results = await Promise.allSettled([reserve(700000), reserve(700000)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.code,
    "storage_quota",
  );
  await reserve(4000);
  await assert.rejects(reserve(4000), /too_many_uploads/);
});
test("disguised files never reach the verified library, expired and invalid uploads are reclaimed", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor, brandId } = context;
  const bytes = Buffer.from("This is text pretending to be a movie.");
  const upload = await execute(actor, "create_upload", {
    brandId,
    requestId: randomUUID(),
    mime: "video/mp4",
    name: "bad.mp4",
    size: bytes.length,
  });
  const { mediaId } = upload;
  assert.equal(
    (await fetch(upload.url, { method: "PUT", body: new Uint8Array(bytes), headers: upload.headers }))
      .status,
    200,
  );
  await execute(actor, "complete_upload", { brandId, mediaId, requestId: randomUUID() });
  assert.equal(await workMedia(), true);
  const status = async () =>
    (await first(pool(), "SELECT status FROM media_assets WHERE id=$1", [mediaId]))?.status;
  assert.equal(await status(), "invalid");
  const accountId = await context.addAccount();
  await assert.rejects(
    execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { targets: [{ accountId }], mediaIds: [mediaId] },
    }),
    /media_not_ready/,
  );
  await pool().query("UPDATE media_assets SET created_at=now()-interval '2 days' WHERE id=$1", [
    mediaId,
  ]);
  assert.equal(await workMedia(), true);
  assert.equal(await status(), "deleted");
  const abandoned = await execute(actor, "create_upload", {
    brandId,
    requestId: randomUUID(),
    mime: "video/mp4",
    name: "expired.mp4",
    size: bytes.length,
  });
  await pool().query("UPDATE media_assets SET created_at=now()-interval '70 minutes' WHERE id=$1", [
    abandoned.mediaId,
  ]);
  await assert.rejects(uploadUrl(pool(), actor, brandId, abandoned.mediaId), /upload_expired/);
  await assert.rejects(
    execute(actor, "complete_upload", { brandId, mediaId: abandoned.mediaId, requestId: randomUUID() }),
    /upload_expired/,
  );
  assert.equal(await workMedia(), true);
});
