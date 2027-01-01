import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { execute } from "../../packages/core/operations";
import { fixture } from "./fixture";
import { closeDb, first, pool } from "../../packages/db/index";
import {
  beginUpload,
  storage,
  bucket,
  completeUpload,
  uploadUrl,
  readUrl,
  removeObject,
} from "../../packages/core/storage";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { workMedia, purgeIncoming, purgeStaging } from "../../apps/worker/media";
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
test("a video with another codec is refused before any decoder reads it", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor, brandId } = context;
  const command =
    "-v error -f lavfi -i testsrc2=s=320x240:r=10:d=1 -c:v mpeg4 -movflags frag_keyframe+empty_moov -f mp4 pipe:1";
  const bytes = execFileSync("ffmpeg", command.split(" "));
  const { mediaId, url, headers } = await execute(actor, "create_upload", {
    brandId,
    requestId: randomUUID(),
    mime: "video/mp4",
    name: "old.mp4",
    size: bytes.length,
  });
  assert((await fetch(url, { method: "PUT", body: new Uint8Array(bytes), headers })).ok);
  await execute(actor, "complete_upload", { brandId, mediaId, requestId: randomUUID() });
  await workMedia();
  const row = await first(pool(), "SELECT status,error_code FROM media_assets WHERE id=$1", [mediaId]);
  assert.deepEqual({ ...row }, { status: "invalid", error_code: "unsupported_codec" });
});
test("an interrupted verification leaves only its own private copies eligible for cleanup", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor, brandId, workspaceId } = context;
  const mediaId = randomUUID(),
    leaseId = randomUUID(),
    original = "incoming/" + workspaceId + "/" + mediaId,
    key = "verified/" + workspaceId + "/" + mediaId + "/" + randomUUID();
  await pool().query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,mime,size_bytes,status,lease_id,lease_until) VALUES($1,$2,$3,'image.jpg',$4,'image/jpeg',30,'verifying',$5,now()+interval '1 minute')",
    [mediaId, workspaceId, brandId, original, leaseId],
  );
  await pool().query(
    "INSERT INTO media_staging(lease_id,media_id,object_key,collect_at) VALUES($1,$2,$3,now())",
    [leaseId, mediaId, key],
  );
  for (const Key of [key, key + ".jpg", original])
    await storage().send(new PutObjectCommand({ Bucket: bucket(), Key, Body: Buffer.alloc(30) }));
  const exists = async (name: string) => (await fetch(await readUrl(name))).ok;
  try {
    await purgeStaging();
    assert(await exists(key));
    await pool().query("UPDATE media_assets SET lease_until=now()-interval '2 minutes' WHERE id=$1", [
      mediaId,
    ]);
    await purgeStaging();
    assert(!(await exists(key)));
    assert(!(await exists(key + ".jpg")));
    assert(await exists(original));
    assert.equal(
      (await execute(actor, "list_media", { brandId, mediaId })).items[0].status,
      "verifying",
    );
  } finally {
    await Promise.all([key, key + ".jpg", original].map(removeObject));
  }
});

test("an upload check holds no SQL locks during storage I/O and rechecks the grant before promotion", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const { actor, brandId } = room;
  const { mediaId } = await execute(actor, "create_upload", {
    brandId,
    requestId: randomUUID(),
    name: "file.jpg",
    mime: "image/jpeg",
    size: 256,
  });
  let unlocked = false;
  t.mock.method(storage(), "send", async () => {
    await pool().query("SELECT 1 FROM media_assets WHERE id=$1 FOR UPDATE NOWAIT", [mediaId]);
    await pool().query("SELECT 1 FROM access_grants WHERE id=$1 FOR UPDATE NOWAIT", [actor.grantId]);
    unlocked = true;
    await pool().query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [actor.grantId]);
    return { ContentLength: 256, ContentType: "image/jpeg" };
  });
  const result = await execute(actor, "complete_upload", {
    brandId,
    mediaId,
    requestId: randomUUID(),
  }).catch((error: Error) => error.message);
  assert(unlocked);
  assert.equal(result, "unauthorized");
  assert.equal(
    (await first(pool(), "SELECT status FROM media_assets WHERE id=$1", [mediaId]))?.status,
    "uploading",
  );
});

test("a broken storage key never blocks the rest of a cleanup batch", async (t) => {
  const room = await fixture();
  t.after(room.dispose);
  const a = randomUUID(),
    b = randomUUID();
  await pool().query(
    `INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,mime,size_bytes,status,purge_incoming_at)
    VALUES($1::uuid,$3,$4,'first','first-'||$1::text,'image/jpeg',30,'invalid',now()-interval '2 minutes'),
          ($2::uuid,$3,$4,'second','second-'||$2::text,'image/jpeg',30,'invalid',now()-interval '1 minute')`,
    [a, b, room.workspaceId, room.brandId],
  );
  await pool().query(
    `INSERT INTO media_staging(lease_id,media_id,object_key,collect_at)
      VALUES(gen_random_uuid(),$1::uuid,'verified/'||$1::text,now()-interval '2 minutes'),
            (gen_random_uuid(),$2::uuid,'verified/'||$2::text,now()-interval '1 minute')`,
    [a, b],
  );
  t.mock.method(storage(), "send", async (command: { input: { Key: string } }) => {
    if (command.input.Key.includes(a)) throw new Error("offline");
    return {};
  });
  await assert.rejects(purgeIncoming());
  const pending = async () =>
    (
      await pool().query(
        "SELECT id FROM media_assets WHERE workspace_id=$1 AND purge_incoming_at IS NOT NULL",
        [room.workspaceId],
      )
    ).rows;
  assert.deepEqual(await pending(), [{ id: a }]);
  await assert.rejects(purgeStaging());
  assert.deepEqual(
    (await pool().query("SELECT media_id FROM media_staging WHERE media_id=ANY($1::uuid[])", [[a, b]]))
      .rows,
    [{ media_id: a }],
  );
});
