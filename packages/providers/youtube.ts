import { z } from "zod";
import { discardBody } from "../core/http-body";
import { spendProviderSlot } from "../core/cloud/provider-capacity";
import { files, streamRange } from "./assets";
import type { Checkpoint, Receipt } from "./contract";
import type { Delivery, DeliveryMedia } from "./delivery";
import {
  trustedUrl,
  request,
  parse,
  remote,
  identifier,
  query,
  bearer,
  ProviderError,
  youtube,
} from "./http";
import { ensure, unseal } from "../core/security";
import { accessToken } from "./tokens";
const uploadRoot = "https://www.googleapis.com/upload/youtube/v3/";
const videoStatus = z.object({
  id: identifier,
  snippet: z.object({ channelId: identifier }),
  status: z.object({
    uploadStatus: z.string(),
    privacyStatus: z.string(),
    publishAt: z.string().optional(),
    selfDeclaredMadeForKids: z.boolean().optional(),
    containsSyntheticMedia: z.boolean().optional(),
  }),
});
const chunkSize = 16 * 1024 * 1024;
const missing: Receipt = { state: "uncertain", reason: "receipt_missing" };
export function uploadSession(url: string) {
  const safe = trustedUrl(url, ["www.googleapis.com", "youtube.googleapis.com"]);
  ensure(
    safe.pathname === "/upload/youtube/v3/videos" && safe.searchParams.has("upload_id"),
    "invalid_provider_url",
    400,
  );
  return safe.href;
}
export function recoveredOffset(range: string | null, size: number) {
  if (!range) return 0;
  const found = /^bytes=0-(\d+)$/.exec(range);
  const offset = Number(found?.[1]) + 1;
  ensure(Number.isSafeInteger(offset) && offset > 0 && offset <= size, "invalid_range", 409);
  return offset;
}
async function inspectResponse(response: Response, size: number): Promise<Checkpoint> {
  if (response.status === 308) {
    await discardBody(response);
    const offset = recoveredOffset(response.headers.get("range"), size);
    return { step: "uploading", offset };
  }
  if (response.status === 404 || response.status === 410) {
    await discardBody(response);
    throw new ProviderError("upload_expired");
  }
  const video = z.object({ id: identifier }).safeParse(await parse(response));
  if (!video.success) throw new ProviderError("invalid_response");
  return { step: "video", remoteId: video.data.id };
}
async function begin(task: Delivery, token: string): Promise<Checkpoint> {
  const { data, media } = files(task);
  const item = media[0];
  const native = task.nativeAt && task.nativeAt.valueOf() > Date.now() + 60000;
  if (task.nativeAt && !native) throw new ProviderError("provider_rejected");
  await spendProviderSlot(task, token);
  await task.check();
  const result = await remote(
    query(uploadRoot + "videos", {
      uploadType: "resumable",
      part: "snippet,status",
      ...(data.notifySubscribers === false ? { notifySubscribers: "false" } : {}),
    }),
    {
      method: "POST",
      headers: {
        ...bearer(token),
        "Content-Type": "application/json; charset=utf-8",
        "X-Upload-Content-Length": String(item.size),
        "X-Upload-Content-Type": item.mime,
      },
      body: JSON.stringify({
        snippet: {
          title: data.title,
          description: data.text,
          ...(data.tags?.length ? { tags: data.tags } : {}),
          ...(data.category ? { categoryId: data.category } : {}),
          ...(data.language
            ? { defaultLanguage: data.language, defaultAudioLanguage: data.language }
            : {}),
        },
        status: {
          privacyStatus: native ? "private" : data.privacy,
          selfDeclaredMadeForKids: data.madeForKids,
          containsSyntheticMedia: data.synthetic,
          ...(native ? { publishAt: task.nativeAt!.toISOString() } : {}),
        },
      }),
    },
  );
  if (!result.ok) await parse(result);
  await discardBody(result);
  const url = uploadSession(result.headers.get("location") || "");
  const checkpoint = { step: "uploading", session: url, offset: 0 };
  await task.save(checkpoint);
  return checkpoint;
}
async function upload(
  task: Delivery,
  token: string,
  current: Checkpoint,
  recover: boolean,
): Promise<Checkpoint> {
  const item = files(task).media[0];
  const session = uploadSession(current.session!);
  let offset = current.offset || 0;
  if (recover || task.operation === "poll") {
    const status = await remote(session, {
      method: "PUT",
      headers: { ...bearer(token), "Content-Length": "0", "Content-Range": "bytes */" + item.size },
    });
    const checked = await inspectResponse(status, item.size);
    if (checked.remoteId) {
      await task.save(checked);
      return checked;
    }
    offset = checked.offset!;
    if (recover) return { ...current, offset };
  }
  while (offset < item.size) {
    const end = Math.min(offset + chunkSize, item.size) - 1;
    const stream = await streamRange(task, item, offset, end);
    const response = await remote(
      session,
      {
        ...stream,
        method: "PUT",
        headers: {
          ...bearer(token),
          "Content-Type": item.mime,
          "Content-Length": String(end - offset + 1),
          "Content-Range": `bytes ${offset}-${end}/${item.size}`,
        },
      },
      120000,
    );
    const next = await inspectResponse(response, item.size);
    if (next.remoteId) {
      await task.save(next);
      return next;
    }
    if (next.offset! <= offset || next.offset! > end + 1) throw new ProviderError("invalid_response");
    offset = next.offset!;
    await task.save({ ...current, offset });
  }
  return { ...current, offset };
}
async function lookup(id: string, token: string) {
  const result = await request(
    z.object({ items: z.array(videoStatus) }),
    query(youtube("videos"), { id: identifier.parse(id), part: "snippet,status" }),
    { headers: bearer(token) },
  );
  return result.items.find((item) => item.id === id);
}
// Repeating this call replaces the same image, so a lost reply is safe to try again.
async function setThumbnail(task: Delivery, videoId: string, cover: DeliveryMedia, token: string) {
  try {
    const response = await remote(
      query(uploadRoot + "thumbnails/set", { videoId, uploadType: "media" }),
      {
        ...(await streamRange(task, cover, 0, cover.size - 1, "read")),
        method: "POST",
        headers: { ...bearer(token), "Content-Type": cover.mime, "Content-Length": String(cover.size) },
      },
    );
    await discardBody(response);
    return response.ok;
  } catch {
    // The video is already uploaded. A storage or network fault can only cost its cover.
    return false;
  }
}
export async function publishYoutube(task: Delivery, token: string, recover = false): Promise<Receipt> {
  const { data, cover } = files(task);
  let checkpoint = task.checkpoint;
  if (!checkpoint) {
    if (recover) return missing;
    checkpoint = await begin(task, token);
  }
  if (checkpoint.session) {
    try {
      checkpoint = await upload(task, token, checkpoint, recover);
    } catch (error) {
      if (error instanceof ProviderError && error.kind === "network_error")
        return { state: "processing", checkpoint: task.checkpoint ?? checkpoint, waitSeconds: 20 };
      throw error;
    }
  }
  if (!checkpoint.remoteId) return { state: "processing", checkpoint, waitSeconds: 8 };
  const id = checkpoint.remoteId;
  const video = await lookup(id, token);
  if (!video) return task.polls < 10 ? { state: "processing", checkpoint, waitSeconds: 20 } : missing;
  if (video.snippet.channelId !== task.remoteId)
    return { state: "uncertain", reason: "channel_mismatch" };
  const { status } = video;
  if (["failed", "rejected", "deleted"].includes(status.uploadStatus))
    return { state: "action_required", reason: "provider_rejected" };
  const processed = status.uploadStatus === "processed";
  // YouTube drops a Short's thumbnail when it arrives before processing ends.
  const awaitingCover = !!cover && !checkpoint.cover && checkpoint.step !== "cover_set";
  if (awaitingCover && processed) {
    if (recover) return { state: "processing", checkpoint, waitSeconds: 2 };
    // The upload is complete. Only the original approval matters from here on.
    await task.check("read");
    const tries = (checkpoint.tries ?? 0) + 1;
    const accepted = await setThumbnail(task, id, cover, token);
    if (!accepted && tries < 3)
      return { state: "processing", checkpoint: { ...checkpoint, tries }, waitSeconds: 30 };
    checkpoint = { ...checkpoint, tries: undefined, cover: accepted ? "set" : "failed" };
    await task.save(checkpoint);
  }
  if (task.nativeAt && status.privacyStatus === "private") {
    const scheduled = status.publishAt ? Date.parse(status.publishAt) : Number.NaN;
    if (!Number.isFinite(scheduled) || Math.abs(scheduled - task.nativeAt.getTime()) >= 1000)
      return { state: "action_required", reason: "schedule_mismatch" };
    if (Date.now() > task.nativeAt.getTime() + 600000)
      return { state: "action_required", reason: "visibility_mismatch" };
    return {
      state: "processing",
      checkpoint: { ...checkpoint, step: "youtube_native" },
      waitSeconds:
        awaitingCover && !processed
          ? 30
          : Math.max(15, Math.ceil((task.nativeAt.getTime() - Date.now()) / 1000)),
    };
  }
  if (!processed) return { state: "processing", checkpoint, waitSeconds: 30 };
  if (status.privacyStatus !== data.privacy)
    return { state: "action_required", reason: "visibility_mismatch" };
  return {
    state: "published",
    remoteId: id,
    url: "https://www.youtube.com/watch?v=" + id,
    ...(checkpoint.cover === "failed" ? { warning: "thumbnail_failed" } : {}),
  };
}
export async function cancelNative(
  row: {
    authorization_version: number;
    id: string;
    workspace_id: string;
    brand_id: string;
    account_id: string;
    grant_id: string;
    remote_id: string;
    native_at: Date;
    checkpoint: string;
  },
  check: () => Promise<void>,
) {
  const checkpoint = unseal<Checkpoint>(row.checkpoint, "delivery:" + row.id);
  ensure(row.native_at.getTime() > Date.now() + 30000, "remote_schedule_changed", 409);
  ensure(checkpoint.step === "youtube_native" && checkpoint.remoteId, "delivery_started", 409);
  const token = await accessToken({
    grantId: row.grant_id,
    workspaceId: row.workspace_id,
    brandId: row.brand_id,
    accountId: row.account_id,
    network: "youtube",
    remoteId: row.remote_id,
    authorizationVersion: row.authorization_version,
  });
  await check();
  const video = await lookup(checkpoint.remoteId, token);
  ensure(
    video &&
      video.snippet.channelId === row.remote_id &&
      video.status.privacyStatus === "private" &&
      (!video.status.publishAt ||
        Math.abs(Date.parse(video.status.publishAt) - row.native_at.getTime()) < 1000) &&
      row.native_at.getTime() > Date.now() + 30000,
    "remote_schedule_changed",
    409,
  );
  // Do not change a booking after a concurrent disconnect or reauthorization.
  await check();
  ensure(row.native_at.getTime() > Date.now() + 30000, "remote_schedule_changed", 409);
  // A previous cancellation may have succeeded before its response or database commit was lost.
  if (!video.status.publishAt) return;
  const status = {
    privacyStatus: "private",
    selfDeclaredMadeForKids: video.status.selfDeclaredMadeForKids,
    containsSyntheticMedia: video.status.containsSyntheticMedia,
  };
  await request(z.object({ id: identifier }), query(youtube("videos"), { part: "status" }), {
    method: "PUT",
    headers: { ...bearer(token), "Content-Type": "application/json" },
    body: JSON.stringify({ id: video.id, status }),
  }).catch((error: unknown) => {
    if (
      !(error instanceof ProviderError) ||
      !["invalid_response", "network_error"].includes(error.kind)
    )
      throw error;
  });
  const confirmed = await lookup(video.id, token);
  ensure(
    confirmed &&
      confirmed.snippet.channelId === row.remote_id &&
      confirmed.status.privacyStatus === "private" &&
      !confirmed.status.publishAt,
    "remote_schedule_changed",
    409,
  );
}
