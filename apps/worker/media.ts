import { mkdtemp, rm, stat } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { PutObjectCommand, CopyObjectCommand } from "@aws-sdk/client-s3";
import { first, pool } from "../../packages/db/index";
import { storage, bucket, getObject, removeObject, objectBody } from "../../packages/core/storage";
import { ensure, AppError } from "../../packages/core/security";
const run = promisify(execFile);
const options = {
  timeout: 45000,
  killSignal: "SIGKILL" as const,
  maxBuffer: 64000,
  env: { PATH: process.env.PATH, LANG: "C", NODE_ENV: process.env.NODE_ENV },
};
async function put(key: string, path: string, mime: string, size: number) {
  const stream = createReadStream(path);
  try {
    await storage().send(
      new PutObjectCommand({
        Key: key,
        Bucket: bucket(),
        ContentType: mime,
        Body: stream,
        ContentLength: size,
        CacheControl: "private, no-store",
      }),
      { abortSignal: AbortSignal.timeout(120000) },
    );
  } finally {
    stream.destroy();
  }
}
type MediaRow = {
  id: string;
  workspace_id: string;
  size_bytes: string;
  mime: string;
  object_key: string;
  preview_key: string | null;
  status: string;
  lease_id: string;
  verification_attempts: number;
};
// Claims cover at most twelve objects. Keep the parallelism bounded and
// commit successful deletions even when another tenant's object fails.
async function removeBatch(entries: { id: string; keys: string[] }[]) {
  const removed: string[] = [];
  for (let offset = 0; offset < entries.length; offset += 3) {
    await Promise.all(
      entries.slice(offset, offset + 3).map(async (entry) => {
        const results = await Promise.allSettled(entry.keys.map(removeObject));
        if (results.every((result) => result.status === "fulfilled")) removed.push(entry.id);
      }),
    );
  }
  return removed;
}
export async function purgeStaging() {
  const rows = await pool().query(`WITH claim AS (
   SELECT s.lease_id FROM media_staging s JOIN media_assets a ON a.id=s.media_id
   WHERE s.collect_at<=now() AND a.object_key<>s.object_key
   AND (a.lease_id IS DISTINCT FROM s.lease_id OR a.lease_until<now())
   ORDER BY s.collect_at FOR UPDATE OF s SKIP LOCKED LIMIT 12)
   UPDATE media_staging s SET collect_at=now()+interval '10 minutes' FROM claim WHERE claim.lease_id=s.lease_id RETURNING s.*`);
  const removed = await removeBatch(
    rows.rows.map((item) => ({ id: item.lease_id, keys: [item.object_key, item.object_key + ".jpg"] })),
  );
  if (removed.length)
    await pool().query("DELETE FROM media_staging WHERE lease_id=ANY($1::uuid[])", [removed]);
  ensure(removed.length === rows.rows.length, "storage_unavailable", 503);
  return rows.rows.length === 12;
}
export async function purgeIncoming() {
  const claimed = await pool().query(
    `WITH keys AS (
      SELECT id FROM media_assets WHERE purge_incoming_at<=now() AND status IN ('deleted','ready','invalid')
      ORDER BY purge_incoming_at FOR UPDATE SKIP LOCKED LIMIT 12)
    UPDATE media_assets m SET purge_incoming_at=now()+interval '10 minutes'
    FROM keys WHERE m.id=keys.id RETURNING m.workspace_id,m.id`,
  );
  const removed = await removeBatch(
    claimed.rows.map((item) => ({ id: item.id, keys: [`incoming/${item.workspace_id}/${item.id}`] })),
  );
  if (removed.length)
    await pool().query("UPDATE media_assets SET purge_incoming_at=NULL WHERE id=ANY($1::uuid[])", [
      removed,
    ]);
  ensure(removed.length === claimed.rows.length, "storage_unavailable", 503);
  return claimed.rows.length === 12;
}
export async function workMedia() {
  const row = await first<MediaRow>(
    pool(),
    `WITH claim AS (
 SELECT id FROM media_assets WHERE (status IN ('verifying','deleting') OR (status='uploading' AND created_at<now()-interval '1 hour') OR (status='invalid' AND created_at<now()-interval '1 day'))
 AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
 UPDATE media_assets m SET lease_id=gen_random_uuid(),lease_until=now()+interval '8 minutes',
 verification_attempts=least(verification_attempts+1,100),
 status=CASE WHEN status IN ('uploading','invalid') THEN 'deleting' ELSE status END FROM claim WHERE m.id=claim.id RETURNING m.*`,
  );
  if (!row) return false;
  if (row.status === "deleting") {
    await removeObject(row.object_key);
    if (row.preview_key) await removeObject(row.preview_key);
    await pool().query(
      "UPDATE media_assets SET status='deleted',name='deleted',lease_until=NULL,lease_id=NULL,sha256=NULL WHERE id=$1 AND lease_id=$2",
      [row.id, row.lease_id],
    );
    return true;
  }
  const folder = await mkdtemp(join(tmpdir(), "loropost-"));
  const file = join(folder, "input"),
    preview = join(folder, "preview.jpg");
  const key = `verified/${row.workspace_id}/${row.id}/${randomUUID()}`,
    thumbnail = key + ".jpg";
  let phase: "storage" | "media" = "storage";
  try {
    await pool().query("INSERT INTO media_staging(lease_id,media_id,object_key) VALUES($1,$2,$3)", [
      row.lease_id,
      row.id,
      key,
    ]);
    const size = Number(row.size_bytes);
    ensure(
      size <= Math.min(2048, Number(process.env.MAX_UPLOAD_MB || 512)) * 1048576,
      "size_mismatch",
      422,
    );
    // Copy first, then inspect that exact private object. Replaying a signed PUT can
    // change the incoming object but cannot alter the bytes approved by verification.
    const copy = process.env.S3_COPY_ON_VERIFY !== "false";
    if (copy)
      await storage().send(
        new CopyObjectCommand({
          Bucket: bucket(),
          Key: key,
          CopySource: bucket() + "/" + row.object_key,
          MetadataDirective: "REPLACE",
          ContentType: row.mime,
          CacheControl: "private, no-store",
        }),
        { abortSignal: AbortSignal.timeout(120000) },
      );
    const download = AbortSignal.timeout(120000);
    const object = await getObject(copy ? key : row.object_key, undefined, download);
    let total = 0;
    const hash = createHash("sha256");
    await pipeline(
      objectBody(object, size, "size_mismatch"),
      new Transform({
        transform(chunk, _, next) {
          total += chunk.length;
          if (total > size) return next(new AppError("size_mismatch"));
          hash.update(chunk);
          next(null, chunk);
        },
      }),
      createWriteStream(file, { flags: "wx", mode: 0o600 }),
      { signal: download },
    );
    ensure(total === size, "size_mismatch", 422);
    phase = "media";
    const video = row.mime === "video/mp4";
    const demuxer = video ? "mov" : row.mime === "image/jpeg" ? "jpeg_pipe" : "png_pipe";
    const input = [
      "-v",
      "error",
      // Any other decoder stays closed, so a file cannot choose which one reads it.
      "-codec_whitelist",
      video ? "h264,aac" : row.mime === "image/jpeg" ? "mjpeg" : "png",
      "-max_alloc",
      "134217728",
      "-protocol_whitelist",
      "file",
      "-threads",
      "1",
      "-f",
      demuxer,
      "-i",
      file,
    ];
    const { stdout } = await run(
      "ffprobe",
      [
        ...input,
        "-of",
        "json",
        "-show_entries",
        "stream=codec_name,codec_type,width,height:format=duration",
      ],
      options,
    ).catch((error) => {
      if (String(error?.stderr).includes("not on whitelist"))
        throw new AppError("unsupported_codec", 422);
      throw error;
    });
    const info = JSON.parse(stdout);
    const stream = info.streams?.find((item: { codec_type: string }) => item.codec_type === "video");
    const codec = stream?.codec_name,
      width = Number(stream?.width),
      height = Number(stream?.height);
    const duration = video ? Math.round(Number(info.format?.duration) * 1000) : null;
    ensure(
      codec === (video ? "h264" : row.mime === "image/jpeg" ? "mjpeg" : "png"),
      "unsupported_codec",
      422,
    );
    ensure(
      width >= 16 && height >= 16 && width * height <= 16777216 && width <= 8192 && height <= 8192,
      "invalid_dimensions",
      422,
    );
    ensure(
      !video || (duration && duration > 0 && duration <= 12 * 3600 * 1000),
      "invalid_duration",
      422,
    );
    ensure(
      info.streams.filter((item: { codec_type: string }) => item.codec_type === "video").length === 1 &&
        info.streams.length <= (video ? 2 : 1) &&
        info.streams.every(
          (item: { codec_name: string }) =>
            item.codec_name === codec || (video && item.codec_name === "aac"),
        ),
      "unsupported_stream",
      422,
    );
    await run(
      "ffmpeg",
      [
        "-nostdin",
        "-filter_threads",
        "1",
        ...input,
        "-frames:v",
        "1",
        "-vf",
        "scale=480:480:force_original_aspect_ratio=decrease",
        "-threads",
        "1",
        "-q:v",
        "4",
        preview,
      ],
      options,
    );
    const thumbSize = (await stat(preview)).size;
    ensure(thumbSize > 0 && thumbSize < 2_000_000, "invalid_preview", 422);
    phase = "storage";
    await put(thumbnail, preview, "image/jpeg", thumbSize);
    if (!copy) await put(key, file, row.mime, total);
    const result = await pool().query(
      `WITH ready AS (UPDATE media_assets SET status='ready',error_code=NULL,sha256=$3,width=$4,height=$5,duration_ms=$6,codec=$7,object_key=$8,preview_key=$9,lease_until=NULL,lease_id=NULL WHERE id=$1 AND lease_id=$2 AND lease_until>now() RETURNING id),
       cleaned AS (DELETE FROM media_staging s USING ready WHERE s.lease_id=$2 AND s.media_id=ready.id)
       SELECT id FROM ready`,
      [row.id, row.lease_id, hash.digest("hex"), width, height, duration, codec, key, thumbnail],
    );
    if (!result.rowCount) await Promise.allSettled([removeObject(key), removeObject(thumbnail)]);
    else await removeObject(row.object_key).catch(() => {});
  } catch (error) {
    const temporary = phase === "storage" && !(error instanceof AppError);
    if (temporary && row.verification_attempts < 3) {
      await pool().query(
        "UPDATE media_assets SET lease_id=NULL,lease_until=now()+interval '15 seconds',error_code='storage_unavailable' WHERE id=$1 AND lease_id=$2",
        [row.id, row.lease_id],
      );
      return true;
    }
    const reason =
      error instanceof AppError ? error.code : temporary ? "storage_unavailable" : "invalid_media";
    const marked = await pool().query(
      "UPDATE media_assets SET status='invalid',error_code=$3,lease_until=NULL,lease_id=NULL WHERE id=$1 AND lease_id=$2",
      [row.id, row.lease_id, reason],
    );
    // Only delete a verified copy if the failure transition committed for this lease.
    if (marked.rowCount)
      await Promise.allSettled([
        removeObject(row.object_key),
        removeObject(key),
        removeObject(thumbnail),
      ]);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  return true;
}
