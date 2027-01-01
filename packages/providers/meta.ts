import { z } from "zod";
import { spendProviderSlot } from "../core/cloud/provider-capacity";
import { AppError } from "../core/security";
import type { Checkpoint, Receipt } from "./contract";
import type { Delivery, DeliveryMedia } from "./delivery";
import { identifier, query, graph, bearer, request, form, graphVersion, ProviderError } from "./http";
import { files, publishedUrl, readAll } from "./assets";
const created = z.object({ id: identifier });
const done = z.object({ success: z.literal(true) });
const code = z.object({ status_code: z.string() });
const missing: Receipt = { state: "uncertain", reason: "receipt_missing" };
const waiting = (checkpoint: Checkpoint, waitSeconds = 60): Receipt => ({
  state: "processing",
  checkpoint,
  waitSeconds,
});
async function instagramStatus(id: string, token: string) {
  const row = await request(
    code,
    query(graph("instagram", identifier.parse(id)), { fields: "status_code" }),
    { headers: bearer(token) },
  );
  return row.status_code;
}
function failed(status: string) {
  return ["ERROR", "EXPIRED"].includes(status);
}
export async function instagram(task: Delivery, token: string, recover = false): Promise<Receipt> {
  const current = task.checkpoint;
  const account = identifier.parse(task.remoteId);
  const { data, media, cover } = files(task);
  if (current?.remoteId) {
    const url = await request(
      z.object({ permalink: z.string().optional() }),
      query(graph("instagram", identifier.parse(current.remoteId)), { fields: "permalink" }),
      { headers: bearer(token) },
    ).catch(() => undefined);
    return {
      state: "published",
      remoteId: current.remoteId,
      url: url?.permalink?.startsWith("https://www.instagram.com/") ? url.permalink : undefined,
    };
  }
  if (!current) {
    if (recover) return missing;
    const ids: string[] = [];
    const multiple = media.length > 1;
    for (const item of media) {
      const video = item.mime === "video/mp4";
      const params: Record<string, string> = {
        [video ? "video_url" : "image_url"]: await publishedUrl(item.key),
      };
      if (video) params.media_type = multiple ? "VIDEO" : "REELS";
      if (multiple) params.is_carousel_item = "true";
      else {
        params.caption = data.text;
        if (video && cover) params.cover_url = await publishedUrl(cover.key);
        else if (video && data.coverTimeMs !== undefined)
          params.thumb_offset = String(data.coverTimeMs);
        if (data.synthetic) params.is_ai_generated = "true";
      }
      await task.check();
      const container = await request(
        created,
        graph("instagram", account + "/media"),
        form(params, token),
      );
      ids.push(container.id);
    }
    const checkpoint = multiple ? { step: "children", ids } : { step: "container", id: ids[0] };
    await task.save(checkpoint);
    return waiting(checkpoint, videoOrCarousel(media.length, media[0].mime));
  }
  if (current.step === "children") {
    for (const id of current.ids!) {
      const status = await instagramStatus(id, token);
      if (failed(status)) return { state: "failed", reason: "container_failed" };
      if (status !== "FINISHED") return waiting(current);
    }
    if (recover) return waiting(current, 1);
    await task.check();
    const album = await request(
      created,
      graph("instagram", account + "/media"),
      form(
        {
          media_type: "CAROUSEL",
          caption: data.text,
          children: current.ids!.join(","),
          ...(data.synthetic ? { is_ai_generated: "true" } : {}),
        },
        token,
      ),
    );
    const checkpoint = { step: "container", id: album.id };
    await task.save(checkpoint);
    return waiting(checkpoint, 5);
  }
  if (!current.id) return missing;
  const status = await instagramStatus(current.id, token);
  if (failed(status)) return { state: "failed", reason: "container_failed" };
  if (status === "PUBLISHED" || current.step === "publishing") return missing;
  if (status !== "FINISHED" || recover) return waiting(current, recover ? 2 : 60);
  await spendProviderSlot(task, token);
  await task.save({ ...current, step: "publishing" });
  await task.check();
  const receipt = await request(
    created,
    graph("instagram", account + "/media_publish"),
    form({ creation_id: current.id }, token),
  );
  await task.save({ ...current, remoteId: receipt.id, step: "accepted" });
  return instagram(task, token, true);
}
function videoOrCarousel(count: number, mime: string) {
  return count > 1 || mime === "video/mp4" ? 60 : 3;
}
async function readFacebookPost(checkpoint: Checkpoint, token: string): Promise<Receipt> {
  const remoteId = identifier.parse(checkpoint.remoteId);
  const post = await request(
    z.object({
      id: identifier,
      is_published: z.boolean().optional(),
      permalink_url: z.string().optional(),
    }),
    query(graph("facebook", remoteId), { fields: "id,is_published,permalink_url" }),
    { headers: bearer(token) },
  );
  if (post.id !== remoteId) return missing;
  if (!post.is_published) return waiting(checkpoint, 30);
  return {
    state: "published",
    remoteId: post.id,
    url: post.permalink_url?.startsWith("https://www.facebook.com/")
      ? post.permalink_url
      : "https://www.facebook.com/" + post.id,
  };
}
const statusSchema = z.object({
  status: z.object({
    video_status: z.string().optional(),
    publishing_phase: z
      .object({ status: z.string().optional(), publish_status: z.string().optional() })
      .optional(),
  }),
  permalink_url: z.string().optional(),
});
// The reel is already public. A rejected image must not turn it into a failed delivery.
async function setReelCover(task: Delivery, videoId: string, cover: DeliveryMedia, token: string) {
  try {
    const body = new FormData();
    body.set("is_preferred", "true");
    body.set(
      "source",
      new Blob([await readAll(cover.key, cover.size)], { type: cover.mime }),
      cover.mime === "image/png" ? "cover.png" : "cover.jpg",
    );
    await task.check("read");
    await request(z.unknown(), graph("facebook", videoId + "/thumbnails"), {
      method: "POST",
      headers: bearer(token),
      body,
    });
    return true;
  } catch {
    return false;
  }
}
export async function facebook(task: Delivery, token: string, recover = false): Promise<Receipt> {
  const account = identifier.parse(task.remoteId),
    current = task.checkpoint;
  const { data, media, cover } = files(task);
  if (current?.step === "accepted") return readFacebookPost(current, token);
  if (current?.step === "reel_publishing" || current?.step === "reel_processing") {
    const id = identifier.parse(current.id);
    const details = await request(
      statusSchema,
      query(graph("facebook", id), { fields: "status,permalink_url" }),
      { headers: bearer(token) },
    );
    const phase = details.status.publishing_phase;
    if (phase?.status === "error" || details.status.video_status === "error")
      return { state: "failed", reason: "provider_rejected" };
    if (phase?.status === "complete" && phase.publish_status === "published") {
      if (cover && recover) return waiting(current, 2);
      const covered = !cover || (await setReelCover(task, id, cover, token));
      return {
        state: "published",
        remoteId: id,
        url: "https://www.facebook.com/reel/" + id,
        ...(covered ? {} : { warning: "thumbnail_failed" }),
      };
    }
    return waiting(current, 30);
  }
  if (recover || current) return missing;
  const file = media[0];
  if (!file || file.mime !== "video/mp4") {
    const fields: Record<string, string> = file
      ? { caption: data.text, url: await publishedUrl(file.key), published: "true" }
      : { message: data.text, published: "true" };
    await task.save({ step: "publishing" });
    await task.check();
    const result = await request(
      z.object({ id: identifier, post_id: identifier.optional() }),
      graph("facebook", account + (file ? "/photos" : "/feed")),
      form(fields, token),
    );
    const postId = file ? result.post_id : result.id;
    if (!postId) return missing;
    const checkpoint = { step: "accepted", remoteId: postId };
    await task.save(checkpoint);
    return readFacebookPost(checkpoint, token);
  }
  const videoUrl = await publishedUrl(file.key);
  const endpoint = graph("facebook", account + "/video_reels");
  await spendProviderSlot(task, token);
  await task.check();
  const start = await request(
    z.object({ video_id: identifier }),
    endpoint,
    form({ upload_phase: "start" }, token),
  );
  const id = start.video_id;
  await task.check();
  await request(done, `https://rupload.facebook.com/video-upload/${graphVersion()}/${id}`, {
    method: "POST",
    headers: { Authorization: "OAuth " + token, file_url: videoUrl },
  });
  await task.save({ step: "reel_publishing", id });
  await task.check();
  await request(
    done,
    endpoint,
    form(
      {
        upload_phase: "finish",
        video_id: id,
        video_state: "PUBLISHED",
        title: data.title,
        description: data.text,
        ...(data.synthetic ? { is_ai_generated: "true" } : {}),
      },
      token,
    ),
  );
  const checkpoint = { step: "reel_processing", id };
  await task.save(checkpoint);
  return waiting(checkpoint, 15);
}
export function providerFailure(error: unknown, task: Delivery, recover = false): Receipt {
  if (
    error instanceof AppError &&
    (error.code.endsWith("_capacity") || error.code === "instagram_capacity_unavailable")
  )
    return { state: "failed", reason: error.code };
  if (error instanceof AppError && error.code === "too_late")
    return { state: "action_required", reason: "too_late" };
  if (error instanceof ProviderError) {
    const code = error.kind;
    if (code === "reconnect") return { state: "reconnect", reason: code };
    if (
      task.checkpoint &&
      ["publishing", "reel_publishing", "uploading", "finishing"].includes(task.checkpoint.step)
    )
      return missing;
    if (code === "rate_limited" && task.checkpoint) return waiting(task.checkpoint, error.delay);
    if (code === "rate_limited") return { state: "retry", reason: code, waitSeconds: error.delay };
    // Every adapter saves a checkpoint before a request that could publish. Without one,
    // a lost reply can only leave an unused upload behind, so a fresh send is safe.
    if (code === "network_error" && !task.checkpoint && !recover && task.operation === "send")
      return {
        state: "retry",
        reason: code,
        waitSeconds: 30 * 2 ** Math.min(4, Math.max(0, task.attempt - 1)),
      };
    if (code === "permission_denied") return { state: "action_required", reason: code };
    if (code === "provider_rejected" && !task.checkpoint) return { state: "failed", reason: code };
    if (task.checkpoint && code === "network_error")
      return waiting(task.checkpoint, Math.min(600, 15 * Math.pow(2, Math.min(task.polls, 5))));
  }
  return missing;
}
