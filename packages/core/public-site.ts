import { engagementNetworks } from "./security";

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

// These are intentionally public, deployment-specific values. Never infer them
// from the signed-in user, OAuth credentials or the dashboard's owner record.
export function publicYouTubeOperator() {
  const name = process.env.PUBLIC_YOUTUBE_OPERATOR?.trim();
  const email = process.env.PUBLIC_YOUTUBE_CONTACT?.trim();
  if (
    process.env.DEPLOYMENT_MODE !== "self-hosted" ||
    !name ||
    name.length > 120 ||
    /[<>\p{Cc}]/u.test(name) ||
    !email ||
    email.length > 254 ||
    !/^[a-z0-9._+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)
  )
    return;
  return {
    name,
    email,
    tiktokInbox: process.env.PUBLIC_TIKTOK_INBOX_POLICY === "true",
    instagram: process.env.PUBLIC_INSTAGRAM_POLICY === "true",
    facebook: process.env.PUBLIC_FACEBOOK_POLICY === "true",
    // The pages describe comment access as soon as its permission can be requested.
    comments: engagementNetworks(),
  };
}
