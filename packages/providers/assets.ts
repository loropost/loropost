import { effectiveContent } from "../contracts/index";
import { ensure } from "../core/security";
import { readUrl, getObject } from "../core/storage";
import type { Delivery } from "./delivery";
import { Readable } from "node:stream";
export function variantFor(task: Delivery) {
  const target = task.content.targets.find((target) => target.accountId === task.accountId);
  ensure(target, "invalid_destination", 409);
  return effectiveContent(task.content, target, task.network);
}
export function files(task: Delivery) {
  const data = variantFor(task);
  const find = (id: string) => {
    const item = task.media.find((asset) => asset.id === id);
    ensure(item, "media_not_ready", 422);
    return item;
  };
  return { data, media: data.mediaIds.map(find), cover: data.coverId ? find(data.coverId) : undefined };
}
export async function publishedUrl(key: string) {
  const url = await readUrl(key, 3600);
  ensure(new URL(url).protocol === "https:", "https_media_required", 503);
  return url;
}
export async function readAll(key: string, size: number) {
  const result = await getObject(key);
  ensure(result.Body && result.ContentLength === size, "media_not_ready", 409);
  return new Uint8Array(await result.Body.transformToByteArray());
}
export async function streamRange(key: string, offset: number, end: number) {
  const result = await getObject(key, "bytes=" + offset + "-" + end);
  ensure(result.Body && result.ContentLength === end - offset + 1, "media_not_ready", 409);
  return {
    body: Readable.toWeb(result.Body as Readable) as ReadableStream<Uint8Array>,
    duplex: "half" as const,
  };
}
