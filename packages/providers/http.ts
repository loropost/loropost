import { z } from "zod";
import { BodyLimit, readBytes } from "../core/http-body";
import { sharedMetaApp, validConfigId } from "../core/meta-config";
import { ensure, required } from "../core/security";
import type { Network } from "./contract";
const hosts = new Set([
  "graph.instagram.com",
  "api.instagram.com",
  "graph.facebook.com",
  "rupload.facebook.com",
  "oauth2.googleapis.com",
  "www.googleapis.com",
  "youtubeanalytics.googleapis.com",
  "youtube.googleapis.com",
  "open.tiktokapis.com",
  "api.linkedin.com",
  "www.linkedin.com",
]);
export type FailureKind =
  | "reconnect"
  | "permission_denied"
  | "rate_limited"
  | "network_error"
  | "provider_rejected"
  | "invalid_response"
  | "upload_expired";
export class ProviderError extends Error {
  constructor(
    public kind: FailureKind,
    public delay = 60,
    public oauthIssue?: "client" | "request" | "grant" | "scope",
  ) {
    super(kind);
  }
}
export function trustedUrl(input: string | URL, allow?: readonly string[]) {
  const url = new URL(input);
  ensure(
    url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      (allow ? allow.includes(url.hostname) : hosts.has(url.hostname)),
    "invalid_provider_url",
    400,
  );
  return url;
}
export function graphVersion() {
  const version = process.env.META_GRAPH_VERSION || "v27.0";
  ensure(/^v[0-9]{2}\.0$/.test(version), "invalid_version", 503);
  return version;
}
export function client(network: Network) {
  const prefix = network === "facebook" && sharedMetaApp() ? "INSTAGRAM" : network.toUpperCase();
  return { id: required(prefix + "_CLIENT_ID"), secret: required(prefix + "_CLIENT_SECRET") };
}
export const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
export const bearer = (token: string) => ({ Authorization: "Bearer " + token });
export function query(url: string, args: Record<string, string>) {
  const result = new URL(url);
  for (const [key, value] of Object.entries(args)) result.searchParams.set(key, value);
  return result;
}
export const form = (fields: Record<string, string>, token?: string): RequestInit => ({
  method: "POST",
  body: new URLSearchParams(fields),
  headers: { "Content-Type": "application/x-www-form-urlencoded", ...(token && bearer(token)) },
});
export const payload = (data: unknown, token: string): RequestInit => ({
  method: "POST",
  headers: { ...bearer(token), "Content-Type": "application/json; charset=UTF-8" },
  body: JSON.stringify(data),
});
export async function remote(
  url: string | URL,
  options: RequestInit = {},
  timeout = 18000,
  allow?: readonly string[],
) {
  let safe: URL | undefined;
  try {
    safe = trustedUrl(url, allow);
    const deadline = AbortSignal.timeout(timeout);
    return await fetch(safe, {
      ...options,
      signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline,
      redirect: "manual",
      cache: "no-store",
      credentials: "omit",
    });
  } catch (error) {
    // When fetch never took ownership (invalid URL, pre-aborted, failed
    // connection), cancel the S3 reader before returning to the worker.
    if (options.body instanceof ReadableStream && !options.body.locked)
      await options.body.cancel().catch(() => {});
    if (!safe) throw error;
    throw new ProviderError("network_error");
  }
}
export async function responseText(response: Response) {
  if (!response.body) throw new ProviderError("invalid_response");
  try {
    return (await readBytes(response, 2_000_000)).toString("utf8");
  } catch (error) {
    throw new ProviderError(error instanceof BodyLimit ? "invalid_response" : "network_error");
  }
}
export async function parse(response: Response) {
  const text = await responseText(response);
  let result;
  try {
    result = JSON.parse(text, (_key, value, context) =>
      typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)
        ? context?.source
        : value,
    );
  } catch {
    if (!response.ok) throw failure(response);
    throw new ProviderError("invalid_response");
  }
  if (!response.ok || (result?.error && result.error.code !== "ok"))
    throw failure(response, result?.error);
  return result;
}
function failure(
  response: Response,
  error?: { code?: number | string; errors?: { reason?: string }[] } | string,
) {
  const code = typeof error === "string" ? error : error?.code;
  const reason = typeof error === "object" ? error?.errors?.[0]?.reason : "";
  // Never retain an upstream error description, URL, log ID or arbitrary response code.
  if (code === "invalid_client" || code === "unauthorized_client")
    return new ProviderError("provider_rejected", 60, "client");
  if (
    code === "invalid_request" ||
    code === "invalid_redirect_uri" ||
    code === "unsupported_grant_type"
  )
    return new ProviderError("provider_rejected", 60, "request");
  if (code === "invalid_grant") return new ProviderError("reconnect", 60, "grant");
  if (code === "invalid_scope" || code === "scope_permission_missed" || code === "scope_not_authorized")
    return new ProviderError("permission_denied", 60, "scope");
  if (
    response.status === 401 ||
    [190, 102, "access_token_invalid", "invalid_token"].includes(code ?? "")
  )
    return new ProviderError("reconnect");
  if (
    response.status === 429 ||
    [4, 17, 32, 613, "rate_limit_exceeded"].includes(code ?? "") ||
    reason === "quotaExceeded"
  ) {
    const retry = response.headers.get("retry-after");
    const seconds = Number(retry) || Math.ceil((Date.parse(retry || "") - Date.now()) / 1000);
    return new ProviderError("rate_limited", Math.max(30, Number.isFinite(seconds) ? seconds : 900));
  }
  if (response.status === 403 || [10, 200].includes(Number(code)))
    return new ProviderError("permission_denied");
  // Graph uses codes 1 and 2 for temporary faults and does not say whether the call took effect.
  if (response.status >= 500 || response.status === 408 || code === 1 || code === 2)
    return new ProviderError("network_error");
  return new ProviderError("provider_rejected");
}
export async function request<T extends z.ZodType>(
  schema: T,
  url: string | URL,
  options?: RequestInit,
): Promise<z.output<T>> {
  const response = await remote(url, options);
  const data = schema.safeParse(await parse(response));
  if (!data.success) throw new ProviderError("invalid_response");
  return data.data;
}
export function instagramConfigId() {
  const id = process.env.INSTAGRAM_CONFIG_ID;
  if (!id) return;
  ensure(validConfigId(id), "invalid_instagram_config", 503);
  return id;
}
export const graph = (network: "instagram" | "facebook", path: string) => {
  const host = network === "instagram" && !instagramConfigId() ? "instagram" : "facebook";
  return `https://graph.${host}.com/${graphVersion()}/${path}`;
};
export const tiktok = (path: string) => "https://open.tiktokapis.com/v2/" + path + "/";
export const youtube = (path: string) => "https://www.googleapis.com/youtube/v3/" + path;
const lifetime = z.coerce.number().positive().optional().catch(undefined);
export const tokenResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.coerce.number().positive().optional(),
  // Google and LinkedIn use the first name, TikTok the second.
  refresh_token_expires_in: lifetime,
  refresh_expires_in: lifetime,
  scope: z.string().optional(),
  permissions: z.union([z.string(), z.array(z.string())]).optional(),
});
export type Credentials = {
  token: string;
  instagram?: { configId: string; businessId?: string; appId: string };
  refresh?: string;
  subject?: string;
  scopes: string[];
  scopesVerified?: boolean;
  expires?: number;
  // The owner has to authorize again by this time. Unset when renewal has no known limit.
  renewBy?: number;
};
export function credentials(
  result: z.infer<typeof tokenResponse>,
  scopes: string[],
  fallback?: Credentials,
): Credentials {
  const returned = result.scope ?? result.permissions;
  const renewal = result.refresh_token_expires_in ?? result.refresh_expires_in;
  return {
    renewBy: renewal ? Date.now() + renewal * 1000 : fallback?.renewBy,
    token: result.access_token,
    refresh: result.refresh_token || fallback?.refresh,
    scopes:
      returned === undefined
        ? scopes
        : Array.isArray(returned)
          ? returned
          : returned.split(/[ ,]+/).filter(Boolean),
    scopesVerified: returned !== undefined || !!fallback?.scopesVerified,
    subject: fallback?.subject,
    expires: result.expires_in ? Date.now() + result.expires_in * 1000 : undefined,
  };
}
