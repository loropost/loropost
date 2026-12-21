import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  calculatePKCECodeChallenge,
  generateRandomCodeVerifier,
  generateRandomState,
} from "oauth4webapi";
import { network, type Network } from "../contracts/index";
import { facebookConfigId } from "../core/meta-config";
import { acceptedCurrentPolicy, operatorPolicy, recordAcceptance } from "../core/policies";
import { redeemTikTok, TikTokLoginError } from "./tiktok-login";
import { InstagramLoginError, redeemUnifiedInstagram, unifiedPermissions } from "./instagram-login";
import { pool, transaction, first, type Db } from "../db/index";
import {
  type Actor,
  origin,
  digest,
  nonce,
  seal,
  unseal,
  audit,
  ensure,
  brandFor,
  lockGrant,
  requireScope,
  liveNetworks,
} from "../core/security";
import {
  client,
  query,
  graphVersion,
  instagramConfigId,
  graph,
  bearer,
  form,
  identifier,
  request,
  tokenResponse,
  youtube,
  type Credentials,
  credentials,
} from "./http";
import {
  channelPhoto,
  channelSnippet,
  pagePicture,
  photoField,
  profileHandle,
  thumbnail,
} from "./profile";
type Candidate = { id: string; name: string; auth: Credentials; handle?: string; avatar?: string };
type RemoteCandidate = Candidate & { photo?: string | null; smallPhoto?: string | null };
type Pending = {
  brandId: string;
  network: Network;
  grantId: string;
  verifier?: string;
  instagramConfig?: string;
  facebookConfig?: string;
  facebookApp?: string;
  candidates?: Candidate[];
};
export class FacebookLoginError extends Error {
  constructor(readonly problem: "cancelled" | "scope" | "exchange" | "pages" | "empty") {
    super("facebook_" + problem);
  }
}
export const directMode = () => process.env.TIKTOK_MODE === "direct";
export function providerScopes(network: Network) {
  switch (network) {
    case "instagram":
      if (instagramConfigId()) return [...unifiedPermissions];
      return [
        "instagram_business_basic",
        "instagram_business_content_publish",
        "instagram_business_manage_insights",
      ];
    case "facebook":
      return ["pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights"];
    case "youtube":
      return [
        "youtube.upload",
        "youtube.readonly",
        "yt-analytics.readonly",
        ...(process.env.YOUTUBE_NATIVE_SCHEDULE === "true" ? ["youtube.force-ssl"] : []),
      ].map((scope) => "https://www.googleapis.com/auth/" + scope);
    case "tiktok":
      return [
        "user.info.basic",
        "user.info.stats",
        "video.list",
        directMode() ? "video.publish" : "video.upload",
      ];
  }
}
export const redirectUri = (provider: Network) => origin() + "/api/connect/callback/" + provider;
async function storeFlow(actor: Actor, purpose: string, key: string, data: Pending) {
  const id = digest(key);
  await transaction(async (db) => {
    await lockGrant(db, actor, data.brandId);
    await db.query(
      "INSERT INTO auth_flows(digest,workspace_id,user_id,purpose,data,expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes')",
      [id, actor.workspaceId, actor.userId, purpose, { sealed: seal(data, "flow:" + id) }],
    );
  });
}
async function loadFlow(db: Db, actor: Actor, key: string, purpose: string, consume: boolean) {
  requireScope(actor, "admin");
  const id = digest(key);
  const row = await first(
    db,
    `${consume ? "DELETE" : "SELECT data"} FROM auth_flows WHERE digest=$1 AND workspace_id=$2 AND user_id=$3 AND purpose=$4 AND expires_at>now() ${consume ? "RETURNING data" : ""}`,
    [id, actor.workspaceId, actor.userId, purpose],
  );
  ensure(row, "invalid_state", 400);
  const value = unseal<Pending>(row.data.sealed, "flow:" + id);
  if (value.network === "instagram")
    ensure(value.instagramConfig === instagramConfigId(), "invalid_state", 400);
  if (value.network === "facebook")
    ensure(
      value.facebookConfig === facebookConfigId() && value.facebookApp === client("facebook").id,
      "invalid_state",
      400,
    );
  ensure(
    value.grantId === actor.grantId && liveNetworks().includes(value.network),
    "invalid_state",
    400,
  );
  return value;
}
const acceptedVersion = z
  .string()
  .regex(/^[a-f0-9]{64}$/)
  .optional();

// An existing session may predate a policy change. Check the version the
// owner actually saw, including on the way back from the account picker.
async function youtubeConsent(db: Db, actor: Actor, accepted?: string) {
  const policy = operatorPolicy();
  ensure(policy.fingerprint, "operator_policies_required", 403);
  if (accepted !== undefined) {
    ensure(accepted === policy.fingerprint, "policy_consent_required", 403, policy);
    await recordAcceptance(db, actor.userId, accepted);
  } else ensure(await acceptedCurrentPolicy(db, actor.userId), "policy_consent_required", 403, policy);
}
export async function startConnection(actor: Actor, input: unknown) {
  requireScope(actor, "admin");
  const {
    brandId,
    network: provider,
    acceptedPolicy,
  } = z.strictObject({ brandId: z.uuid(), network, acceptedPolicy: acceptedVersion }).parse(input);
  const brand = await brandFor(pool(), actor, brandId);
  ensure(!brand.simulated && liveNetworks().includes(provider), "provider_disabled", 403);
  if (provider === "youtube") {
    if (acceptedPolicy)
      await transaction(async (db) => {
        await lockGrant(db, actor, brandId);
        await youtubeConsent(db, actor, acceptedPolicy);
      });
    else await youtubeConsent(pool(), actor);
  }
  const { id } = client(provider),
    state = generateRandomState(),
    verifier = generateRandomCodeVerifier();
  const instagramConfig = provider === "instagram" ? instagramConfigId() : undefined;
  const facebookConfig = provider === "facebook" ? facebookConfigId() : undefined;
  const providers = {
    instagram: instagramConfig
      ? "https://www.facebook.com/dialog/oauth"
      : "https://www.instagram.com/oauth/authorize",
    facebook: "https://www.facebook.com/" + graphVersion() + "/dialog/oauth",
    youtube: "https://accounts.google.com/o/oauth2/v2/auth",
    tiktok: "https://www.tiktok.com/v2/auth/authorize/",
  };
  const url = query(providers[provider], {
    [provider === "tiktok" ? "client_key" : "client_id"]: id,
    response_type: "code",
    redirect_uri: redirectUri(provider),
    state,
    ...(instagramConfig
      ? {
          config_id: instagramConfig,
          override_default_response_type: "true",
          display: "popup",
          prompt: "login",
        }
      : facebookConfig
        ? { config_id: facebookConfig, override_default_response_type: "true" }
        : { scope: providerScopes(provider).join(provider === "youtube" ? " " : ",") }),
  });
  if (provider === "youtube") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "select_account consent");
    url.searchParams.set("code_challenge", await calculatePKCECodeChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");
  }
  if (provider === "instagram" && !instagramConfig) {
    url.searchParams.set("enable_fb_login", "0");
    url.searchParams.set("force_reauth", "1");
  }
  await storeFlow(actor, "provider", state, {
    instagramConfig,
    facebookConfig,
    facebookApp: provider === "facebook" ? id : undefined,
    brandId,
    network: provider,
    grantId: actor.grantId,
    verifier,
  });
  return { url: url.href };
}
export async function redeem(
  provider: Network,
  code: string,
  verifier: string,
): Promise<RemoteCandidate[]> {
  const { id, secret } = client(provider);
  const fields = {
    code,
    redirect_uri: redirectUri(provider),
    grant_type: "authorization_code",
    client_secret: secret,
  };
  const scopes = providerScopes(provider);
  if (provider === "instagram") {
    const configId = instagramConfigId();
    if (configId)
      return redeemUnifiedInstagram(
        { client_id: id, client_secret: secret, code, redirect_uri: fields.redirect_uri },
        configId,
      );
    const data = new FormData();
    for (const [name, value] of Object.entries({ ...fields, client_id: id })) data.set(name, value);
    const short = await request(tokenResponse, "https://api.instagram.com/oauth/access_token", {
      method: "POST",
      body: data,
    });
    const long = await request(
      tokenResponse,
      query("https://graph.instagram.com/access_token", {
        grant_type: "ig_exchange_token",
        client_secret: secret,
        access_token: short.access_token,
      }),
    );
    const profile = await request(
      z.object({
        user_id: z.union([
          identifier,
          z
            .int()
            .positive()
            .transform((value) => String(value)),
        ]),
        username: z.string().min(1),
        profile_picture_url: photoField,
      }),
      query(graph("instagram", "me"), { fields: "user_id,username,profile_picture_url" }),
      { headers: bearer(long.access_token) },
    );
    return [
      {
        id: profile.user_id,
        name: "@" + profile.username,
        photo: profile.profile_picture_url,
        auth: credentials(
          { ...long, permissions: long.permissions ?? short.permissions ?? short.scope },
          scopes,
        ),
      },
    ];
  }
  if (provider === "facebook") {
    const exchangeFailed = (): never => {
      throw new FacebookLoginError("exchange");
    };
    const pagesFailed = (): never => {
      throw new FacebookLoginError("pages");
    };
    const short = await request(
      tokenResponse,
      graph("facebook", "oauth/access_token"),
      form({ client_id: id, ...fields }),
    ).catch(exchangeFailed);
    const long = await request(
      tokenResponse,
      graph("facebook", "oauth/access_token"),
      form({
        grant_type: "fb_exchange_token",
        client_id: id,
        client_secret: secret,
        fb_exchange_token: short.access_token,
      }),
    ).catch(exchangeFailed);
    const session = { headers: bearer(long.access_token) };
    const owner = await request(
      z.object({ id: identifier }),
      query(graph("facebook", "me"), { fields: "id" }),
      session,
    ).catch(pagesFailed);
    const permissionList = await request(
      z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() })) }),
      query(graph("facebook", "me/permissions"), { limit: "100" }),
      session,
    ).catch(pagesFailed);
    const granted = permissionList.data
      .filter((row) => row.status === "granted")
      .map((row) => row.permission);
    if (!granted.includes("pages_show_list")) throw new FacebookLoginError("scope");
    const pages = await request(
      z.object({
        data: z.array(
          z.object({
            id: identifier,
            name: z.string(),
            access_token: z.string(),
            tasks: z.array(z.string()),
            picture: pagePicture,
            username: z.string().nullish(),
          }),
        ),
      }),
      query(graph("facebook", "me/accounts"), {
        fields: "id,name,username,picture.type(large),access_token,tasks",
        limit: "100",
      }),
      session,
    ).catch(pagesFailed);
    return pages.data
      .filter((page) =>
        page.tasks.some(
          (task) =>
            task === "CREATE_CONTENT" || task === "MANAGE" || task === "PROFILE_PLUS_CREATE_CONTENT",
        ),
      )
      .map((page) => ({
        id: page.id,
        name: page.name,
        handle: profileHandle(page.username),
        photo: page.picture?.data.is_silhouette ? null : page.picture?.data.url,
        auth: { token: page.access_token, subject: owner.id, scopes: granted, scopesVerified: true },
      }));
  }
  if (provider === "youtube") {
    const response = await request(
      tokenResponse,
      "https://oauth2.googleapis.com/token",
      form({ ...fields, client_id: id, code_verifier: verifier }),
    );
    const auth = credentials(response, scopes);
    ensure(auth.refresh && auth.scopes.includes(scopes[0]), "permission_denied", 403);
    const channels = await request(
      z.object({
        items: z.array(z.object({ id: identifier, snippet: channelSnippet })),
      }),
      query(youtube("channels"), { part: "snippet", mine: "true" }),
      { headers: bearer(auth.token) },
    );
    ensure(channels.items.length === 1, "choose_one_channel", 422);
    return channels.items.map(({ id, snippet }) => ({
      id,
      name: snippet.title,
      auth,
      photo: channelPhoto(snippet),
      handle: snippet.customUrl?.startsWith("@") ? profileHandle(snippet.customUrl) : undefined,
    }));
  }
  return redeemTikTok({ ...fields, client_key: id }, scopes);
}

// Convert only eligible choices, outside any database transaction. A large Page
// list shares a time budget and no more than four simultaneous downloads.
async function prepareChoices(provider: Network, remote: RemoteCandidate[]) {
  const choices: Candidate[] = remote.map(({ id, name, auth, handle }) => ({ id, name, auth, handle }));
  const deadline = Date.now() + 3200;
  let next = 0;
  async function prepare() {
    while (next < remote.length && Date.now() < deadline) {
      const index = next++;
      const { photo, smallPhoto } = remote[index];
      const bytes = await thumbnail(provider, photo, Math.max(1, deadline - Date.now()), smallPhoto);
      if (bytes) choices[index].avatar = bytes.toString("base64");
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, choices.length) }, prepare));
  return choices;
}
export async function callback(actor: Actor, provider: Network, params: URLSearchParams) {
  const state = z.string().min(20).max(256).parse(params.get("state"));
  const pending = await transaction(async (db) => {
    await lockGrant(db, actor);
    return loadFlow(db, actor, state, "provider", true);
  });
  ensure(pending.network === provider, "invalid_state", 400);
  if (provider === "facebook" && params.has("error"))
    throw new FacebookLoginError(params.get("error") === "access_denied" ? "cancelled" : "scope");
  if (provider === "instagram" && params.has("error"))
    throw new InstagramLoginError(params.get("error") === "access_denied" ? "cancelled" : "scope");
  if (provider === "tiktok" && params.has("error")) {
    if (
      ["error", "error_description", "error_reason"].some((name) =>
        /\bnon_sandbox_target\b/i.test(params.get(name) ?? ""),
      )
    )
      throw new TikTokLoginError("sandbox");
    throw new TikTokLoginError(params.get("error") === "access_denied" ? "cancelled" : "request");
  }
  const code = z.string().min(1).max(8192).parse(params.get("code"));
  const candidates = await prepareChoices(provider, await redeem(provider, code, pending.verifier!));
  if (provider === "facebook" && !candidates.length) throw new FacebookLoginError("empty");
  ensure(candidates.length > 0, "no_accounts", 403);
  const key = nonce();
  await storeFlow(actor, "selection", key, { ...pending, verifier: undefined, candidates });
  return key;
}
export async function selectConnection(actor: Actor, input: unknown, confirm: boolean) {
  const { pending, brandId, identity, acceptedPolicy } = z
    .strictObject({
      pending: z.string().min(20).max(128),
      brandId: z.uuid(),
      identity: identifier.optional(),
      acceptedPolicy: acceptedVersion,
    })
    .parse(input);
  return transaction(async (db) => {
    const brand = await lockGrant(db, actor, brandId);
    ensure(brand);
    const context = await loadFlow(db, actor, pending, "selection", confirm);
    ensure(context.brandId === brandId && context.candidates, "invalid_state", 400);
    ensure(!brand.simulated, "invalid_brand", 400);
    if (!confirm)
      return {
        network: context.network,
        items: context.candidates.map(({ id, name, handle, avatar }) => ({
          id,
          name,
          ...(handle && { handle }),
          ...(avatar && { avatar }),
        })),
      };
    const chosen = context.candidates.find((item) => item.id === identity);
    ensure(chosen);
    const provider = context.network;
    if (provider === "youtube") await youtubeConsent(db, actor, acceptedPolicy);
    const existing = await first(
      db,
      "SELECT id FROM oauth_grants WHERE workspace_id=$1 AND brand_id=$2 AND provider=$3 AND identity=$4 FOR UPDATE",
      [actor.workspaceId, brandId, provider, chosen.id],
    );
    const grantId = existing?.id || randomUUID();
    const auth = chosen.auth;
    await db.query(
      `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,expires_at,scopes_verified)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET credentials=excluded.credentials,scopes=excluded.scopes,expires_at=excluded.expires_at,scopes_verified=excluded.scopes_verified,refreshed_at=now(),revoked_at=NULL`,
      [
        grantId,
        actor.workspaceId,
        brandId,
        provider,
        chosen.id,
        seal(auth, "grant:" + grantId),
        auth.scopes,
        auth.expires ? new Date(auth.expires) : null,
        !!auth.scopesVerified,
      ],
    );
    await db.query("UPDATE oauth_grants SET subject_fingerprint=$2 WHERE id=$1", [
      grantId,
      auth.subject ? digest(auth.subject) : null,
    ]);
    const row = await first(
      db,
      `INSERT INTO social_accounts(workspace_id,brand_id,grant_id,network,remote_id,name,profile_checked_at,profile_handle,profile_image,profile_image_at)
 VALUES($1,$2,$3,$4,$5,$6,now(),$7,$8,CASE WHEN $8::bytea IS NOT NULL THEN now() END)
 ON CONFLICT(workspace_id,network,remote_id) DO UPDATE SET grant_id=excluded.grant_id,name=excluded.name,state='active',next_sync_at=now(),sync_error=NULL,profile_checked_at=now(),sync_lease_id=NULL,sync_lease_until=NULL,
 profile_handle=excluded.profile_handle,profile_image=excluded.profile_image,profile_image_at=excluded.profile_image_at
 WHERE social_accounts.brand_id=excluded.brand_id RETURNING id`,
      [
        actor.workspaceId,
        brandId,
        grantId,
        provider,
        chosen.id,
        chosen.name.slice(0, 128),
        chosen.handle ?? null,
        chosen.avatar ? Buffer.from(chosen.avatar, "base64") : null,
      ],
    );
    ensure(row, "account_already_connected", 409);
    await audit(db, actor, "connect_" + provider, row.id);
    return { accountId: row.id };
  });
}
