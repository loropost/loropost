import { mkdtemp, rm, stat } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Transform, type Readable } from "node:stream";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { first, pool } from "../../packages/db/index";
import { storage, bucket, getObject, removeObject } from "../../packages/core/storage";
import { ensure, AppError } from "../../packages/core/security";
const run = promisify(execFile);
const options = {
  timeout: 45000,
  killSignal: "SIGKILL" as const,
  maxBuffer: 64000,
  env: { PATH: process.env.PATH, LANG: "C", NODE_ENV: process.env.NODE_ENV },
};
const put = (key: string, path: string, mime: string, size: number) =>
  storage().send(
    new PutObjectCommand({
      Key: key,
      Bucket: bucket(),
      ContentType: mime,
      Body: createReadStream(path),
      ContentLength: size,
    }),
    { abortSignal: AbortSignal.timeout(120000) },
  );
type MediaRow = {
  id: string;
  workspace_id: string;
  size_bytes: string;
  mime: string;
  object_key: string;
  preview_key: string | null;
  status: string;
  lease_id: string;
};
export async function purgeIncoming() {
  const claimed = await pool().query(
    `WITH keys AS (
      SELECT id FROM media_assets WHERE purge_incoming_at<=now() AND status IN ('deleted','ready','invalid')
      ORDER BY purge_incoming_at FOR UPDATE SKIP LOCKED LIMIT 12)
    UPDATE media_assets m SET purge_incoming_at=now()+interval '10 minutes'
    FROM keys WHERE m.id=keys.id RETURNING m.workspace_id,m.id`,
  );
  for (const row of claimed.rows) {
    await removeObject(`incoming/${row.workspace_id}/${row.id}`);
    await pool().query("UPDATE media_assets SET purge_incoming_at=NULL WHERE id=$1", [row.id]);
  }
  return claimed.rows.length === 12;
}
export async function workMedia() {
  const row = await first<MediaRow>(
    pool(),
    `WITH claim AS (
 SELECT id FROM media_assets WHERE (status IN ('verifying','deleting') OR (status='uploading' AND created_at<now()-interval '1 hour') OR (status='invalid' AND created_at<now()-interval '1 day'))
 AND (lease_until IS NULL OR lease_until<now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
 UPDATE media_assets m SET lease_id=gen_random_uuid(),lease_until=now()+interval '8 minutes',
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
  try {
    const object = await getObject(row.object_key);
    const size = Number(row.size_bytes);
    ensure(
      object.Body &&
        object.ContentLength === size &&
        size <= Math.min(2048, Number(process.env.MAX_UPLOAD_MB || 512)) * 1048576,
      "size_mismatch",
      422,
    );
    let total = 0;
    const hash = createHash("sha256");
    await pipeline(
      object.Body as Readable,
      new Transform({
        transform(chunk, _, next) {
          total += chunk.length;
          if (total > size) return next(new AppError("size_mismatch"));
          hash.update(chunk);
          next(null, chunk);
        },
      }),
      createWriteStream(file, { flags: "wx", mode: 0o600 }),
    );
    ensure(total === size, "size_mismatch", 422);
    const video = row.mime === "video/mp4";
    const demuxer = video ? "mov" : row.mime === "image/jpeg" ? "jpeg_pipe" : "png_pipe";
    const input = [
      "-v",
      "error",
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
    );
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
    await put(thumbnail, preview, "image/jpeg", thumbSize);
    await put(key, file, row.mime, total);
    const result = await pool().query(
      `UPDATE media_assets SET status='ready',sha256=$3,width=$4,height=$5,duration_ms=$6,codec=$7,object_key=$8,preview_key=$9,lease_until=NULL,lease_id=NULL WHERE id=$1 AND lease_id=$2`,
      [row.id, row.lease_id, hash.digest("hex"), width, height, duration, codec, key, thumbnail],
    );
    if (!result.rowCount) await Promise.allSettled([removeObject(key), removeObject(thumbnail)]);
    else await removeObject(row.object_key).catch(() => {});
  } catch (error) {
    const reason = error instanceof AppError ? error.code : "invalid_media";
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
