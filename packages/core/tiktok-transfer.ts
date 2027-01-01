import { approvedNetworks } from "./cloud/networks";
import { deliveryWindowMs } from "./runtime";
import { pool, first } from "../db/index";
import { cloud } from "./deployment";
import { digest, ensure, limit, origin, seal, unseal, liveNetworks } from "./security";
import { readUrl, objectRange, mediaStream } from "./storage";
import type { Delivery, DeliveryMedia } from "../providers/delivery";

const path = "/api/transfers/tiktok/";
const lifetime = 3900;
const context = "tiktok-pull-v1";
export function pullPrefix() {
  const value = process.env.TIKTOK_PULL_PREFIX;
  if (!value && !cloud()) return;
  ensure(value && value.endsWith("/") && URL.canParse(value), "tiktok_media_unverified", 503);
  const url = new URL(value);
  ensure(
    url.protocol === "https:" && url.origin + url.pathname === value && !url.port,
    "tiktok_media_unverified",
    503,
  );
  if (url.origin === origin()) ensure(url.pathname === path, "tiktok_media_unverified", 503);
  return url;
}
type Ticket = {
  target: string;
  attempt: number;
  grant: string | null;
  authorizationVersion: number;
  mode: Delivery["creatorMode"];
  media: string;
  object: string;
  revision: number;
  expires: number;
  account: string;
  workspace: string;
  brand: string;
};
export async function videoSource(task: Delivery, file: DeliveryMedia) {
  const prefix = pullPrefix();
  if (!prefix) return;
  ensure(file.mime === "video/mp4" && task.network === "tiktok", "invalid_destination", 409);
  if (prefix.origin !== origin()) {
    // A verified, operator-owned S3 endpoint avoids relaying a single byte.
    const link = new URL(await readUrl(file.key, lifetime));
    ensure(
      link.origin === prefix.origin && link.pathname.startsWith(prefix.pathname),
      "tiktok_media_unverified",
      503,
    );
    return link.href;
  }
  ensure(task.authorizationVersion !== undefined, "invalid_destination", 409);
  const ticket: Ticket = {
    target: task.id,
    attempt: task.attempt,
    grant: task.grantId,
    authorizationVersion: task.authorizationVersion,
    mode: task.creatorMode,
    media: file.id,
    object: digest(file.key),
    revision: task.revision,
    expires: Date.now() + lifetime * 1000,
    account: task.accountId,
    workspace: task.workspaceId,
    brand: task.brandId,
  };
  const url = new URL("video.mp4", prefix);
  url.searchParams.set("ticket", seal(ticket, context));
  return url.href;
}
export function readRange(value: string | null, size: number) {
  if (value === null) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) return;
  return { start, end };
}
// TikTok cannot follow redirects. When a storage domain cannot be verified,
// relay only the authorized range, with constant memory and no public bucket.
export async function serveVideo(request: Request) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
    "Content-Type": "video/mp4",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  try {
    const url = new URL(request.url);
    const ticket = url.searchParams.get("ticket");
    ensure(
      !request.signal.aborted &&
        deliveryWindowMs() !== null &&
        liveNetworks().includes("tiktok") &&
        pullPrefix()?.origin === origin() &&
        ["GET", "HEAD"].includes(request.method) &&
        ticket &&
        ticket.length < 1400 &&
        url.searchParams.size === 1,
    );
    const data = unseal<Ticket>(ticket, context);
    ensure(
      data.expires > Date.now() &&
        data.expires <= Date.now() + lifetime * 1000 &&
        data.grant &&
        Number.isSafeInteger(data.authorizationVersion) &&
        data.mode === (process.env.TIKTOK_MODE === "direct" ? "direct" : "inbox"),
    );
    const asset = await first<{ size_bytes: string; object_key: string }>(
      pool(),
      `
  SELECT m.object_key,m.size_bytes FROM post_targets t
  JOIN posts p ON p.id=t.post_id AND p.revision=t.revision AND p.status='scheduled'
  JOIN post_media pm ON pm.post_id=t.post_id AND pm.revision=t.revision AND pm.media_id=$2
  JOIN media_assets m ON m.id=pm.media_id AND m.status='ready' AND m.mime='video/mp4'
  JOIN social_accounts a ON a.id=t.account_id AND a.network='tiktok' AND a.state='active'
  JOIN workspaces w ON w.id=t.workspace_id AND NOT w.paused
  JOIN approvals ok ON ok.post_id=t.post_id AND ok.revision=t.revision AND ok.invalidated_at IS NULL
  JOIN access_grants g ON g.id=ok.grant_id AND g.withdrawn_at IS NULL AND (g.kind='session' OR g.revoked_at IS NULL)
  WHERE t.id=$1 AND t.workspace_id=$3 AND t.brand_id=$4 AND t.account_id=$5 AND t.revision=$6 AND t.state IN ('sending','processing')
  AND t.attempt=$8 AND a.grant_id=$9 AND a.authorization_version=$12 AND ok.creator_mode=$10 AND ok.scheduled_at=p.scheduled_at
  AND (NOT $7::boolean OR $11::boolean OR EXISTS(SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=w.id AND c.status IN ('internal','review')))
  AND workspace_available(w.id,$7) AND (t.retry_grant_id IS NULL OR EXISTS(
   SELECT 1 FROM access_grants r WHERE r.id=t.retry_grant_id AND r.withdrawn_at IS NULL AND (r.kind='session' OR r.revoked_at IS NULL)))`,
      [
        data.target,
        data.media,
        data.workspace,
        data.brand,
        data.account,
        data.revision,
        cloud(),
        data.attempt,
        data.grant,
        data.mode,
        approvedNetworks().includes("tiktok"),
        data.authorizationVersion,
      ],
    );
    ensure(asset && digest(asset.object_key) === data.object);
    await limit("transfer:" + digest(ticket), 240, 60);
    const size = Number(asset.size_bytes);
    const range = request.headers.get("range");
    const bounds = readRange(range, size);
    if (!bounds) {
      headers.set("Content-Range", "bytes */" + size);
      return new Response(null, { status: 416, headers });
    }
    const { start, end } = bounds;
    const length = end - start + 1;
    if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(length));
    const options = { status: range ? 206 : 200, headers };
    if (request.method === "HEAD") return new Response(null, options);
    request.signal.throwIfAborted();
    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(Math.max(1, data.expires - Date.now())),
    ]);
    const stream = await objectRange(asset.object_key, size, start, end, signal);
    return new Response(mediaStream(stream, signal), options);
  } catch {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
}
