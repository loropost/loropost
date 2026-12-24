// SPDX-License-Identifier: Apache-2.0
// This client uses only Fetch platform APIs and the public HTTP contract.
export const operations = Object.freeze([
  "list_brands",
  "list_accounts",
  "get_capabilities",
  "get_calendar",
  "get_overview",
  "list_media",
  "create_upload",
  "complete_upload",
  "create_draft",
  "update_draft",
  "duplicate_post",
  "validate_post",
  "preview_post",
  "schedule_post",
  "reschedule_post",
  "publish_now",
  "preview_bulk",
  "bulk_schedule",
  "cancel_schedule",
  "get_post",
  "get_post_results",
  "retry_failed_targets",
  "get_analytics",
  "get_timeseries",
  "get_top_posts",
  "get_sync_status",
  "export_analytics",
  "list_labels",
  "save_label",
  "delete_label",
  "set_post_labels",
  "list_queues",
  "save_queue",
  "delete_queue",
  "add_to_queue",
  "list_recurrences",
  "save_recurrence",
  "pause_recurrence",
  "delete_recurrence",
  "list_feeds",
  "save_feed",
  "pause_feed",
  "delete_feed",
  "list_comments",
  "reply_to_comment",
  "hide_comment",
  "list_alerts",
]);

export const recoveryActions = Object.freeze([
  "review_permissions",
  "review_input",
  "refresh_preview",
  "open_dashboard",
  "check_delivery",
  "check_upload",
  "check_request",
  "retry_later",
]);
export class LoroPostError extends Error {
  constructor(code, status = 0, retryAfterSeconds, nextAction) {
    super(code);
    this.name = "LoroPostError";
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    if (recoveryActions.includes(nextAction)) this.nextAction = nextAction;
  }
}
function requireValue(condition, code) {
  if (!condition) throw new LoroPostError(code);
}
function parseURL(value, code) {
  try {
    const url = new URL(value);
    const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname);
    requireValue(
      !url.username &&
        !url.password &&
        !url.hash &&
        (url.protocol === "https:" || (loopback && url.protocol === "http:")),
      code,
    );
    return url;
  } catch {
    throw new LoroPostError(code);
  }
}
function origin(value) {
  const url = parseURL(value, "invalid_origin");
  requireValue(value === url.origin || value === url.origin + "/", "invalid_origin");
  return url.origin;
}
const policy = {
  credentials: "omit",
  redirect: "error",
  cache: "no-store",
  referrerPolicy: "no-referrer",
};
const timeoutSignal = (signal, duration) => {
  const timer = AbortSignal.timeout(duration);
  return signal ? AbortSignal.any([signal, timer]) : timer;
};
function transportError(signal) {
  return new LoroPostError(signal.aborted ? "request_aborted" : "transport_error");
}
export function createClient({
  baseUrl,
  token,
  storageOrigin,
  timeoutMs = 30000,
  uploadTimeoutMs = 600000,
}) {
  const api = origin(baseUrl);
  const bucket = storageOrigin === undefined ? undefined : origin(storageOrigin);
  requireValue(typeof token === "string" && /^lp_[a-zA-Z0-9_-]{43}$/.test(token), "invalid_token");
  for (const ms of [timeoutMs, uploadTimeoutMs])
    requireValue(Number.isInteger(ms) && ms > 0 && ms <= 3600000, "invalid_timeout");

  async function call(operation, input, options = {}) {
    requireValue(operations.includes(operation), "invalid_operation");
    requireValue(input && typeof input === "object" && !Array.isArray(input), "invalid_input");
    const signal = timeoutSignal(options.signal, timeoutMs);
    let response, body;
    try {
      response = await fetch(api + "/api/v1/" + operation, {
        ...policy,
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify(input),
      });
      if (response.headers.get("content-type")?.split(";")[0] === "application/json")
        body = await response.json();
    } catch {
      throw transportError(signal);
    }
    if (!response.ok) {
      const after = response.headers.get("retry-after");
      const code =
        typeof body?.error === "string" &&
        /^[a-z][a-z0-9_]{0,63}$/.test(body.error) &&
        !body.error.startsWith("lp_")
          ? body.error
          : "http_error";
      throw new LoroPostError(
        code,
        response.status,
        after && /^\d{1,5}$/.test(after) ? Number(after) : undefined,
        body?.nextAction,
      );
    }
    requireValue(body && typeof body === "object" && !Array.isArray(body), "invalid_response");
    return body;
  }
  async function upload({ brandId, name, file, requestId }, options = {}) {
    requireValue(bucket, "storage_origin_required");
    requireValue(
      file instanceof Blob &&
        file.size >= 16 &&
        ["video/mp4", "image/png", "image/jpeg"].includes(file.type),
      "invalid_file",
    );
    requireValue(
      typeof requestId === "string" && /^[a-zA-Z0-9._:-]{12,110}$/.test(requestId),
      "invalid_request_id",
    );
    const signed = await call(
      "create_upload",
      { brandId, name, requestId, mime: file.type, size: file.size },
      options,
    );
    const url = parseURL(signed.url, "invalid_upload_destination");
    requireValue(
      url.origin === bucket &&
        signed.headers?.["Content-Type"] === file.type &&
        typeof signed.mediaId === "string" &&
        signed.mediaId.length > 0,
      "invalid_upload_destination",
    );
    const signal = timeoutSignal(options.signal, uploadTimeoutMs);
    let response;
    try {
      // Only a fixed MIME header goes to storage. Fetch derives the length from the Blob.
      response = await fetch(url, {
        ...policy,
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
        signal,
      });
      await response.body?.cancel();
    } catch {
      throw transportError(signal);
    }
    if (!response.ok) throw new LoroPostError("upload_failed", response.status);
    return call(
      "complete_upload",
      { brandId, mediaId: signed.mediaId, requestId: requestId + ":complete" },
      options,
    );
  }
  return Object.freeze({ call, upload });
}
