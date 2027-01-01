import { z } from "zod";
import { discardBody } from "../core/http-body";
import { spendProviderSlot } from "../core/cloud/provider-capacity";
import { ensure } from "../core/security";
import { videoSource } from "../core/tiktok-transfer";
import { files, streamRange } from "./assets";
import { request, tiktok, payload, remote, trustedUrl, identifier, ProviderError } from "./http";
import type { Checkpoint, Receipt } from "./contract";
import type { Delivery } from "./delivery";
import { directMode } from "./accounts";
const creator = z.object({
  data: z.object({
    creator_username: z.string(),
    creator_nickname: z.string(),
    privacy_level_options: z.array(z.string()),
    comment_disabled: z.boolean(),
    duet_disabled: z.boolean(),
    stitch_disabled: z.boolean(),
    max_video_post_duration_sec: z.number(),
  }),
});
export async function creatorInfo(token: string) {
  const { data } = await request(
    creator,
    tiktok("post/publish/creator_info/query"),
    payload({}, token),
  );
  const options =
    process.env.TIKTOK_AUDITED === "true"
      ? data.privacy_level_options
      : data.privacy_level_options.filter((value) => value === "SELF_ONLY");
  return {
    mode: "direct",
    username: data.creator_username,
    nickname: data.creator_nickname,
    options,
    comments: !data.comment_disabled,
    duet: !data.duet_disabled,
    stitch: !data.stitch_disabled,
    maxDuration: data.max_video_post_duration_sec,
  };
}
export function chunks(size: number) {
  ensure(Number.isSafeInteger(size) && size > 0 && size <= 2147483648, "invalid_size", 422);
  const chunkSize = Math.min(size, 16 * 1024 * 1024);
  return { chunkSize, count: Math.max(1, Math.floor(size / chunkSize)) };
}
const initialized = z.object({
  data: z.object({ publish_id: z.string().min(1), upload_url: z.string().optional() }),
});
const status = z.object({
  data: z.object({
    status: z.string(),
    publicaly_available_post_id: z.array(z.union([identifier, z.int().transform(String)])).optional(),
    uploaded_bytes: z.int().nonnegative().optional(),
  }),
});
// The reference shows one upload host but does not say it is fixed. Accept any TikTok API host.
// The request carries no account token.
export function uploadUrl(input: string) {
  const host = URL.canParse(input) ? new URL(input).hostname : "";
  return trustedUrl(input, /^([a-z0-9-]+\.)+tiktokapis\.com$/.test(host) ? [host] : []);
}
const waiting = (checkpoint: Checkpoint, waitSeconds = 15): Receipt => ({
  state: "processing",
  checkpoint,
  waitSeconds,
});
export async function publishTikTok(task: Delivery, token: string, recover = false): Promise<Receipt> {
  const { data, media } = files(task),
    file = media[0];
  if (!task.creatorMode || (task.creatorMode === "direct") !== directMode())
    return { state: "action_required", reason: "consent_required" };
  let current = task.checkpoint;
  if (current?.step === "tiktok_pull_started") return { state: "uncertain", reason: "receipt_missing" };
  const { chunkSize, count } = chunks(file.size);
  if (!current) {
    if (recover) return { state: "uncertain", reason: "receipt_missing" };
    const direct = directMode();
    if (direct) {
      const info = await creatorInfo(token);
      if (
        !data.privacy ||
        !info.options.includes(data.privacy) ||
        file.durationMs > info.maxDuration * 1000 ||
        (data.allowComment && !info.comments) ||
        (data.allowDuet && !info.duet) ||
        (data.allowStitch && !info.stitch) ||
        (data.branded && !["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"].includes(data.privacy))
      )
        return { state: "action_required", reason: "creator_settings_changed" };
    }
    const videoUrl = await videoSource(task, file);
    const body = {
      source_info: videoUrl
        ? { source: "PULL_FROM_URL", video_url: videoUrl }
        : {
            source: "FILE_UPLOAD",
            video_size: file.size,
            chunk_size: chunkSize,
            total_chunk_count: count,
          },
      ...(direct
        ? {
            post_info: {
              title: data.text,
              privacy_level: data.privacy,
              disable_duet: !data.allowDuet,
              disable_comment: !data.allowComment,
              disable_stitch: !data.allowStitch,
              brand_content_toggle: !!data.branded,
              brand_organic_toggle: !!data.ownBrand,
              is_aigc: !!data.synthetic,
              ...(data.coverTimeMs !== undefined ? { video_cover_timestamp_ms: data.coverTimeMs } : {}),
            },
          }
        : {}),
    };
    await spendProviderSlot(task, token);
    // Unlike a FILE_UPLOAD handshake, initiating PULL_FROM_URL may already
    // publish. Persist the boundary before sending any bytes to the provider.
    // Without a publish_id, even recovery cannot tell whether it succeeded.
    if (videoUrl) await task.save({ step: "tiktok_pull_started" });
    await task.check();
    let result: z.infer<typeof initialized>;
    try {
      result = await request(
        initialized,
        tiktok(direct ? "post/publish/video/init" : "post/publish/inbox/video/init"),
        payload(body, token),
      );
    } catch (error) {
      if (!videoUrl) throw error;
      if (error instanceof ProviderError) {
        if (error.kind === "provider_rejected" || error.kind === "rate_limited")
          return { state: "failed", reason: error.kind };
        if (error.kind === "permission_denied" || error.kind === "reconnect")
          return { state: "action_required", reason: error.kind };
      }
      return { state: "uncertain", reason: "receipt_missing" };
    }
    if (videoUrl) {
      current = { step: "tiktok_status", id: result.data.publish_id };
      await task.save(current);
      return waiting(current);
    }
    let session: URL;
    try {
      session = uploadUrl(result.data.upload_url ?? "");
    } catch {
      // No bytes were sent, so nothing can reach the creator and a new attempt is safe.
      return { state: "failed", reason: "upload_address" };
    }
    current = { step: "uploading", id: result.data.publish_id, session: session.href, offset: 0 };
    await task.save(current);
  } else {
    const result = (
      await request(
        status,
        tiktok("post/publish/status/fetch"),
        payload({ publish_id: current.id }, token),
      )
    ).data;
    if (result.status === "FAILED") return { state: "failed", reason: "provider_rejected" };
    if (result.status === "SEND_TO_USER_INBOX")
      return { state: "action_required", reason: "finish_in_app" };
    if (result.status === "PUBLISH_COMPLETE") {
      const remoteId = result.publicaly_available_post_id?.[0];
      if (remoteId) return { state: "published", remoteId };
      if (task.polls >= 24 || data.privacy === "SELF_ONLY")
        return { state: "action_required", reason: "private_or_moderating" };
      return waiting(current, 120);
    }
    if (
      result.status !== "PROCESSING_UPLOAD" ||
      !current.session ||
      result.uploaded_bytes === undefined ||
      result.uploaded_bytes >= file.size
    )
      return waiting(current);
    if (result.uploaded_bytes % chunkSize !== 0 || result.uploaded_bytes >= count * chunkSize)
      return { state: "uncertain", reason: "receipt_missing" };
    current = { ...current, offset: result.uploaded_bytes };
    if (recover) return waiting(current, 5);
  }
  for (let index = (current.offset || 0) / chunkSize; index < count; index++) {
    const begin = index * chunkSize,
      end = index === count - 1 ? file.size - 1 : begin + chunkSize - 1;
    const session = uploadUrl(current.session!);
    const stream = await streamRange(task, file, begin, end);
    try {
      const response = await remote(
        session,
        {
          method: "PUT",
          ...stream,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Length": String(end - begin + 1),
            "Content-Range": `bytes ${begin}-${end}/${file.size}`,
          },
        },
        120000,
        [session.hostname],
      );
      await discardBody(response);
      if (response.status !== (index === count - 1 ? 201 : 206)) return waiting(current, 20);
    } catch (error) {
      if (error instanceof ProviderError) return waiting(current, 20);
      throw error;
    }
    current = { ...current, offset: end + 1 };
    await task.save(current);
  }
  const checkpoint = { step: "tiktok_status", id: current.id };
  await task.save(checkpoint);
  return waiting(checkpoint);
}
