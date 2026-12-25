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

// Meta can leave out the portfolio. Only the system user is needed, to match later removals.
async function systemUser(options: RequestInit) {
  const read = (fields: string) =>
    request(
      z.object({ id: identifier, client_business_id: identifier.optional().catch(undefined) }),
      query(graph("facebook", "me"), { fields }),
      options,
    );
  const owner = await read("id,client_business_id").catch((error: unknown) => {
    if (
      error instanceof ProviderError &&
      ["provider_rejected", "permission_denied"].includes(error.kind)
    )
      return read("id");
    throw error;
  });
  if (!owner.client_business_id) console.warn("Instagram login", "portfolio_missing");
  return owner;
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
    systemUser(options).catch(unavailable("owner")),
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
