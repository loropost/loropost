import { z } from "zod";
import * as oauth from "oauth4webapi";
import { pool, transaction, first, type Db } from "../../db/index";
import type { Locale } from "../../contracts/cloud";
import { cloud, cloudDatabase, deploymentMatches, requiredMigration } from "../deployment";
import { operatorPolicy, recordAcceptance } from "../policies";
import {
  ensure,
  origin,
  seal,
  unseal,
  digest,
  nonce,
  limit,
  limitVisitor,
  required,
} from "../security";
import { registrationOpen } from "./public";
import { validAddress, canonicalAddress } from "./email";
import { mailEnabled, enqueue } from "./mail";
import { operator, pilot, reviewUntil, makeWorkspace, openWorkspace } from "./workspaces";

export type Provider = "email" | "google" | "apple";
type Context = {
  locale: Locale;
  acceptedPolicy: string;
  destination?: "withdraw" | "team" | "billing" | "privacy";
};
type Challenge = Context & { email?: string; verifier?: string; nonce?: string };
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const policy = z.string().regex(/^[0-9a-f]{64}$/);
const basic = {
  destination: z.enum(["withdraw", "team", "billing", "privacy"]).optional(),
  locale: z.enum(["en", "es"]),
  acceptedPolicy: policy,
};
const command = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("email"), email: z.string(), ...basic }),
  z.strictObject({ method: z.literal("google"), ...basic }),
  z.strictObject({ method: z.literal("apple"), ...basic }),
  z.strictObject({ method: z.literal("verify"), token }),
]);
export { registrationOpen };
export function signInOptions() {
  const enabled = cloud() && !!operatorPolicy().fingerprint;
  return {
    open: registrationOpen(),
    email: enabled && mailEnabled(),
    google:
      enabled &&
      process.env.CLOUD_GOOGLE === "true" &&
      !!process.env.GOOGLE_LOGIN_CLIENT_ID &&
      !!process.env.GOOGLE_LOGIN_CLIENT_SECRET,
    apple:
      enabled &&
      process.env.CLOUD_APPLE === "true" &&
      !!process.env.APPLE_SERVICES_ID &&
      !!process.env.APPLE_CLIENT_SECRET,
  };
}
const allowed = (email: string) =>
  registrationOpen() || operator(email) || pilot(email) || !!reviewUntil(email);
function checkPolicy(value: string) {
  ensure(value && value === operatorPolicy().fingerprint, "policy_consent_required", 422);
}
async function remember(db: Db, key: string, browser: string, purpose: Provider, payload: Challenge) {
  const fingerprint = digest(key);
  await db.query(
    "INSERT INTO cloud_challenges(fingerprint,browser_hash,purpose,payload,expires_at) VALUES($1,$2,$3,$4,now()+interval '10 minutes')",
    [fingerprint, digest(browser), purpose, seal(payload, "challenge:" + fingerprint)],
  );
}
async function consume(key: string, browser: string | undefined, purpose: Provider) {
  ensure(
    cloud() && token.safeParse(browser).success && token.safeParse(key).success,
    "invalid_link",
    401,
  );
  const fingerprint = digest(key);
  const row = await first(
    pool(),
    "DELETE FROM cloud_challenges WHERE fingerprint=$1 AND browser_hash=$2 AND purpose=$3 AND expires_at>clock_timestamp() RETURNING payload",
    [fingerprint, digest(browser!), purpose],
  );
  ensure(row, "invalid_link", 401);
  const data = unseal<Challenge>(row.payload, "challenge:" + fingerprint);
  checkPolicy(data.acceptedPolicy);
  return data;
}
async function authorize(email: string, method: Provider, subject: string, context: Context) {
  ensure(cloud(), "not_found", 404);
  checkPolicy(context.acceptedPolicy);
  email = validAddress(email);
  return transaction(async (db) => {
    // A self-hosted database must never silently become a public installation.
    ensure(await deploymentMatches(db), "invalid_configuration", 503);
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 39))", [email]);
    let user = await first<{ id: string }>(
      db,
      "SELECT id FROM users WHERE email=$1 FOR NO KEY UPDATE",
      [email],
    );
    if (!user) {
      ensure(allowed(email), "registration_closed", 403);
      user = await first(
        db,
        "INSERT INTO users(email,password_hash) VALUES($1,'passwordless') RETURNING id",
        [email],
      );
      ensure(user);
      await makeWorkspace(
        db,
        user.id,
        operator(email) ? "Studio" : context.locale === "es" ? "Mi espacio" : "My workspace",
        context.locale,
        { email },
      );
    } else {
      ensure(
        await first(db, "SELECT 1 FROM cloud_identities WHERE user_id=$1", [user.id]),
        "invalid_credentials",
        401,
      );
    }
    // An immutable provider subject has one owner. A changed address or recycled
    // Google Workspace mailbox never transfers an existing identity.
    const identity = await first(
      db,
      `INSERT INTO cloud_identities(user_id,provider,subject) VALUES($1,$2,$3)
    ON CONFLICT(provider,subject) DO UPDATE SET verified_at=now() WHERE cloud_identities.user_id=excluded.user_id RETURNING user_id`,
      [user.id, method, subject],
    );
    ensure(identity, "invalid_credentials", 401);
    await recordAcceptance(db, user.id, context.acceptedPolicy);
    const target = await first(
      db,
      `SELECT m.workspace_id FROM memberships m JOIN cloud_workspaces c USING(workspace_id)
   JOIN workspaces w ON w.id=m.workspace_id
   WHERE user_id=$1 AND removed_at IS NULL AND closing_at IS NULL
   ORDER BY workspace_available(w.id,true) DESC,(SELECT max(created_at) FROM access_grants WHERE user_id=$1 AND workspace_id=w.id AND kind='session') DESC NULLS LAST,w.created_at LIMIT 1`,
      [user.id],
    );
    // Former collaborators can have only historical (revoked) memberships
    // left after closing their own workspace. Never reuse their old team.
    let workspaceId = target?.workspace_id;
    if (!workspaceId) {
      ensure(
        allowed(email) &&
          !(await first(db, "SELECT 1 FROM memberships WHERE user_id=$1 AND removed_at IS NULL", [
            user.id,
          ])),
        "workspace_unavailable",
        403,
      );
      workspaceId = await makeWorkspace(
        db,
        user.id,
        context.locale === "es" ? "Mi espacio" : "My workspace",
        context.locale,
      );
    }
    const session = await openWorkspace(db, user.id, workspaceId);
    await db.query(
      "INSERT INTO audit_events(workspace_id,grant_id,action,subject_id,outcome) VALUES ($1,$2,$3,$4,'success')",
      [workspaceId, session.id, "sign_in_" + method, user.id],
    );
    return {
      ...session,
      url: context.destination ? origin() + "/?cloud=" + context.destination : undefined,
    };
  });
}
function providerConfig(provider: "google" | "apple") {
  const google = provider === "google";
  const server: oauth.AuthorizationServer = google
    ? {
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
      }
    : {
        issuer: "https://appleid.apple.com",
        authorization_endpoint: "https://appleid.apple.com/auth/authorize",
        token_endpoint: "https://appleid.apple.com/auth/token",
        jwks_uri: "https://appleid.apple.com/auth/keys",
      };
  return {
    server,
    client: {
      client_id: required(google ? "GOOGLE_LOGIN_CLIENT_ID" : "APPLE_SERVICES_ID"),
      id_token_signed_response_alg: "RS256",
    },
    secret: required(google ? "GOOGLE_LOGIN_CLIENT_SECRET" : "APPLE_CLIENT_SECRET"),
    redirect: origin() + "/api/cloud/auth/" + provider,
  };
}
export async function beginLogin(raw: unknown, browserCookie?: string, address?: string) {
  ensure(cloud(), "not_found", 404);
  const input = command.parse(raw);
  await limitVisitor("cloud-auth", address, 25, 60);
  if (input.method === "verify") {
    ensure(mailEnabled(), "email_unavailable", 503);
    const payload = await consume(input.token, browserCookie, "email");
    ensure(payload.email, "invalid_link", 401);
    return { session: await authorize(payload.email, "email", digest(payload.email), payload) };
  }
  checkPolicy(input.acceptedPolicy);
  const provider = input.method;
  ensure(signInOptions()[provider], "login_unavailable", 503);
  const browser = nonce(),
    key = nonce();
  const payload: Challenge = {
    locale: input.locale,
    acceptedPolicy: input.acceptedPolicy,
    destination: input.destination,
  };
  if (provider === "email") {
    const email = validAddress(input.email);
    const canonical = canonicalAddress(email);
    await limit("magic:" + canonical, 4, 900);
    await limitVisitor("magic", address, 10, 600);
    // Return the same result for unknown and unlisted addresses. No navigation
    // or link preview consumes a token. The fragment never reaches HTTP logs.
    const known = await first(
      pool(),
      `SELECT EXISTS(SELECT FROM users u JOIN cloud_identities i ON i.user_id=u.id WHERE u.email=$1) AS registered
       WHERE EXISTS(SELECT FROM migrations WHERE name=$2) AND ${cloudDatabase}`,
      [email, requiredMigration],
    );
    ensure(known, "invalid_configuration", 503);
    if (known.registered || allowed(email))
      await transaction(async (db) => {
        const es = payload.locale === "es";
        const url = origin() + "/#verify=" + key;
        await remember(db, key, browser, provider, { ...payload, email });
        await enqueue(
          db,
          "signin",
          {
            to: email,
            subject: es ? "Tu acceso a LoroPost" : "Your LoroPost sign-in link",
            text: es
              ? `Abre este enlace en el navegador donde lo pediste. Caduca en 10 minutos y solo sirve una vez.\n\n${url}\n\nSi no lo solicitaste, ignora el mensaje.`
              : `Open this link in the browser you used to request it. It expires in 10 minutes and works once.\n\n${url}\n\nIf you didn't request this, ignore this message.`,
          },
          { priority: 2, expires: new Date(Date.now() + 600000) },
        );
      });
    return { browser, method: provider };
  }
  ensure(await deploymentMatches(pool()), "invalid_configuration", 503);
  const { server, client, redirect } = providerConfig(provider);
  const verifier = oauth.generateRandomCodeVerifier(),
    oidcNonce = oauth.generateRandomNonce();
  const url = new URL(server.authorization_endpoint!);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: redirect,
    scope: provider === "google" ? "openid email" : "email",
    state: key,
    nonce: oidcNonce,
    ...(provider === "google"
      ? {
          code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
          prompt: "select_account",
        }
      : { response_mode: "form_post" }),
  }).toString();
  await remember(pool(), key, browser, provider, { ...payload, verifier, nonce: oidcNonce });
  return { browser, method: provider, url: url.href };
}
export async function finishOidc(
  provider: "google" | "apple",
  params: URLSearchParams,
  browser: string | undefined,
) {
  ensure(cloud() && signInOptions()[provider], "login_unavailable", 503);
  const key = token.parse(params.get("state"));
  ensure(new Set(params.keys()).size === params.size, "invalid_link", 401);
  const data = await consume(key, browser, provider);
  ensure(data.nonce && data.verifier, "invalid_link", 401);
  const { server, client, secret, redirect } = providerConfig(provider);
  const validated = oauth.validateAuthResponse(server, client, params, key);
  const response = await oauth.authorizationCodeGrantRequest(
    server,
    client,
    oauth.ClientSecretPost(secret),
    validated,
    redirect,
    provider === "google" ? data.verifier : oauth.nopkce,
    { signal: AbortSignal.timeout(10000) },
  );
  const result = await oauth.processAuthorizationCodeResponse(server, client, response, {
    expectedNonce: data.nonce,
    requireIdToken: true,
  });
  await oauth.validateApplicationLevelSignature(server, response, {
    signal: AbortSignal.timeout(10000),
  });
  const claims = oauth.getValidatedIdTokenClaims(result);
  ensure(
    claims?.sub &&
      (claims.email_verified === true || (provider === "apple" && claims.email_verified === "true")),
    "unverified_email",
    401,
  );
  const email = validAddress(claims.email);
  if (provider === "google")
    ensure(
      email.endsWith("@gmail.com") || (typeof claims.hd === "string" && claims.hd.length > 0),
      "use_magic_link",
      403,
    );
  return authorize(email, provider, claims.sub, data);
}
