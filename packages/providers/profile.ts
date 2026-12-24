import { z } from "zod";
import type { ResizeOptions } from "sharp";
import type { Network } from "../contracts/index";
import { remote } from "./http";

// These hosts serve images only. Keep them out of the OAuth/API allowlist.
const domains: Record<Network, string[]> = {
  youtube: ["yt3.ggpht.com", "yt3.googleusercontent.com", "lh3.googleusercontent.com", "yt4.ggpht.com"],
  facebook: ["fbcdn.net", "fbsbx.com"],
  instagram: ["cdninstagram.com", "fbcdn.net"],
  tiktok: ["tiktokcdn.com", "tiktokcdn-us.com", "tiktokcdn-eu.com", "tiktokcdn-in.com", "tiktokv.com"],
  linkedin: ["licdn.com"],
};
// Post covers come from the same networks. YouTube uses a separate host for them.
const coverHosts: Partial<Record<Network, string[]>> = { youtube: ["ytimg.com"] };
const pages: Record<Network, string[]> = {
  youtube: ["youtube.com"],
  facebook: ["facebook.com"],
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  linkedin: ["linkedin.com"],
};
const under = (host: string, allowed: string[]) =>
  allowed.some((name) => host === name || host.endsWith("." + name));
export const photoField = z.string().max(4096).nullish().catch(undefined);
export const pagePicture = z
  .object({
    data: z.object({ url: photoField, is_silhouette: z.boolean().optional() }),
  })
  .nullish()
  .catch(undefined);
const thumb = z.object({ url: photoField }).nullish();
export const channelSnippet = z.object({
  title: z.string().min(1),
  customUrl: z.string().nullish().catch(undefined),
  thumbnails: z.object({ default: thumb, medium: thumb, high: thumb }).nullish().catch(undefined),
});

export function channelPhoto(snippet: z.infer<typeof channelSnippet>) {
  const images = snippet.thumbnails;
  return images?.medium?.url || images?.default?.url || images?.high?.url;
}

export function profileHandle(value?: string | null) {
  const name = value?.trim().replace(/^@/, "");
  if (name && /^[\p{L}\p{M}\p{N}_.·-]{1,80}$/u.test(name)) return "@" + name;
}

// Public address of a post. Drop tracking parameters and anything outside the network.
export function postUrl(network: Network, candidate?: string | null) {
  if (!candidate || candidate.length > 2048 || !URL.canParse(candidate)) return;
  const url = new URL(candidate);
  if (url.protocol !== "https:" || url.port || url.username || url.password) return;
  if (!under(url.hostname, pages[network])) return;
  for (const key of [...url.searchParams.keys()])
    if (!["v", "story_fbid", "id", "fbid"].includes(key)) url.searchParams.delete(key);
  url.hash = "";
  return url.href;
}

export function photoUrl(network: Network, candidate?: string | null, cover = false) {
  if (!candidate || candidate.length > 4096 || !URL.canParse(candidate)) return;
  const url = new URL(candidate);
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash) return;
  if (!under(url.hostname, [...domains[network], ...(cover ? (coverHosts[network] ?? []) : [])]))
    return;
  // Some TikTok image links carry an extra refresh parameter. Drop it before
  // fetching and leave the CDN's signed path and remaining query bytes intact.
  if (
    network === "tiktok" &&
    url.searchParams.has("refresh_token") &&
    url.searchParams.get("x-expires") &&
    url.searchParams.get("x-signature")
  ) {
    url.search = url.search
      .slice(1)
      .split("&")
      .filter((part) => part.split("=", 1)[0] !== "refresh_token")
      .join("&");
  }
  if (
    [...url.searchParams.keys()].some((key) =>
      /^(?:access_token|authorization|client_secret|refresh_token|oauth_token|appsecret_proof)$/i.test(
        key,
      ),
    )
  )
    return;
  return url;
}

function allowedFormat(data: Buffer) {
  return (
    (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) ||
    data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
    (data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP")
  );
}

type Shape = { source: number; stored: number; resize: ResizeOptions; quality: number };
const avatar: Shape = {
  source: 512 * 1024,
  stored: 24576,
  resize: { width: 192, height: 192, fit: "cover" },
  quality: 82,
};
// Covers keep their proportions. The page decides how much of them to show.
const poster: Shape = {
  source: 3 * 1024 * 1024,
  stored: 40960,
  resize: { width: 480, height: 320, fit: "inside" },
  quality: 74,
};

export async function postCover(network: Network, source?: string | null) {
  const url = photoUrl(network, source, true);
  return url && fetchThumbnail(url, 6000, poster);
}

// A missing photo must never block authorization, analytics or a token refresh.
// No credentials, cross-origin redirects, vector inputs or original metadata.
export async function thumbnail(
  network: Network,
  source?: string | null,
  timeout = 3200,
  fallback?: string | null,
): Promise<Buffer | null | undefined> {
  const url = photoUrl(network, source);
  const alternate = network === "tiktok" ? photoUrl(network, fallback) : undefined;
  if (!url) return alternate ? fetchThumbnail(alternate, timeout) : null;
  const deadline = Date.now() + timeout;
  const result = await fetchThumbnail(url, timeout);
  const remaining = deadline - Date.now();
  if (result || !alternate || alternate.href === url.href || remaining <= 0) return result;
  return fetchThumbnail(alternate, remaining);
}

async function fetchThumbnail(url: URL, timeout: number, shape = avatar): Promise<Buffer | undefined> {
  try {
    const response = await remote(
      url,
      { headers: { Accept: "image/jpeg,image/png,image/webp" } },
      timeout,
      [url.hostname],
    );
    const reader = response.body?.getReader();
    if (!reader) return;
    if (
      !response.ok ||
      !/^image\/(?:png|jpeg|webp)(?:;|$)/i.test(response.headers.get("content-type") || "") ||
      Number(response.headers.get("content-length")) > shape.source
    ) {
      await reader.cancel();
      return;
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > shape.source) {
        await reader.cancel();
        return;
      }
      chunks.push(part.value);
    }
    const bytes = Buffer.concat(chunks);
    if (!allowedFormat(bytes)) return;
    const { default: sharp } = await import("sharp");
    const result = await sharp(bytes, { limitInputPixels: 4_000_000, failOn: "error", pages: 1 })
      .rotate()
      .resize({ ...shape.resize, withoutEnlargement: true })
      .webp({ quality: shape.quality, effort: 2 })
      .timeout({ seconds: 2 })
      .toBuffer();
    if (result.length <= shape.stored) return result;
  } catch {
    // Preserve a previously verified thumbnail until the next successful refresh or expiry.
  }
}
