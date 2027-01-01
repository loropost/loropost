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
const pageSize = 100;
const pageBatches = 5;
const pageList = z.object({
  data: z.array(managedPage).max(pageSize),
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
  for (let batch = 0; batch < pageBatches; batch++) {
    const list = await request(
      pageList,
      query(graph("facebook", "me/accounts"), {
        fields: "id,name,username,picture.type(large),access_token,tasks",
        limit: String(pageSize),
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
import { checkAccountCapacity } from "../core/cloud/quotas";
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
type PageConnection = "active" | "paused" | "reconnect" | "other_brand";
export type AccountChoices = {
  network: Network;
  items: (Pick<Candidate, "id" | "name" | "handle" | "avatar"> & { connection?: PageConnection })[];
};
type ConnectedAccount = { accountId: string; paused?: boolean };
async function pageConnections(db: Db, workspaceId: string, brandId: string, candidates: Candidate[]) {
  // Show only the status of Pages already shared in this particular login.
  const { rows } = await db.query<{ remote_id: string; connection: PageConnection }>(
    `SELECT remote_id,CASE WHEN brand_id=$2 THEN state ELSE 'other_brand' END AS connection
     FROM social_accounts WHERE workspace_id=$1 AND network='facebook'
       AND state<>'disconnected' AND remote_id=ANY($3::text[])`,
    [workspaceId, brandId, candidates.map((item) => item.id)],
  );
  return new Map(rows.map((row) => [row.remote_id, row.connection]));
}
export function selectConnection<C extends boolean, I>(
  actor: Actor,
  input: I,
  confirm: C,
): Promise<
  C extends true
    ? I extends { identities: unknown }
      ? { accounts: ConnectedAccount[] }
      : ConnectedAccount
    : AccountChoices
>;
export async function selectConnection(actor: Actor, input: unknown, confirm: boolean) {
  const { pending, brandId, identity, identities, acceptedPolicy } = z
    .strictObject({
      pending: z.string().min(20).max(128),
      brandId: z.uuid(),
      identity: identifier.optional(),
      identities: z
        .array(identifier)
        .min(1)
        .max(pageBatches * pageSize)
        .optional(),
      acceptedPolicy: acceptedVersion,
    })
    .parse(input);
  ensure(
    confirm ? (identity === undefined) !== (identities === undefined) : !identity && !identities,
    "invalid_input",
    400,
  );
  if (identities) ensure(new Set(identities).size === identities.length, "invalid_input", 400);
  return transaction(async (db) => {
    const brand = await lockGrant(db, actor, brandId);
    ensure(brand);
    const context = await loadFlow(db, actor, pending, "selection", false);
    ensure(context.brandId === brandId && context.candidates, "invalid_state", 400);
    ensure(!brand.simulated, "invalid_brand", 400);
    const provider = context.network;
    if (!confirm) {
      const connected =
        provider === "facebook"
          ? await pageConnections(db, actor.workspaceId, brandId, context.candidates)
          : undefined;
      return {
        network: provider,
        items: context.candidates.map(({ id, name, handle, avatar }) => ({
          id,
          name,
          ...(handle && { handle }),
          ...(avatar && { avatar }),
          ...(connected?.has(id) && { connection: connected.get(id) }),
        })),
      };
    }
    ensure(!identities || provider === "facebook", "invalid_input", 400);
    const available = new Map(context.candidates.map((item) => [item.id, item]));
    const ids = identities ?? [identity!];
    const chosen = ids.map((id) => {
      const candidate = available.get(id);
      ensure(candidate, "invalid_input", 400);
      return candidate;
    });
    if (provider === "youtube") await youtubeConsent(db, actor, acceptedPolicy);
    // Order overlapping selections independently of checkbox order, even for
    // new Pages with no row yet. Match the account lock order in webhooks.
    await db.query(
      `SELECT pg_advisory_xact_lock(lock_id) FROM (
        SELECT hashtextextended(key, 57) AS lock_id FROM unnest($1::text[]) AS keys(key) ORDER BY lock_id
      ) ordered`,
      [ids.map((id) => JSON.stringify([actor.workspaceId, provider, id]))],
    );
    const current = await db.query<{ brand_id: string; state: string }>(
      `SELECT brand_id,state FROM social_accounts WHERE workspace_id=$1 AND network=$2
        AND remote_id=ANY($3::text[]) ORDER BY id FOR UPDATE`,
      [actor.workspaceId, provider, ids],
    );
    ensure(
      current.rows.every((row) => row.brand_id === brandId),
      "account_already_connected",
      409,
    );
    // A late callback or a fresh selection during a remote revocation
    // must not reconnect credentials that the worker is about to revoke.
    const blocked = await first(
      db,
      `SELECT p.grant_id IS NOT NULL AS pending
      FROM oauth_grants g LEFT JOIN pending_revocations p ON p.grant_id=g.id
      WHERE g.revocation_key=ANY($1::text[]) AND (p.grant_id IS NOT NULL OR $2::timestamptz IS NULL OR g.revoked_at>=$2)
      ORDER BY pending DESC LIMIT 1`,
      [ids.map((id) => connectionKey(actor.workspaceId, provider, id)), context.startedAt],
    );
    ensure(!blocked?.pending, "revocation_pending", 409);
    ensure(!blocked, "invalid_state", 400);
    // Disconnect locks accounts, then grants and invalidates outstanding
    // selections. Recheck expiry only after waiting for those locks.
    const existing = await db.query<{ id: string; identity: string }>(
      `SELECT id,identity FROM oauth_grants WHERE workspace_id=$1 AND brand_id=$2
       AND provider=$3 AND identity=ANY($4::text[]) ORDER BY id FOR UPDATE`,
      [actor.workspaceId, brandId, provider, ids],
    );
    const renewals = current.rows.filter((row) => row.state !== "disconnected").length;
    await checkAccountCapacity(db, actor.workspaceId, ids.length - renewals);
    const consumed = await db.query(
      "DELETE FROM auth_flows WHERE digest=$1 AND workspace_id=$2 AND user_id=$3 AND purpose='selection' AND expires_at>clock_timestamp()",
      [digest(pending), actor.workspaceId, actor.userId],
    );
    ensure(consumed.rowCount, "invalid_state", 400);
    const grantIds = new Map(existing.rows.map((row) => [row.identity, row.id]));
    const accounts = await saveConnections(db, actor, brandId, provider, chosen, grantIds);
    await audit(
      db,
      actor,
      "connect_" + provider,
      accounts.map((item) => item.accountId),
    );
    return identities ? { accounts } : accounts[0];
  });
}

// Keep a separate encrypted grant for each identity, including renewals.
// Two set-based writes keep the number of DB round trips independent of Page count.
async function saveConnections(
  db: Db,
  actor: Actor,
  brandId: string,
  provider: Network,
  chosen: Candidate[],
  grantIds: Map<string, string>,
): Promise<ConnectedAccount[]> {
  const grants = chosen.map(({ id, auth }) => {
    const grantId = grantIds.get(id) ?? randomUUID();
    return {
      id: grantId,
      identity: id,
      credentials: seal(auth, "grant:" + grantId),
      scopes: auth.scopes,
      expires_at: auth.expires ? new Date(auth.expires) : null,
      verified: !!auth.scopesVerified,
      renew_by: renewalDeadline(provider, auth),
      subject: auth.subject ? digest(auth.subject) : null,
    };
  });
  await db.query(
    `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,expires_at,scopes_verified,renew_by,subject_fingerprint)
     SELECT id,$1,$2,$3,identity,credentials,scopes,expires_at,verified,renew_by,subject
     FROM jsonb_to_recordset($4::jsonb) AS g(id uuid,identity text,credentials text,scopes text[],
       expires_at timestamptz,verified boolean,renew_by timestamptz,subject text)
     ON CONFLICT(id) DO UPDATE SET subject_fingerprint=excluded.subject_fingerprint,
       credentials=excluded.credentials,renew_by=excluded.renew_by,scopes=excluded.scopes,
       expires_at=excluded.expires_at,scopes_verified=excluded.scopes_verified,refreshed_at=now(),revoked_at=NULL`,
    [actor.workspaceId, brandId, provider, JSON.stringify(grants)],
  );
  const profiles = chosen.map(({ id, name, handle, avatar }, i) => ({
    remote_id: id,
    grant_id: grants[i].id,
    name: excerpt(name, 128),
    handle,
    avatar,
  }));
  const { rows } = await db.query<{ id: string; state: string; remote_id: string }>(
    `INSERT INTO social_accounts(workspace_id,brand_id,grant_id,network,remote_id,name,profile_checked_at,profile_handle,profile_image,profile_image_at)
     SELECT $1,$2,grant_id,$3,remote_id,name,now(),handle,decode(avatar,'base64'),CASE WHEN avatar IS NOT NULL THEN now() END
     FROM jsonb_to_recordset($4::jsonb) AS a(grant_id uuid,remote_id text,name text,handle text,avatar text)
     ON CONFLICT(workspace_id,network,remote_id) DO UPDATE SET
       authorization_version=social_accounts.authorization_version+1,grant_id=excluded.grant_id,name=excluded.name,
       state=CASE WHEN social_accounts.state='paused' THEN 'paused' ELSE 'active' END,
       next_sync_at=now(),sync_error=NULL,profile_checked_at=now(),sync_lease_id=NULL,sync_lease_until=NULL,
       profile_handle=excluded.profile_handle,profile_image=excluded.profile_image,profile_image_at=excluded.profile_image_at
     WHERE social_accounts.brand_id=excluded.brand_id RETURNING id,state,remote_id`,
    [actor.workspaceId, brandId, provider, JSON.stringify(profiles)],
  );
  ensure(rows.length === chosen.length, "account_already_connected", 409);
  const saved = new Map(rows.map((row) => [row.remote_id, row]));
  return chosen.map(({ id }) => {
    const account = saved.get(id)!;
    return account.state === "paused"
      ? { accountId: account.id, paused: true }
      : { accountId: account.id };
  });
}
