import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { first, type Db } from "../db/index";
import type { Input } from "../contracts/index";
import { ensure, required, type Actor } from "./security";
const clients = new Map<string, S3Client>();
export const bucket = () => required("S3_BUCKET");
export function storage(external = false) {
  const endpoint = (external && process.env.S3_PUBLIC_ENDPOINT) || required("S3_ENDPOINT");
  let client = clients.get(endpoint);
  if (!client) {
    const host = new URL(endpoint);
    ensure(
      host.protocol === "https:" || ["127.0.0.1", "localhost", "s3"].includes(host.hostname),
      "invalid_storage",
      503,
    );
    client = new S3Client({
      endpoint,
      region: required("S3_REGION"),
      forcePathStyle: true,
      credentials: {
        accessKeyId: required("S3_ACCESS_KEY"),
        secretAccessKey: required("S3_SECRET_KEY"),
      },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      maxAttempts: 2,
    });
    clients.set(endpoint, client);
  }
  return client;
}
export const readUrl = (key: string, seconds = 300) =>
  getSignedUrl(storage(true), new GetObjectCommand({ Bucket: bucket(), Key: key }), {
    expiresIn: seconds,
  });
export const getObject = (key: string, range?: string) =>
  storage().send(new GetObjectCommand({ Bucket: bucket(), Key: key, Range: range }), {
    abortSignal: AbortSignal.timeout(120000),
  });
export const removeObject = (key: string) =>
  storage().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }), {
    abortSignal: AbortSignal.timeout(20000),
  });
export async function beginUpload(db: Db, actor: Actor, input: Input<"create_upload">) {
  const limit = Math.min(2048, Number(process.env.MAX_UPLOAD_MB || 512));
  ensure(input.size <= limit * 1024 * 1024, "file_too_large", 413);
  const id = randomUUID(),
    key = `incoming/${actor.workspaceId}/${id}`;
  await db.query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [id, actor.workspaceId, input.brandId, input.name, key, input.size, input.mime],
  );
  return { mediaId: id };
}
export async function uploadUrl(db: Db, actor: Actor, brandId: string, id: string) {
  const row = await first(
    db,
    `SELECT object_key,size_bytes,mime FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 AND status='uploading' AND created_at>now()-interval '30 minutes'`,
    [actor.workspaceId, brandId, id],
  );
  ensure(row, "upload_expired", 410);
  const put = new PutObjectCommand({
    Bucket: bucket(),
    Key: row.object_key,
    ContentLength: Number(row.size_bytes),
    ContentType: row.mime,
  });
  const url = await getSignedUrl(storage(true), put, {
    expiresIn: 600,
    signableHeaders: new Set(["content-type", "content-length"]),
  });
  return { mediaId: id, url, headers: { "Content-Type": row.mime }, expiresIn: 600 };
}
export async function completeUpload(db: Db, actor: Actor, input: Input<"complete_upload">) {
  const row = await first(
    db,
    "SELECT object_key,size_bytes,mime,status FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 FOR UPDATE",
    [actor.workspaceId, input.brandId, input.mediaId],
  );
  ensure(row);
  if (row.status !== "uploading") return { mediaId: input.mediaId, status: row.status };
  const object = await storage()
    .send(new HeadObjectCommand({ Bucket: bucket(), Key: row.object_key }), {
      abortSignal: AbortSignal.timeout(8000),
    })
    .catch(() => null);
  ensure(
    object && object.ContentLength === Number(row.size_bytes) && object.ContentType === row.mime,
    "upload_mismatch",
    422,
  );
  await db.query("UPDATE media_assets SET status='verifying' WHERE id=$1", [input.mediaId]);
  return { mediaId: input.mediaId, status: "verifying" };
}
export async function listMedia(db: Db, actor: Actor, input: Input<"list_media">) {
  const items = (
    await db.query(
      `SELECT id,name,size_bytes::float8 AS size,mime,status,error_code AS "errorCode",duration_ms AS "durationMs",width,height,created_at AS "createdAt"
 FROM media_assets WHERE workspace_id=$1 AND brand_id=$2 AND ($3::uuid IS NULL OR id=$3) AND status NOT IN ('deleting','deleted')
 ORDER BY created_at DESC,id LIMIT $4 OFFSET $5`,
      [actor.workspaceId, input.brandId, input.mediaId, input.limit + 1, input.offset],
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
