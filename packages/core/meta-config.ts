import { ensure } from "./security";

export function validConfigId(id: string) {
  return /^[1-9]\d{4,24}$/.test(id);
}

export function facebookConfigId() {
  const id = process.env.FACEBOOK_CONFIG_ID;
  if (!id) return;
  ensure(validConfigId(id) && id !== process.env.INSTAGRAM_CONFIG_ID, "invalid_facebook_config", 503);
  return id;
}

// Opt in only for a single Meta app. The Page login is a user grant, never
// the system-user grant created for Instagram. Do not copy the sealed secret.
export function sharedMetaApp() {
  if (process.env.FACEBOOK_USE_INSTAGRAM_APP !== "true") return false;
  ensure(
    validConfigId(process.env.INSTAGRAM_CONFIG_ID ?? "") &&
      facebookConfigId() &&
      !process.env.FACEBOOK_CLIENT_ID &&
      !process.env.FACEBOOK_CLIENT_SECRET,
    "invalid_shared_meta_app",
    503,
  );
  return true;
}
