import { createHash } from "node:crypto";
import type { Db } from "../db/index";

export function publicLink(value?: string) {
  if (!value || value.length > 2048 || !/^https:\/\//.test(value)) return;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.port
    )
      return;
    return url.href;
  } catch {
    return;
  }
}
export function operatorPolicy() {
  const privacy = publicLink(process.env.PRIVACY_URL);
  const terms = publicLink(process.env.TERMS_URL);
  const deletion = publicLink(process.env.DATA_DELETION_URL);
  const youtube =
    process.env.LIVE_PROVIDERS?.split(",").some((network) => network.trim() === "youtube") ?? false;
  const uploadNotice = {
    en: process.env.YOUTUBE_UPLOAD_NOTICE_EN?.trim().slice(0, 2000) || undefined,
    es: process.env.YOUTUBE_UPLOAD_NOTICE_ES?.trim().slice(0, 2000) || undefined,
  };
  const fingerprint =
    privacy && terms
      ? createHash("sha256")
          .update(
            JSON.stringify([privacy, terms, deletion, youtube, process.env.POLICY_VERSION || "1"]),
          )
          .digest("hex")
      : undefined;
  return { privacy, terms, deletion, youtube, fingerprint, uploadNotice };
}
export type OperatorPolicy = ReturnType<typeof operatorPolicy>;

export async function recordAcceptance(db: Db, userId: string, fingerprint?: string) {
  if (fingerprint)
    await db.query(
      "INSERT INTO policy_acceptances(user_id,fingerprint) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [userId, fingerprint],
    );
}
export async function acceptedCurrentPolicy(db: Db, userId: string) {
  const { fingerprint } = operatorPolicy();
  return (
    !!fingerprint &&
    !!(
      await db.query("SELECT 1 FROM policy_acceptances WHERE user_id=$1 AND fingerprint=$2", [
        userId,
        fingerprint,
      ])
    ).rowCount
  );
}
