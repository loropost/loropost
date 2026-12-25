import { z } from "zod";
import {
  bearer,
  credentials,
  form,
  graph,
  identifier,
  ProviderError,
  query,
  request,
  tokenResponse,
} from "./http";
import { photoField } from "./profile";
import { engagementNetworks } from "../core/security";

export const unifiedPermissions = [
  "instagram_basic",
  "instagram_content_publish",
  "instagram_manage_insights",
];
export const instagramScopes = () =>
  engagementNetworks().includes("instagram")
    ? [...unifiedPermissions, "instagram_manage_comments"]
    : [...unifiedPermissions];
export class InstagramLoginError extends Error {
  constructor(readonly problem: "exchange" | "scope" | "accounts" | "cancelled" | "empty") {
    super("instagram_" + problem);
  }
}

const profile = z.object({
  id: identifier,
  username: z.string().trim().min(1).max(128),
  profile_picture_url: photoField,
});
const assigned = z.object({
  data: z.array(profile).max(100),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z.object({ after: z.string().max(2048).optional() }).optional(),
    })
    .optional(),
});
const maximumLifetime = 60 * 86400 * 1000;

// Several calls share one message in the dashboard. Log which one failed, never Meta's own text.
const unavailable = (step: "owner" | "permissions" | "profiles") => (error: unknown) => {
  console.error("Instagram login", step, error instanceof ProviderError ? error.kind : "unknown");
  throw new InstagramLoginError("accounts");
};

// With some logins Meta answers /me without the system user, the portfolio or both.
const optionalId = z
  .union([identifier, z.number().transform(String)])
  .optional()
  .catch(undefined);

// The system user matches later removals sent by Meta, so look it up in the token itself if needed.
async function systemUser(app: { client_id: string; client_secret: string }, token: string) {
  const me = await request(
    z.object({ id: optionalId, client_business_id: optionalId }),
    query(graph("facebook", "me"), { fields: "id,client_business_id" }),
    { headers: bearer(token) },
  ).catch((error: unknown) => {
    if (
      error instanceof ProviderError &&
      ["provider_rejected", "permission_denied", "invalid_response"].includes(error.kind)
    )
      return { id: undefined, client_business_id: undefined };
    throw error;
  });
  if (!me.client_business_id) console.warn("Instagram login", "portfolio_missing");
  if (me.id) return me;
  const { data } = await request(
    z.object({ data: z.object({ app_id: optionalId, is_valid: z.boolean(), user_id: optionalId }) }),
    query(graph("facebook", "debug_token"), { input_token: token }),
    { headers: bearer(app.client_id + "|" + app.client_secret) },
  );
  if (!data.is_valid || data.app_id !== app.client_id) throw new ProviderError("reconnect");
  if (!data.user_id) console.warn("Instagram login", "subject_missing");
  return { ...me, id: data.user_id };
}

// A business integration system user can share more than one Instagram
// profile. Only the account subsequently selected by the owner gets a grant.
export async function redeemUnifiedInstagram(
  fields: { client_id: string; client_secret: string; code: string; redirect_uri: string },
  configId: string,
) {
  const started = Date.now();
  const token = await request(
    tokenResponse,
    graph("facebook", "oauth/access_token"),
    form(fields),
  ).catch(() => {
    throw new InstagramLoginError("exchange");
  });
  const options = { headers: bearer(token.access_token) };
  const requested = instagramScopes();
  const auth = credentials(token, requested);
  auth.expires = Math.min(auth.expires ?? Infinity, started + maximumLifetime);
  const [owner, permissions] = await Promise.all([
    systemUser(fields, token.access_token).catch(unavailable("owner")),
    auth.scopesVerified
      ? undefined
      : request(
          z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() })) }),
          query(graph("facebook", "me/permissions"), { limit: "100" }),
          options,
        ).catch((error: unknown) => {
          // Some system users do not expose this edge. Never claim verified
          // permissions solely because they appeared in the login configuration.
          if (error instanceof ProviderError && !["reconnect", "rate_limited"].includes(error.kind))
            return;
          return unavailable("permissions")(error);
        }),
  ]);
  if (permissions?.data.length) {
    auth.scopes = permissions.data
      .filter((item) => item.status === "granted")
      .map((item) => item.permission);
    auth.scopesVerified = true;
  }
  if (
    auth.scopesVerified &&
    (!auth.scopes.includes("instagram_basic") ||
      auth.scopes.some((scope) => scope !== "public_profile" && !requested.includes(scope)))
  ) {
    throw new InstagramLoginError("scope");
  }
  auth.subject = owner.id;
  auth.instagram = { businessId: owner.client_business_id, configId, appId: fields.client_id };
  const profiles = new Map<string, z.infer<typeof profile>>();
  let after: string | undefined;
  for (let page = 0; page < 5; page++) {
    const result = await request(
      assigned,
      query(graph("facebook", "me/assigned_instagram_accounts"), {
        fields: "id,username,profile_picture_url",
        limit: "50",
        ...(after ? { after } : {}),
      }),
      options,
    ).catch(unavailable("profiles"));
    for (const account of result.data) profiles.set(account.id, account);
    // Never follow arbitrary paging links or store their query strings.
    const cursor = result.paging?.cursors?.after;
    if (!result.paging?.next || !cursor || cursor === after || profiles.size >= 100) break;
    after = cursor;
  }
  if (!profiles.size) throw new InstagramLoginError("empty");
  return Array.from(profiles.values(), (item) => ({
    id: item.id,
    name: "@" + item.username,
    photo: item.profile_picture_url,
    auth,
  }));
}
