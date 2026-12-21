// Enabling the public pages is opt-in. A different port alone would still share cookies.
function parseOrigin(value: string) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.origin !== value ||
    url.hostname.endsWith(".") ||
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))
  )
    throw new Error("Invalid site origin");
  return url;
}
export function siteOrigins() {
  const site = parseOrigin(process.env.PUBLIC_SITE_URL || "");
  const app = parseOrigin(process.env.APP_URL || "");
  if (site.hostname === app.hostname) throw new Error("Public site requires a different host");
  return { site, app };
}
