import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fixture } from "./fixture";
import { closeDb, first, pool } from "../../packages/db/index";
import {
  beginUpload,
  completeUpload,
  uploadUrl,
  readUrl,
  removeObject,
} from "../../packages/core/storage";
import { workMedia } from "../../apps/worker/media";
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
  await Promise.all(
    [row.object_key, row.preview_key, `incoming/${actor.workspaceId}/${mediaId}`].map(removeObject),
  );
});
