import type { Network } from "./contract";
export type AccessState = "granted" | "missing" | "unverified" | "simulated" | "unavailable";
export type PermissionSource = {
  network: Network;
  scopes: string[] | null;
  verified: boolean | null;
  state: string;
  // LinkedIn asks for a different permission for a profile and for a Page.
  remoteId?: string;
};
const youtube = (scope: string) => "https://www.googleapis.com/auth/" + scope;
export function accountPermissions(account: PermissionSource, simulated: boolean) {
  const { network, verified, scopes, state } = account;
  const has = (...required: string[]) => !!scopes && required.every((scope) => scopes.includes(scope));
  function status(granted: boolean): AccessState {
    if (state === "disconnected" || state === "reconnect") return "unavailable";
    if (simulated) return "simulated";
    if (!scopes) return "unavailable";
    return verified ? (granted ? "granted" : "missing") : "unverified";
  }
  const publish = {
    instagram: has("instagram_business_content_publish") || has("instagram_content_publish"),
    facebook: has("pages_manage_posts", "pages_read_engagement"),
    youtube:
      has(youtube("youtube.upload")) &&
      (has(youtube("youtube.readonly")) || has(youtube("youtube.force-ssl"))),
    tiktok: has(process.env.TIKTOK_MODE === "direct" ? "video.publish" : "video.upload"),
    linkedin: has(
      account.remoteId?.startsWith("organization-") ? "w_organization_social" : "w_member_social",
    ),
  }[network];
  const metrics = {
    instagram: has("instagram_business_manage_insights") || has("instagram_manage_insights"),
    facebook: has("pages_read_engagement", "read_insights"),
    youtube: has(youtube("youtube.readonly"), youtube("yt-analytics.readonly")),
    tiktok: has("video.list", "user.info.stats"),
    linkedin: has("rw_organization_admin"),
  }[network];
  const comments = {
    instagram: has("instagram_business_manage_comments") || has("instagram_manage_comments"),
    facebook: has("pages_manage_engagement"),
    youtube: has(youtube("youtube.force-ssl")),
    tiktok: false,
    linkedin: publish,
  }[network];
  const cover =
    network === "facebook" ? has("pages_manage_engagement", "pages_read_user_content") : publish;
  const publishPermission = status(publish);
  const unsupported = simulated ? "simulated" : "unavailable";
  // LinkedIn only offers measurements for Pages. That is not a permission the owner can add.
  const analyticsPermission =
    network === "linkedin" && !metrics && !simulated ? "unavailable" : status(metrics);
  const commentPermission = network === "tiktok" ? unsupported : status(comments);
  const coverPermission = network === "tiktok" ? unsupported : status(cover);
  const nativeSchedule =
    network === "youtube" &&
    process.env.YOUTUBE_NATIVE_SCHEDULE === "true" &&
    publishPermission === "granted" &&
    has(youtube("youtube.force-ssl"));
  return {
    publishPermission,
    analyticsPermission,
    commentPermission,
    coverPermission,
    nativeSchedule,
  } satisfies Record<string, AccessState | boolean>;
}
