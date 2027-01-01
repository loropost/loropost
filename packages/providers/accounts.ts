import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  calculatePKCECodeChallenge,
  generateRandomCodeVerifier,
  generateRandomState,
} from "oauth4webapi";
import { network, type Network } from "../contracts/index";
import { excerpt } from "../core/text";
import { facebookConfigId } from "../core/meta-config";
import { acceptedCurrentPolicy, operatorPolicy, recordAcceptance } from "../core/policies";
import { redeemTikTok, TikTokLoginError } from "./tiktok-login";
import { InstagramLoginError, instagramScopes, redeemUnifiedInstagram } from "./instagram-login";
import { linkedinScopes, redeemLinkedIn } from "./linkedin-login";
import { connectionKey, renewalDeadline } from "./tokens";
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
  engagementNetworks,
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
  ProviderError,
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
  facebookPageId?: string;
  candidates?: Candidate[];
  startedAt?: string;
};
export class FacebookLoginError extends Error {
  constructor(
    readonly problem: "cancelled" | "scope" | "exchange" | "pages" | "empty" | "tasks" | "page_access",
  ) {
    super("facebook_" + problem);
  }
}
import { workspaceNetworks } from "../core/cloud/networks";
export const directMode = () => process.env.TIKTOK_MODE === "direct";
export function providerScopes(network: Network) {
  const engagement = engagementNetworks().includes(network);
  switch (network) {
    case "instagram":
      if (instagramConfigId()) return instagramScopes();
      return [
        "instagram_business_basic",
        "instagram_business_content_publish",
        "instagram_business_manage_insights",
        ...(engagement ? ["instagram_business_manage_comments"] : []),
      ];
    case "facebook":
      return [
        "pages_show_list",
        "pages_manage_posts",
        "pages_read_engagement",
        "read_insights",
        ...(engagement ? ["pages_manage_engagement", "pages_read_user_content"] : []),
      ];
    case "youtube":
      return [
        "youtube.upload",
        "youtube.readonly",
        "yt-analytics.readonly",
        ...(engagement || process.env.YOUTUBE_NATIVE_SCHEDULE === "true" ? ["youtube.force-ssl"] : []),
      ].map((scope) => "https://www.googleapis.com/auth/" + scope);
    case "tiktok":
      return [
        "user.info.basic",
        "user.info.stats",
        "video.list",
        directMode() ? "video.publish" : "video.upload",
      ];
    case "linkedin":
      return linkedinScopes();
  }
}
export const redirectUri = (provider: Network) => origin() + "/api/connect/callback/" + provider;
async function storeFlow(actor: Actor, purpose: string, key: string, data: Pending) {
  const id = digest(key);
  await transaction(async (db) => {
    await lockGrant(db, actor, data.brandId);
    await db.query(
      "INSERT INTO auth_flows(digest,workspace_id,user_id,purpose,data,expires_at,related_accounts) VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes',$6)",
      [
        id,
        actor.workspaceId,
        actor.userId,
        purpose,
        { sealed: seal(data, "flow:" + id) },
        data.candidates?.map((item) => connectionKey(actor.workspaceId, data.network, item.id)),
      ],
    );
  });
}
async function loadFlow(db: Db, actor: Actor, key: string, purpose: string, consume: boolean) {
  requireScope(actor, "admin");
  const id = digest(key);
  const row = await first(
    db,
    `${consume ? "DELETE" : "SELECT data"} FROM auth_flows WHERE digest=$1 AND workspace_id=$2 AND user_id=$3 AND purpose=$4 AND expires_at>clock_timestamp() ${consume ? "RETURNING data,(expires_at-interval '10 minutes')::text AS started" : ""}`,
    [id, actor.workspaceId, actor.userId, purpose],
  );
  ensure(row, "invalid_state", 400);
  const value = unseal<Pending>(row.data.sealed, "flow:" + id);
  if (consume) value.startedAt = row.started;
  if (value.network === "instagram")
    ensure(value.instagramConfig === instagramConfigId(), "invalid_state", 400);
  if (value.network === "facebook")
    ensure(
      value.facebookConfig === facebookConfigId() && value.facebookApp === client("facebook").id,
      "invalid_state",
      400,
    );
  ensure(
    value.grantId === actor.grantId &&
      (await workspaceNetworks(db, actor.workspaceId)).includes(value.network),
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
    facebookPageId,
  } = z
    .strictObject({
      brandId: z.uuid(),
      network,
      acceptedPolicy: acceptedVersion,
      facebookPageId: pageId.optional(),
    })
    .refine((value) => !value.facebookPageId || value.network === "facebook")
    .parse(input);
  const brand = await brandFor(pool(), actor, brandId);
  ensure(
    !brand.simulated && (await workspaceNetworks(pool(), actor.workspaceId)).includes(provider),
    "provider_disabled",
    403,
  );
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
    linkedin: "https://www.linkedin.com/oauth/v2/authorization",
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
        : {
            scope: providerScopes(provider).join(
              ["youtube", "linkedin"].includes(provider) ? " " : ",",
            ),
          }),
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
    facebookPageId,
    facebookApp: provider === "facebook" ? id : undefined,
    brandId,
    network: provider,
    grantId: actor.grantId,
    verifier,
  });
  return { url: url.href };
}
const pageId = z.string().regex(/^[1-9]\d{4,24}$/);
const pageProfile = z.object({
  id: identifier,
  name: z.string().min(1),
  picture: pagePicture,
  username: z.string().nullish(),
});
const managedPage = pageProfile.extend({
  access_token: z.string().min(1),
  tasks: z.array(z.string()),
});
const pageList = z.object({
  data: z.array(managedPage),
  paging: z
    .object({
      next: z.string().optional(),
      cursors: z.object({ after: z.string().max(4096).optional() }).optional(),
    })
    .optional(),
});
function canCreate(tasks: string[]) {
  return tasks.some((task) =>
    ["CREATE_CONTENT", "MANAGE", "PROFILE_PLUS_CREATE_CONTENT", "PROFILE_PLUS_FULL_CONTROL"].includes(
      task,
    ),
  );
}
async function facebookChoices(
  userToken: string,
  subject: string,
  scopes: string[],
  target?: string,
): Promise<RemoteCandidate[]> {
  const session = { headers: bearer(userToken) };
  const pagesFailed = (): never => {
    throw new FacebookLoginError("pages");
  };
  const pageDenied = (error?: unknown): never => {
    if (
      error instanceof ProviderError &&
      ["network_error", "rate_limited", "reconnect"].includes(error.kind)
    )
      return pagesFailed();
    throw new FacebookLoginError("page_access");
  };
  const candidate = (
    profile: z.infer<typeof pageProfile>,
    token: string,
    verified: boolean,
  ): RemoteCandidate => ({
    id: profile.id,
    name: profile.name,
    handle: profileHandle(profile.username),
    photo: profile.picture?.data.is_silhouette ? null : profile.picture?.data.url,
    auth: { token, subject, scopes, scopesVerified: verified },
  });
  const results = new Map<string, RemoteCandidate>();
  const seen = new Set<string>();
  let after = "";
  // Only reuse a bounded cursor. Never follow Meta's next URL, which may contain a token.
  for (let batch = 0; batch < 5; batch++) {
    const list = await request(
      pageList,
      query(graph("facebook", "me/accounts"), {
        fields: "id,name,username,picture.type(large),access_token,tasks",
        limit: "100",
        ...(after && { after }),
      }),
      session,
    ).catch(pagesFailed);
    for (const page of list.data) {
      if (target && target !== page.id) continue;
      if (!canCreate(page.tasks)) {
        if (target) throw new FacebookLoginError("tasks");
        continue;
      }
      if (page.access_token === userToken) return pagesFailed();
      const choice = candidate(page, page.access_token, true);
      if (target) return [choice];
      results.set(page.id, choice);
    }
    const next = list.paging?.cursors?.after;
    if (!list.paging?.next || !next || seen.has(next)) break;
    seen.add(next);
    after = next;
  }
  if (!target) return [...results.values()];
  // A portfolio Page can be absent from the list. Only Meta can issue its Page token.
  if (
    !pageId.safeParse(target).success ||
    !scopes.includes("pages_manage_posts") ||
    !scopes.includes("pages_read_engagement")
  )
    throw new FacebookLoginError("scope");
  const direct = await request(
    z.object({ id: z.literal(target), access_token: z.string().min(1) }),
    query(graph("facebook", target), { fields: "id,access_token" }),
    session,
  ).catch(pageDenied);
  if (direct.access_token === userToken) return pageDenied();
  const profile = await request(
    pageProfile.extend({ id: z.literal(target), can_post: z.boolean().optional() }),
    query(graph("facebook", "me"), { fields: "id,name,username,picture.type(large),can_post" }),
    { headers: bearer(direct.access_token) },
  ).catch(pageDenied);
  // Check Page-level publishing access in addition to the user's granted scopes.
  if (profile.can_post === false) throw new FacebookLoginError("tasks");
  return [candidate(profile, direct.access_token, profile.can_post === true)];
}

export async function redeem(
  provider: Network,
  code: string,
  verifier: string,
  facebookPageId?: string,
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
    return facebookChoices(long.access_token, owner.id, granted, facebookPageId);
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
  if (provider === "linkedin") return redeemLinkedIn({ ...fields, client_id: id }, scopes);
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
import { enforceInventory } from "../core/cloud/quotas";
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
  const candidates = await prepareChoices(
    provider,
    await redeem(provider, code, pending.verifier!, pending.facebookPageId),
  );
  if (provider === "facebook" && !candidates.length) throw new FacebookLoginError("empty");
  ensure(candidates.length > 0, "no_accounts", 403);
  const key = nonce();
  await storeFlow(actor, "selection", key, { ...pending, verifier: undefined, candidates });
  return key;
}
type AccountChoices = {
  network: Network;
  items: Pick<Candidate, "id" | "name" | "handle" | "avatar">[];
};
type ConnectedAccount = { accountId: string; paused?: boolean };
export function selectConnection<C extends boolean>(
  actor: Actor,
  input: unknown,
  confirm: C,
): Promise<C extends true ? ConnectedAccount : AccountChoices>;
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
    const context = await loadFlow(db, actor, pending, "selection", false);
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
    // Two fresh callbacks can choose the same profile simultaneously, even
    // under different brands. Disconnect also locks the account before the
    // grant and invalidates outstanding selections. Consume this selection
    // only after acquiring those locks.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 57))", [
      JSON.stringify([actor.workspaceId, provider, chosen.id]),
    ]);
    const current = await first(
      db,
      "SELECT brand_id FROM social_accounts WHERE workspace_id=$1 AND network=$2 AND remote_id=$3 FOR UPDATE",
      [actor.workspaceId, provider, chosen.id],
    );
    ensure(!current || current.brand_id === brandId, "account_already_connected", 409);
    // A late callback or a fresh selection during a remote revocation
    // must not reconnect credentials that the worker is about to revoke.
    const blocked = await first(
      db,
      `SELECT p.grant_id IS NOT NULL AS pending
      FROM oauth_grants g LEFT JOIN pending_revocations p ON p.grant_id=g.id
      WHERE g.revocation_key=$1 AND (p.grant_id IS NOT NULL OR $2::timestamptz IS NULL OR g.revoked_at>=$2)
      ORDER BY pending DESC LIMIT 1`,
      [connectionKey(actor.workspaceId, provider, chosen.id), context.startedAt],
    );
    ensure(!blocked?.pending, "revocation_pending", 409);
    ensure(!blocked, "invalid_state", 400);
    const consumed = await db.query(
      "DELETE FROM auth_flows WHERE digest=$1 AND workspace_id=$2 AND user_id=$3 AND purpose='selection' AND expires_at>clock_timestamp()",
      [digest(pending), actor.workspaceId, actor.userId],
    );
    ensure(consumed.rowCount, "invalid_state", 400);
    const existing = await first(
      db,
      "SELECT id FROM oauth_grants WHERE workspace_id=$1 AND brand_id=$2 AND provider=$3 AND identity=$4 FOR UPDATE",
      [actor.workspaceId, brandId, provider, chosen.id],
    );
    const grantId = existing?.id || randomUUID();
    const auth = chosen.auth;
    await db.query(
      `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,expires_at,scopes_verified,renew_by,subject_fingerprint)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO UPDATE SET subject_fingerprint=excluded.subject_fingerprint,credentials=excluded.credentials,renew_by=excluded.renew_by,scopes=excluded.scopes,expires_at=excluded.expires_at,scopes_verified=excluded.scopes_verified,refreshed_at=now(),revoked_at=NULL`,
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
        renewalDeadline(provider, auth),
        auth.subject ? digest(auth.subject) : null,
      ],
    );
    const row = await first<{ id: string; state: string }>(
      db,
      `INSERT INTO social_accounts(workspace_id,brand_id,grant_id,network,remote_id,name,profile_checked_at,profile_handle,profile_image,profile_image_at)
 VALUES($1,$2,$3,$4,$5,$6,now(),$7,$8,CASE WHEN $8::bytea IS NOT NULL THEN now() END)
 ON CONFLICT(workspace_id,network,remote_id) DO UPDATE SET authorization_version=social_accounts.authorization_version+1,grant_id=excluded.grant_id,name=excluded.name,
 state=CASE WHEN social_accounts.state='paused' THEN 'paused' ELSE 'active' END,
 next_sync_at=now(),sync_error=NULL,profile_checked_at=now(),sync_lease_id=NULL,sync_lease_until=NULL,
 profile_handle=excluded.profile_handle,profile_image=excluded.profile_image,profile_image_at=excluded.profile_image_at
 WHERE social_accounts.brand_id=excluded.brand_id RETURNING id,state`,
      [
        actor.workspaceId,
        brandId,
        grantId,
        provider,
        chosen.id,
        excerpt(chosen.name, 128),
        chosen.handle ?? null,
        chosen.avatar ? Buffer.from(chosen.avatar, "base64") : null,
      ],
    );
    ensure(row, "account_already_connected", 409);
    await enforceInventory(db, actor.workspaceId, "accounts");
    await audit(db, actor, "connect_" + provider, row.id);
    return row.state === "paused" ? { accountId: row.id, paused: true } : { accountId: row.id };
  });
}
