import { createHmac } from "node:crypto";
import { z } from "zod";
import { pool, transaction, first } from "../db/index";
import { client, identifier, instagramConfigId } from "./http";
import { ensure, same, digest, origin } from "../core/security";
import { sharedMetaApp } from "../core/meta-config";
import { disconnect } from "./tokens";
type Provider = "facebook" | "instagram" | "tiktok";
const recent = (timestamp: number) =>
  ensure(
    Number.isSafeInteger(timestamp) && Math.abs(Math.floor(Date.now() / 1000) - timestamp) <= 300,
    "expired_event",
    401,
  );
// Unified Login has a single pair of Meta callbacks. Only handle accounts
// belonging to the app whose credentials authenticated the notification.
function destinations(provider: Provider): Provider[] {
  if (provider !== "facebook" || !instagramConfigId()) return [provider];
  if (sharedMetaApp()) return ["facebook", "instagram"];
  if (!process.env.FACEBOOK_CLIENT_ID && !process.env.FACEBOOK_CLIENT_SECRET) return ["instagram"];
  const instagram = client("instagram");
  const facebook = client("facebook");
  return instagram.id === facebook.id && same(instagram.secret, facebook.secret)
    ? ["facebook", "instagram"]
    : ["facebook"];
}
export function verifyEvent(provider: Provider, body: string, headers: Headers) {
  const { id, secret } = client(destinations(provider)[0]);
  if (provider === "tiktok") {
    const signature = headers.get("TikTok-Signature") || "";
    const parts = signature.split(",").map((value) => value.trim());
    const timestamp = parts.find((pair) => pair.startsWith("t="))?.slice(2);
    recent(Number(timestamp));
    const expected = createHmac("sha256", secret)
      .update(timestamp + "." + body)
      .digest("hex");
    ensure(
      parts.some((part) => part.startsWith("s=") && same(expected, part.slice(2))),
      "invalid_signature",
      401,
    );
    const data = z
      .object({ event: z.string(), client_key: z.string(), user_openid: identifier.optional() })
      .parse(JSON.parse(body));
    ensure(data.client_key === id, "invalid_signature", 401);
    return {
      identity: data.event === "authorization.removed" ? identifier.parse(data.user_openid) : undefined,
      key: digest(body),
    };
  }
  const signed = new URLSearchParams(body).get("signed_request");
  ensure(signed, "invalid_signature", 401);
  const [signature, payload, extra] = signed.split(".");
  ensure(
    payload &&
      !extra &&
      same(signature, createHmac("sha256", secret).update(payload).digest("base64url")),
    "invalid_signature",
    401,
  );
  const data = z
    .object({ algorithm: z.literal("HMAC-SHA256"), issued_at: z.int(), user_id: identifier })
    .parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
  recent(data.issued_at);
  return { identity: data.user_id, key: digest(signed) };
}
export async function receiveEvent(provider: Provider, body: string, headers: Headers) {
  const event = verifyEvent(provider, body, headers);
  await transaction(async (db) => {
    const saved = await db.query(
      "INSERT INTO webhook_events(provider,digest) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [provider, event.key],
    );
    if (!saved.rowCount || !event.identity) return;
    const rows = await db.query(
      `SELECT a.id FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id WHERE a.network=ANY($1) AND (a.remote_id=$2 OR g.subject_fingerprint=$3) AND g.revoked_at IS NULL ORDER BY a.id`,
      [destinations(provider), event.identity, digest(event.identity)],
    );
    for (const account of rows.rows) await disconnect(db, account.id, true);
  });
  return provider === "tiktok"
    ? { ok: true }
    : { url: origin() + "/api/deletion/" + event.key, confirmation_code: event.key };
}
export async function deletionStatus(code: string) {
  ensure(/^[a-f0-9]{64}$/.test(code));
  const result = await first(
    pool(),
    "SELECT received_at FROM webhook_events WHERE digest=$1 AND provider IN ('instagram','facebook')",
    [code],
  );
  ensure(result);
  return { status: "completed", completedAt: result.received_at };
}
