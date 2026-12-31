import { z } from "zod";
import { spendProviderSlot } from "../core/cloud/provider-capacity";
import { ensure } from "../core/security";
import { files, readAll, streamRange } from "./assets";
import type { Checkpoint, Receipt } from "./contract";
import type { Delivery, DeliveryMedia } from "./delivery";
import { bearer, parse, ProviderError, query, remote, request, trustedUrl } from "./http";

export const linkedinUrl = (path: string) => "https://api.linkedin.com/rest/" + path;
export const linkedinVersionPattern = /^20\d{2}(0[1-9]|1[0-2])$/;
export function linkedinHeaders() {
  const version = process.env.LINKEDIN_VERSION || "202611";
  ensure(linkedinVersionPattern.test(version), "invalid_version", 503);
  return {
    "LinkedIn-Version": version,
    "X-Restli-Protocol-Version": "2.0.0",
    "Content-Type": "application/json",
  };
}
// Accounts are stored as person-ID or organization-ID. The network expects a URN.
const account = z.string().regex(/^(person|organization)-[A-Za-z0-9_-]{1,150}$/);
export function linkedinOwner(remoteId: string) {
  const [kind] = account.parse(remoteId).split("-", 1);
  return `urn:li:${kind}:${remoteId.slice(kind.length + 1)}`;
}
export const postUrn = z.string().regex(/^urn:li:(share|ugcPost):[A-Za-z0-9_-]{1,120}$/);
const videoUrn = z.string().regex(/^urn:li:video:[A-Za-z0-9_-]{1,160}$/);
const imageUrn = z.string().regex(/^urn:li:image:[A-Za-z0-9_-]{1,160}$/);
const missing: Receipt = { state: "uncertain", reason: "receipt_missing" };
const waiting = (checkpoint: Checkpoint, waitSeconds: number): Receipt => ({
  state: "processing",
  checkpoint,
  waitSeconds,
});

// Posts use LinkedIn's "little" format, where these characters start an element.
const escape = (value: string) => value.replace(/[\\|{}@[\]()<>#*_~]/g, "\\$&");
export function commentary(source: string) {
  const text = source.normalize("NFC");
  let result = "",
    last = 0;
  // Combining marks belong to the word in many scripts.
  for (const match of text.matchAll(
    /(?<![\p{L}\p{M}\p{N}_&/#])#([\p{L}\p{M}\p{N}_]*[\p{L}_][\p{L}\p{M}\p{N}_]*)/gu,
  )) {
    result += escape(text.slice(last, match.index)) + "{hashtag|\\#|" + escape(match[1]) + "}";
    last = match.index + match[0].length;
  }
  return result + escape(text.slice(last));
}

const action = (body: unknown, token: string): RequestInit => ({
  method: "POST",
  headers: { ...bearer(token), ...linkedinHeaders() },
  body: JSON.stringify(body),
});
function uploadTarget(value: string) {
  const url = trustedUrl(value, ["www.linkedin.com"]);
  ensure(url.pathname.startsWith("/dms-uploads/"), "invalid_provider_url", 400);
  return url;
}
async function put(
  url: string,
  body: RequestInit,
  length: number,
  headers: Record<string, string> = {},
) {
  const response = await remote(
    uploadTarget(url),
    {
      ...body,
      method: "PUT",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(length),
        ...headers,
      },
    },
    120000,
    ["www.linkedin.com"],
  );
  await response.body?.cancel();
  // The token has just been accepted. A refusal here says nothing about the account's access.
  if (!response.ok)
    throw new ProviderError(response.status >= 500 ? "network_error" : "provider_rejected");
  return response.headers.get("etag");
}
async function uploadImage(task: Delivery, item: DeliveryMedia, token: string) {
  await task.check();
  const { value } = await request(
    z.object({ value: z.object({ uploadUrl: z.string(), image: imageUrn }) }),
    query(linkedinUrl("images"), { action: "initializeUpload" }),
    action({ initializeUploadRequest: { owner: linkedinOwner(task.remoteId) } }, token),
  );
  // Images need the token here. Videos must be uploaded without it.
  await put(
    value.uploadUrl,
    { body: new Blob([await readAll(item.key, item.size)]) },
    item.size,
    bearer(token),
  );
  return value.image;
}
const session = z.object({
  value: z.object({
    video: videoUrn,
    uploadToken: z.string().default(""),
    thumbnailUploadUrl: z.string().optional(),
    uploadInstructions: z
      .array(z.object({ uploadUrl: z.string(), firstByte: z.int().min(0), lastByte: z.int().min(0) }))
      .min(1)
      .max(1000),
  }),
});
async function uploadVideo(task: Delivery, item: DeliveryMedia, token: string, cover?: DeliveryMedia) {
  await task.check();
  const { value } = await request(
    session,
    query(linkedinUrl("videos"), { action: "initializeUpload" }),
    action(
      {
        initializeUploadRequest: {
          owner: linkedinOwner(task.remoteId),
          fileSizeBytes: item.size,
          uploadCaptions: false,
          uploadThumbnail: !!cover,
        },
      },
      token,
    ),
  );
  let next = 0;
  const parts: string[] = [];
  for (const part of value.uploadInstructions) {
    // Trust neither the order nor the ranges. A gap would publish a corrupt clip.
    if (part.firstByte !== next || part.lastByte < next || part.lastByte >= item.size)
      throw new ProviderError("invalid_response");
    await task.check();
    const tag = await put(
      part.uploadUrl,
      await streamRange(item.key, part.firstByte, part.lastByte),
      part.lastByte - part.firstByte + 1,
    );
    if (!tag) throw new ProviderError("invalid_response");
    parts.push(tag.replace(/^"|"$/g, ""));
    next = part.lastByte + 1;
  }
  if (next !== item.size) throw new ProviderError("invalid_response");
  let covered = true;
  if (cover)
    covered = await (async () => {
      if (!value.thumbnailUploadUrl) return false;
      const body = new Blob([await readAll(cover.key, cover.size)]);
      await put(value.thumbnailUploadUrl, { body }, cover.size, { "media-type-family": "STILLIMAGE" });
      return true;
    })().catch(() => false);
  await task.check();
  const response = await remote(
    query(linkedinUrl("videos"), { action: "finalizeUpload" }),
    action(
      {
        finalizeUploadRequest: {
          video: value.video,
          uploadToken: value.uploadToken,
          uploadedPartIds: parts,
        },
      },
      token,
    ),
  );
  if (!response.ok) await parse(response);
  await response.body?.cancel();
  return { video: value.video, covered };
}
async function videoStatus(id: string, token: string) {
  const { status } = await request(
    z.object({ status: z.string() }),
    linkedinUrl("videos/" + encodeURIComponent(videoUrn.parse(id))),
    { headers: { ...bearer(token), ...linkedinHeaders() } },
  );
  return status;
}
const published = (checkpoint: Checkpoint): Receipt => ({
  state: "published",
  remoteId: checkpoint.remoteId!,
  url: "https://www.linkedin.com/feed/update/" + checkpoint.remoteId + "/",
  ...(checkpoint.cover === "failed" ? { warning: "thumbnail_failed" } : {}),
});
async function createPost(
  task: Delivery,
  token: string,
  ids: string[],
  cover?: Checkpoint["cover"],
): Promise<Receipt> {
  const { data } = files(task);
  const title = data.title.trim();
  const content = !ids.length
    ? undefined
    : ids.length > 1
      ? { multiImage: { images: ids.map((id) => ({ id })) } }
      : { media: { id: ids[0], ...(title && { title }) } };
  await spendProviderSlot(task, token);
  await task.check();
  await task.save({ step: "publishing", ids, cover });
  const response = await remote(
    linkedinUrl("posts"),
    action(
      {
        author: linkedinOwner(task.remoteId),
        commentary: commentary(data.text),
        visibility: "PUBLIC",
        distribution: {
          feedDistribution: "MAIN_FEED",
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        ...(content && { content }),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      },
      token,
    ),
  );
  if (!response.ok) {
    const error = await parse(response).catch((reason: unknown) => reason);
    // An explicit refusal proves that nothing was published. Any other answer does not.
    if (error instanceof ProviderError && error.kind === "provider_rejected")
      return { state: "failed", reason: "provider_rejected" };
    if (error instanceof ProviderError && error.kind === "permission_denied")
      return { state: "action_required", reason: "permission_denied" };
    if (error instanceof ProviderError && error.kind === "reconnect")
      return { state: "failed", reason: "reconnect" };
    if (error instanceof ProviderError && error.kind === "rate_limited")
      return waiting({ step: "linkedin_ready", ids, cover }, error.delay);
    return missing;
  }
  await response.body?.cancel();
  const receipt = postUrn.safeParse(response.headers.get("x-restli-id"));
  if (!receipt.success) return missing;
  const checkpoint = { step: "accepted", remoteId: receipt.data, cover };
  await task.save(checkpoint);
  return published(checkpoint);
}
export async function linkedin(task: Delivery, token: string, recover = false): Promise<Receipt> {
  const { media, cover } = files(task);
  const current = task.checkpoint;
  if (current?.step === "accepted") return published(current);
  if (current?.step === "linkedin_video") {
    let status: string;
    try {
      status = await videoStatus(current.id!, token);
    } catch (error) {
      // Write-only apps cannot read the video. Allow time for processing before posting it.
      if (!(error instanceof ProviderError) || error.kind !== "permission_denied") throw error;
      status = task.polls >= 4 ? "AVAILABLE" : "PROCESSING";
    }
    if (status === "PROCESSING_FAILED") return { state: "failed", reason: "container_failed" };
    if (status !== "AVAILABLE" || recover) return waiting(current, recover ? 2 : 20);
    return createPost(task, token, [current.id!], current.cover);
  }
  if (current?.step === "linkedin_ready")
    return recover ? waiting(current, 2) : createPost(task, token, current.ids!, current.cover);
  if (recover || current) return missing;
  if (media[0]?.mime === "video/mp4") {
    const { video, covered } = await uploadVideo(task, media[0], token, cover);
    const checkpoint: Checkpoint = {
      step: "linkedin_video",
      id: video,
      cover: cover ? (covered ? "set" : "failed") : undefined,
    };
    await task.save(checkpoint);
    return waiting(checkpoint, 15);
  }
  const images: string[] = [];
  for (const item of media) images.push(await uploadImage(task, item, token));
  return createPost(task, token, images);
}
