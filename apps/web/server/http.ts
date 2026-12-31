import { cloud, selfHosted } from "@loro/core/deployment";
import {
  requireSubscription,
  AppError,
  authenticate,
  browserSeconds,
  ensure,
  limit,
  origin,
  publicError,
} from "@loro/core/security";
import { pool } from "@loro/db/index";
import { recoveryAction } from "@loro/contracts/recovery";
import { NextRequest, NextResponse } from "next/server";
export const cookieName = () => (origin().startsWith("https://") ? "__Host-loropost" : "loropost");
export const browserCookie = () => cookieName() + "-browser";
export function reply(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}
export function failure(error: unknown) {
  const result = publicError(error);
  const response = reply(
    { error: result.code, fields: result.fields, nextAction: recoveryAction(result.code) },
    result.status,
  );
  if (result.status === 429)
    response.headers.set("Retry-After", String(result.retryAfterSeconds ?? 60));
  return response;
}
export function checkOrigin(request: Request, strict = false) {
  const received = request.headers.get("origin");
  ensure((received === null && !strict) || received === origin(), "invalid_origin", 403);
  if (strict) ensure(request.headers.get("sec-fetch-site") !== "cross-site", "invalid_origin", 403);
}
export async function readBody(request: Request | Response, max = 262144) {
  ensure(Number(request.headers.get("content-length") || 0) <= max, "body_too_large", 413);
  const stream = request.body?.getReader();
  ensure(stream, "invalid_input", 400);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      bytes += value.length;
      if (bytes > max) {
        await stream.cancel();
        throw new AppError("body_too_large", 413);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    stream.releaseLock();
  }
}
export async function json(request: Request, max?: number) {
  ensure(
    request.headers.get("content-type")?.split(";")[0].trim() === "application/json",
    "json_required",
    415,
  );
  return JSON.parse(await readBody(request, max));
}
export async function access(
  request: NextRequest,
  channel: "web" | "mcp" | "api" = "api",
  purpose: "product" | "account" = "product",
) {
  const bearer = request.headers.get("authorization");
  const session = bearer === null && channel !== "mcp";
  checkOrigin(request, session && request.method !== "GET");
  ensure(channel !== "web" || session, "unauthorized", 401);
  const token = session
    ? request.cookies.get(cookieName())?.value
    : bearer?.match(/^Bearer (\S+)$/i)?.[1];
  const actor = await authenticate(token, session ? "web" : channel);
  // A grant ID is not a credential. It binds the rendered page to the cookie
  // authenticated above, so a workspace change in another tab cannot retarget
  // a form, billing operation or post. Bearer clients keep their wire contract.
  if (cloud() && session && request.method !== "GET")
    ensure(request.headers.get("x-loropost-view") === actor.grantId, "session_changed", 409);
  await limit("access:" + actor.grantId, session ? 600 : 240);
  if (!selfHosted() && purpose === "product") await requireSubscription(pool(), actor.workspaceId);
  return actor;
}
export function setSession(response: NextResponse, token: string, browser?: string) {
  const options = { httpOnly: true, secure: origin().startsWith("https://"), path: "/" };
  response.cookies.set(cookieName(), token, {
    ...options,
    sameSite: "lax",
    maxAge: token ? 43200 : 0,
  });
  if (browser)
    response.cookies.set(browserCookie(), browser, {
      ...options,
      sameSite: "strict",
      maxAge: browserSeconds,
    });
  return response;
}
