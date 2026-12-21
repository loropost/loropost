import { z } from "zod";
import { files, streamRange } from "./assets";
import type { Checkpoint, Receipt } from "./contract";
import type { Delivery } from "./delivery";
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
import type { Db } from "../db/index";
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
    const offset = recoveredOffset(response.headers.get("range"), size);
    await response.body?.cancel();
    return { step: "uploading", offset };
  }
  if (response.status === 404 || response.status === 410) throw new ProviderError("upload_expired");
  const video = z.object({ id: identifier }).safeParse(await parse(response));
  if (!video.success) throw new ProviderError("invalid_response");
  return { step: "video", remoteId: video.data.id };
}
async function begin(task: Delivery, token: string): Promise<Checkpoint> {
  const { data, media } = files(task);
  const item = media[0];
  const native = task.nativeAt && task.nativeAt.valueOf() > Date.now() + 60000;
  if (task.nativeAt && !native) throw new ProviderError("provider_rejected");
  await task.check();
  const result = await remote(
    query(uploadRoot + "videos", { uploadType: "resumable", part: "snippet,status" }),
    {
      method: "POST",
      headers: {
        ...bearer(token),
        "Content-Type": "application/json; charset=utf-8",
        "X-Upload-Content-Length": String(item.size),
        "X-Upload-Content-Type": item.mime,
      },
      body: JSON.stringify({
        snippet: { title: data.title, description: data.text },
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
  const url = uploadSession(result.headers.get("location") || "");
  await result.body?.cancel();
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
    await task.check();
    const end = Math.min(offset + chunkSize, item.size) - 1;
    const stream = await streamRange(item.key, offset, end);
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
  if (cover && checkpoint.step === "video") {
    if (recover) return { state: "processing", checkpoint, waitSeconds: 2 };
    await task.check();
    const body = await streamRange(cover.key, 0, cover.size - 1);
    const response = await remote(
      query(uploadRoot + "thumbnails/set", { videoId: id, uploadType: "media" }),
      {
        ...body,
        method: "POST",
        headers: { ...bearer(token), "Content-Type": cover.mime, "Content-Length": String(cover.size) },
      },
    );
    if (!response.ok) return { state: "action_required", reason: "thumbnail_failed" };
    await response.body?.cancel();
    checkpoint = { ...checkpoint, step: "cover_set" };
    await task.save(checkpoint);
  }
  if (task.nativeAt && status.privacyStatus === "private") {
    if (!status.publishAt || Math.abs(Date.parse(status.publishAt) - task.nativeAt.getTime()) > 1000)
      return { state: "action_required", reason: "schedule_mismatch" };
    if (Date.now() > task.nativeAt.getTime() + 600000)
      return { state: "action_required", reason: "visibility_mismatch" };
    return {
      state: "processing",
      checkpoint: { ...checkpoint, step: "youtube_native" },
      waitSeconds: Math.max(15, Math.ceil((task.nativeAt.getTime() - Date.now()) / 1000)),
    };
  }
  if (status.uploadStatus !== "processed") return { state: "processing", checkpoint, waitSeconds: 30 };
  if (status.privacyStatus !== data.privacy)
    return { state: "action_required", reason: "visibility_mismatch" };
  return { state: "published", remoteId: id, url: "https://www.youtube.com/watch?v=" + id };
}
export async function cancelNative(
  db: Db,
  row: {
    id: string;
    workspace_id: string;
    brand_id: string;
    account_id: string;
    grant_id: string;
    remote_id: string;
    native_at: Date;
    checkpoint: string;
  },
) {
  const checkpoint = unseal<Checkpoint>(row.checkpoint, "delivery:" + row.id);
  ensure(row.native_at.getTime() > Date.now() + 30000, "remote_schedule_changed", 409);
  ensure(checkpoint.step === "youtube_native" && checkpoint.remoteId, "delivery_started", 409);
  const token = await accessToken(
    {
      grantId: row.grant_id,
      workspaceId: row.workspace_id,
      brandId: row.brand_id,
      accountId: row.account_id,
      network: "youtube",
    },
    undefined,
    db,
  );
  // Cancellation requires the privilege to verify and update the status on this exact channel.
  const permission = await db.query(
    "SELECT 1 FROM oauth_grants WHERE id=$1 AND revoked_at IS NULL AND scopes_verified AND $2=ANY(scopes)",
    [row.grant_id, "https://www.googleapis.com/auth/youtube.force-ssl"],
  );
  ensure(permission.rowCount, "publish_permission", 403);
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
