import { publicYouTubeOperator, siteOrigins } from "@loro/core/public-site";
import { type NextRequest, NextResponse } from "next/server";
import { cloud } from "@loro/core/deployment";
import { publicCloud } from "@loro/core/cloud/public";
import { renderCloudPage, cloudPaths } from "./cloud-pages";
import { renderHome } from "./home";
import { isPolicyPath, policyPaths, renderPolicy } from "./policies";

const pages = new Map<string, string>();
function homepage(site: string, app: string, spanish: boolean, policies: boolean) {
  const key = site + " " + app + " " + spanish + " " + policies;
  let page = pages.get(key);
  if (!page) {
    page = renderHome(spanish ? "es" : "en", site, app, policies);
    pages.set(key, page);
  }
  return page;
}
const policy = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

// Only explicitly listed pages and static assets are available on this origin.
// Keep all application endpoints, cookies and framework internals on the app origin.
export function routeByHost(request: NextRequest) {
  const host = request.headers.get("host")?.toLowerCase();
  const path = request.nextUrl.pathname;
  if (!process.env.PUBLIC_SITE_URL) {
    if (!cloud() || path === "/api/health") return;
    if (URL.canParse(process.env.APP_URL ?? "") && new URL(process.env.APP_URL!).host === host) return;
    return new NextResponse(null, { status: 421 });
  }
  let origins;
  try {
    origins = siteOrigins();
  } catch {
    return new NextResponse(null, { status: 503 });
  }
  const { site, app } = origins;
  if (host === app.host) return;
  if (host !== site.host) {
    // Private container probes and the platform use their own Host header.
    if (path === "/api/health") return;
    return new NextResponse(null, { status: 421 });
  }
  function respond(body: string, type = "text/plain", status = 200) {
    const response = new NextResponse(request.method === "HEAD" ? null : body, { status });
    response.headers.set("Content-Type", type + "; charset=utf-8");
    response.headers.set("Cache-Control", status === 200 ? "public, max-age=300" : "no-store");
    return response;
  }
  const operator = publicYouTubeOperator();
  const managed = publicCloud();
  // Reviewers must be able to fetch the pages and see the noindex directive.
  // Pausing registration on the live site must not deindex existing content.
  const preview = managed && (!managed.legal || process.env.CLOUD_BILLING_MODE !== "live");
  let response: NextResponse;
  if (request.method !== "GET" && request.method !== "HEAD") {
    response = respond("Method not allowed", "text/plain", 405);
    response.headers.set("Allow", "GET, HEAD");
  } else if (path === "/" || path === "/es") {
    response = respond(
      managed
        ? renderHome(path === "/es" ? "es" : "en", site.origin, app.origin, false, managed)
        : homepage(site.origin, app.origin, path === "/es", !!operator),
      "text/html",
    );
  } else if (managed && cloudPaths.includes(path)) {
    response = respond(renderCloudPage(path, site, app, managed), "text/html");
  } else if (operator && isPolicyPath(path)) {
    response = respond(renderPolicy(path, site, app, operator), "text/html");
  } else if (path === "/robots.txt") {
    response = respond(
      "User-agent: *\nAllow: /\n" + (preview ? "" : `Sitemap: ${site.origin}/sitemap.xml\n`),
    );
  } else if (path === "/sitemap.xml") {
    response = respond(
      `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site.origin}/</loc></url><url><loc>${site.origin}/es</loc></url>${(managed ? cloudPaths : operator ? policyPaths : []).map((item) => `<url><loc>${site.origin}${item}</loc></url>`).join("")}</urlset>`,
      "application/xml",
    );
  } else if (path === "/favicon.ico") {
    response = NextResponse.redirect(new URL("/website/logo.svg", site));
  } else if (
    path === "/licenses.txt" ||
    (managed && path === "/website/cloud.css") ||
    /^\/website\/(?:(?:home|policies)\.css|(?:logo|parrot|lagoon)\.svg|(?:manrope|inter)\.woff2|(?:home|calendar|analytics)-(?:en|es)-(?:wide|narrow)\.png)$/.test(
      path,
    )
  ) {
    response = NextResponse.next();
    response.headers.set("Cache-Control", "public, max-age=3600");
  } else {
    response = respond("Not found", "text/plain", 404);
  }
  if (site.protocol === "https:") response.headers.set("Strict-Transport-Security", "max-age=31536000");
  if (preview) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}
