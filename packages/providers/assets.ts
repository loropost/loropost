import { addAbortSignal } from "node:stream";
import { effectiveContent } from "../contracts/index";
import { ensure } from "../core/security";
import { readUrl, getObject, mediaStream, objectBody, objectRange } from "../core/storage";
import type { Delivery, DeliveryMedia } from "./delivery";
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
  // Only small multipart covers need buffering. Videos and standalone
  // images stream directly to the network.
  ensure(Number.isSafeInteger(size) && size > 0 && size <= 10 * 1048576, "invalid_cover", 422);
  const deadline = AbortSignal.timeout(120000);
  const result = await getObject(key, undefined, deadline);
  const body = addAbortSignal(deadline, objectBody(result, size));
  try {
    const data = new Uint8Array(size);
    let offset = 0;
    for await (const part of body) {
      ensure(part instanceof Uint8Array && offset + part.byteLength <= size, "media_not_ready", 409);
      data.set(part, offset);
      offset += part.byteLength;
    }
    ensure(offset === size, "media_not_ready", 409);
    return data;
  } finally {
    body.destroy();
  }
}
export async function streamRange(
  task: Delivery,
  file: DeliveryMedia,
  offset: number,
  end: number,
  intent: "read" | "write" = "write",
) {
  const deadline = AbortSignal.timeout(120000);
  const body = mediaStream(await objectRange(file.key, file.size, offset, end, deadline), deadline);
  try {
    // Storage can take longer than the remaining approval or lease.
    await task.check(intent);
    deadline.throwIfAborted();
    return { body, duplex: "half" as const, signal: deadline };
  } catch (error) {
    await body.cancel().catch(() => {});
    throw error;
  }
}
