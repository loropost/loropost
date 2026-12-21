import { storageEndpoint } from "@loro/core/storage-endpoint";
import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "node:crypto";
import { routeByHost } from "./site/routes";
export function proxy(request: NextRequest) {
  const routed = routeByHost(request);
  if (routed) return routed;
  if (/^\/(?:_next\/(?:static\/|image$)|favicon\.ico$|icon\.svg$)/.test(request.nextUrl.pathname))
    return NextResponse.next();
  const nonce = randomBytes(18).toString("base64");
  const production = process.env.NODE_ENV === "production";
  const storage = storageEndpoint(true).publicOrigin;
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${production ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: ${storage}`,
    `media-src 'self' blob: ${storage}`,
    `connect-src 'self' ${storage}${production ? "" : " ws:"}`,
    "font-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  const incoming = new Headers(request.headers);
  incoming.set("x-nonce", nonce);
  incoming.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: incoming } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "private, no-store");
  if (process.env.APP_URL?.startsWith("https://"))
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}
export const config = { matcher: "/:path*" };
