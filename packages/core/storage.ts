import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { storageEndpoint } from "./storage-endpoint";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { first, type Db } from "../db/index";
import type { Input } from "../contracts/index";
import { ensure, required, type Actor } from "./security";
const clients = new Map<string, S3Client>();
export function closeStorage() {
  for (const client of clients.values()) client.destroy();
  clients.clear();
}
export const bucket = () => required("S3_BUCKET");
export function storage(external = false) {
  const { endpoint, forcePathStyle } = storageEndpoint(external);
  const cacheKey = JSON.stringify([
    endpoint,
    forcePathStyle,
    required("S3_REGION"),
    required("S3_ACCESS_KEY"),
  ]);
  let client = clients.get(cacheKey);
  if (!client) {
    client = new S3Client({
      endpoint,
      region: required("S3_REGION"),
      forcePathStyle,
      credentials: {
        accessKeyId: required("S3_ACCESS_KEY"),
        secretAccessKey: required("S3_SECRET_KEY"),
      },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      maxAttempts: 2,
    });
    clients.set(cacheKey, client);
  }
  return client;
}
export const readUrl = (key: string, seconds = 300) =>
  getSignedUrl(storage(true), new GetObjectCommand({ Bucket: bucket(), Key: key }), {
    expiresIn: seconds,
  });
export const getObject = (key: string, range?: string, signal?: AbortSignal) =>
  storage().send(new GetObjectCommand({ Bucket: bucket(), Key: key, Range: range }), {
    abortSignal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(120000)])
      : AbortSignal.timeout(120000),
  });

export function objectBody(
  object: Awaited<ReturnType<typeof getObject>>,
  size: number,
  error = "media_not_ready",
  expectedRange?: string,
) {
  const stream = object.Body;
  const valid =
    stream instanceof Readable &&
    object.ContentLength === size &&
    (!expectedRange || object.ContentRange === expectedRange);
  if (!valid && stream instanceof Readable) stream.destroy();
  ensure(valid, error, error === "size_mismatch" ? 422 : 409);
  return stream;
}

// A subset must describe the exact expected range, including the total.
export async function objectRange(
  key: string,
  size: number,
  start: number,
  end: number,
  signal?: AbortSignal,
) {
  ensure(
    Number.isSafeInteger(start) &&
      Number.isSafeInteger(end) &&
      start >= 0 &&
      end >= start &&
      end < size,
    "media_not_ready",
    409,
  );
  const whole = start === 0 && end === size - 1;
  const object = await getObject(key, whole ? undefined : `bytes=${start}-${end}`, signal);
  return objectBody(
    object,
    end - start + 1,
    "media_not_ready",
    whole ? undefined : `bytes ${start}-${end}/${size}`,
  );
}

// Count bytes rather than chunks. With the default toWeb strategy a slow
// downstream consumer can otherwise queue thousands of full S3 chunks.
export function mediaStream(stream: Readable, signal?: AbortSignal) {
  const cancel = () => stream.destroy();
  if (signal) {
    if (signal.aborted) {
      cancel();
      signal.throwIfAborted();
    }
    signal.addEventListener("abort", cancel, { once: true });
    stream.once("close", () => signal.removeEventListener("abort", cancel));
  }
  return Readable.toWeb(stream, {
    strategy: { highWaterMark: 128 * 1024, size: (part: Uint8Array) => part.byteLength },
  }) as ReadableStream<Uint8Array>;
}
export const removeObject = (key: string) =>
  storage().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }), {
    abortSignal: AbortSignal.timeout(20000),
  });
import { reserveUpload } from "./cloud/quotas";
import type { ReadOutside } from "./checked-transaction";
export async function beginUpload(db: Db, actor: Actor, input: Input<"create_upload">) {
  const limit = Math.min(2048, Number(process.env.MAX_UPLOAD_MB || 512));
  ensure(input.size <= limit * 1024 * 1024, "file_too_large", 413);
  const pending = Number(process.env.MAX_PENDING_UPLOADS || 24);
  const budget = Number(process.env.MAX_STORAGE_MB || 0);
  ensure(
    Number.isSafeInteger(pending) && pending >= 1 && Number.isSafeInteger(budget) && budget >= 0,
    "invalid_storage",
    503,
  );
  // Serialize reservations in this workspace only. The caller wraps writes in one transaction.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 38))", [actor.workspaceId]);
  const usage = await first(
    db,
    `SELECT count(*) FILTER(WHERE status IN ('uploading','verifying'))::int AS pending,coalesce(sum(size_bytes),0) AS reserved
  FROM media_assets WHERE workspace_id=$1 AND status!='deleted' AND ($2::boolean OR status IN ('uploading','verifying'))`,
    [actor.workspaceId, budget > 0],
  );
  ensure(usage && usage.pending < pending, "too_many_uploads", 429);
  ensure(!budget || Number(usage.reserved) + input.size <= budget * 1048576, "storage_quota", 413);
  const id = randomUUID(),
    key = `incoming/${actor.workspaceId}/${id}`;
  await db.query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [id, actor.workspaceId, input.brandId, input.name, key, input.size, input.mime],
  );
  await reserveUpload(db, actor.workspaceId, id, input.size);
  return { mediaId: id };
}
export async function uploadUrl(db: Db, actor: Actor, brandId: string, id: string) {
  const row = await first(
    db,
    `SELECT object_key,size_bytes,mime FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 AND status='uploading' AND created_at>now()-interval '30 minutes'`,
    [actor.workspaceId, brandId, id],
  );
  ensure(row, "upload_expired", 410);
  return { mediaId: id, ...(await signedUpload(row.object_key, Number(row.size_bytes), row.mime)) };
}
export async function signedUpload(key: string, size: number, mime: string) {
  const put = new PutObjectCommand({
    Bucket: bucket(),
    Key: key,
    ContentLength: size,
    ContentType: mime,
  });
  const url = await getSignedUrl(storage(true), put, {
    expiresIn: 600,
    signableHeaders: new Set(["content-type", "content-length"]),
  });
  return { url, headers: { "Content-Type": mime }, expiresIn: 600 };
}
export async function completeUpload(
  db: Db,
  actor: Actor,
  input: Input<"complete_upload">,
  outside?: ReadOutside,
) {
  const row = await first(
    db,
    "SELECT object_key,size_bytes,mime,status,created_at > now()-interval '1 hour' AS recent FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 FOR UPDATE",
    [actor.workspaceId, input.brandId, input.mediaId],
  );
  ensure(row);
  if (row.status !== "uploading") return { mediaId: input.mediaId, status: row.status };
  ensure(row.recent, "upload_expired", 410);
  const inspect = () =>
    storage()
      .send(new HeadObjectCommand({ Bucket: bucket(), Key: row.object_key }), {
        abortSignal: AbortSignal.timeout(8000),
      })
      .catch((error: unknown) => {
        if ((error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404)
          return null;
        ensure(false, "storage_unavailable", 503);
      });
  const object = outside
    ? outside(JSON.stringify([input.mediaId, row.object_key, row.size_bytes, row.mime]), inspect)
    : await inspect();
  ensure(
    object && object.ContentLength === Number(row.size_bytes) && object.ContentType === row.mime,
    "upload_mismatch",
    422,
  );
  await db.query("UPDATE media_assets SET status='verifying' WHERE id=$1", [input.mediaId]);
  return { mediaId: input.mediaId, status: "verifying" };
}
export async function listMedia(db: Db, actor: Actor, input: Input<"list_media">) {
  const ordering = {
    newest: "created_at DESC",
    oldest: "created_at ASC",
    largest: "size_bytes DESC,created_at DESC",
  };
  const items = (
    await db.query(
      `SELECT id,name,size_bytes::float8 AS size,mime,status,error_code AS "errorCode",duration_ms AS "durationMs",width,height,created_at AS "createdAt"
 FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND ($3::uuid IS NULL OR id=$3) AND status NOT IN ('deleting','deleted')
 AND ($6::text IS NULL OR strpos(lower(name),lower($6))>0)
 AND ($7::text IS NULL OR split_part(mime,'/',1)=$7)
 AND ($8::text IS NULL OR status=$8)
 ORDER BY ${ordering[input.order]},id LIMIT $4 OFFSET $5`,
      [
        actor.workspaceId,
        input.brandId,
        input.mediaId,
        input.limit + 1,
        input.offset,
        input.search,
        input.format,
        input.status,
      ],
    )
  ).rows;
  return { items: items.slice(0, input.limit), hasMore: items.length > input.limit };
}
export async function deleteMedia(db: Db, actor: Actor, input: Input<"delete_media">) {
  const row = await first(
    db,
    "SELECT id FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 AND status IN ('ready','invalid','uploading') FOR UPDATE",
    [actor.workspaceId, input.brandId, input.mediaId],
  );
  ensure(row);
  ensure(
    !(await first(db, "SELECT 1 FROM post_media WHERE media_id=$1 LIMIT 1", [row.id])),
    "in_use",
    409,
  );
  await db.query("UPDATE media_assets SET status='deleting',lease_until=NULL WHERE id=$1", [row.id]);
  return { deleted: false, status: "deleting" };
}
