import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
  timingSafeEqual,
  scrypt,
} from "node:crypto";
import { cloud, selfHosted, setupAvailable } from "./deployment";
import { isIP } from "node:net";
import { z } from "zod";
import { operatorPolicy, recordAcceptance } from "./policies";
import { pool, first, transaction, type Db } from "../db/index";
export class AppError extends Error {
  constructor(
    public code: string,
    public status = 400,
    public fields?: unknown,
    public retryAfterSeconds?: number,
  ) {
    super(code);
  }
}
export function ensure(
  value: unknown,
  code = "not_found",
  status = 404,
  fields?: unknown,
): asserts value {
  if (!value) throw new AppError(code, status, fields);
}
export const digest = (text: string) => createHash("sha256").update(text).digest("hex");
export const nonce = () => randomBytes(32).toString("base64url");
export const same = (left: string, right: string) =>
  timingSafeEqual(Buffer.from(digest(left), "hex"), Buffer.from(digest(right), "hex"));
export function required(name: string) {
  const value = process.env[name];
  ensure(value, "missing_configuration", 503);
  return value;
}
export function origin() {
  const url = new URL(required("APP_URL"));
  ensure(
    url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)),
    "insecure_origin",
    503,
  );
  ensure(url.origin === required("APP_URL"), "invalid_origin", 503);
  return url.origin;
}
export function liveNetworks() {
  return (process.env.LIVE_PROVIDERS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}
// Networks whose optional extra permissions the operator has enabled in their provider app.
// They allow first comments, the Comments page and, on Facebook, reel covers.
export function engagementNetworks() {
  return (process.env.ENGAGEMENT_PROVIDERS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}
// Reconnecting only helps when the server asks for the permission. Otherwise the operator acts first.
export function missingPermission(network: string, use: "comment" | "cover") {
  const requested =
    network === "linkedin" ||
    engagementNetworks().includes(network) ||
    (network === "youtube" && process.env.YOUTUBE_NATIVE_SCHEDULE === "true");
  return use + (requested ? "_permission" : "_disabled");
}
export const demoEnabled = () => process.env.DEMO_ENABLED === "true";
export function keys() {
  const versions = new Map<string, Buffer>();
  for (const entry of required("TOKEN_KEYS").split(",")) {
    const [version, raw, ...extra] = entry.split(":");
    ensure(
      /^\d{1,5}$/.test(version) &&
        raw &&
        !extra.length &&
        !versions.has(version) &&
        /^[A-Za-z0-9_-]{43}=?$/.test(raw) &&
        Buffer.from(raw, "base64url").toString("base64url") === raw.replace(/=$/, ""),
      "invalid_keyring",
      503,
    );
    versions.set(version, Buffer.from(raw, "base64url"));
  }
  return versions;
}
// Bind every encrypted record to its purpose and database identifier.
export function seal(data: unknown, context: string) {
  const [[version, key]] = keys(),
    iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
  return [
    version,
    iv.toString("base64url"),
    body.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
  ].join(".");
}
export function unseal<T>(value: string, context: string): T {
  const [version, iv, body, tag, ...extra] = value.split("."),
    key = keys().get(version);
  // One transport encoding per sealed value, including its rate-limit key.
  ensure(!extra.length && iv?.length === 16 && body && tag?.length === 22, "invalid_envelope", 400);
  ensure(key, "missing_key", 503);
  const decode = (part: string) => {
    const bytes = Buffer.from(part, "base64url");
    ensure(bytes.toString("base64url") === part, "invalid_envelope", 400);
    return bytes;
  };
  const cipher = createDecipheriv("aes-256-gcm", key, decode(iv), {
    // Without this, Node also accepts a shortened tag.
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(context));
  cipher.setAuthTag(decode(tag));
  return JSON.parse(Buffer.concat([cipher.update(decode(body)), cipher.final()]).toString("utf8"));
}
async function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, output) =>
      error ? reject(error) : resolve(output),
    ),
  );
}
export async function hashPassword(password: string) {
  const salt = nonce();
  return salt + "." + (await derive(password, salt)).toString("base64url");
}
export async function verifyPassword(password: string, encoded?: string) {
  const [salt, value] = (encoded || nonce() + ".").split(".");
  const result = await derive(password, salt);
  return same(result.toString("base64url"), value) && Boolean(encoded);
}
export const scopes = ["read", "analytics", "draft", "schedule", "publish"] as const;
export type Scope = (typeof scopes)[number] | "admin";
export type Actor = {
  // A refresh rotates the credential while keeping the grant (and its approvals).
  fingerprint: string;
  grantId: string;
  userId: string;
  workspaceId: string;
  brandId: string | null;
  accountIds: string[] | null;
  scopes: Scope[];
  kind: "session" | "token" | "oauth";
  email: string;
  role: string;
};
export function requireScope(actor: Actor, scope: Scope) {
  ensure(
    actor.scopes.includes(scope) &&
      (scope !== "admin" ||
        (actor.kind === "session" &&
          ["owner", "admin"].includes(actor.role) &&
          !actor.brandId &&
          !actor.accountIds)),
    "forbidden",
    403,
  );
}
export function checkAccounts(actor: Actor, ids: string[]) {
  ensure(
    !actor.accountIds || ids.every((id) => actor.accountIds!.includes(id)),
    "account_forbidden",
    403,
  );
}
// Recheck at the point of use, including idempotency replays. A revocation racing
// this operation either finishes first or waits until its transaction commits.
export async function lockGrant(
  db: Db,
  actor: Actor,
  brandId?: string,
  purpose: "product" | "account" = "product",
) {
  ensure(!brandId || !actor.brandId || actor.brandId === brandId, "forbidden", 403);
  const row = await first<{ id: string | null; name: string; timezone: string; simulated: boolean }>(
    db,
    `SELECT b.id,b.name,b.timezone,b.simulated
     FROM memberships m JOIN access_grants g USING(user_id,workspace_id)
     LEFT JOIN brands b ON b.workspace_id=g.workspace_id AND b.id=$9
     WHERE g.id=$1 AND g.user_id=$2 AND g.workspace_id=$3 AND g.kind=$4
       AND m.role=$5 AND m.removed_at IS NULL AND (m.brand_id IS NULL OR g.brand_id=m.brand_id)
       AND g.withdrawn_at IS NULL AND g.scopes=$6::text[]
       AND g.brand_id IS NOT DISTINCT FROM $7::uuid
       AND g.account_ids IS NOT DISTINCT FROM $8::uuid[]
       AND g.fingerprint=$10 AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp()
     ${purpose === "account" && cloud() ? "AND EXISTS(SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=g.workspace_id AND c.closing_at IS NULL)" : ""}
     FOR SHARE OF m,g`,
    [
      actor.grantId,
      actor.userId,
      actor.workspaceId,
      actor.kind,
      actor.role,
      actor.scopes,
      actor.brandId,
      actor.accountIds,
      brandId,
      actor.fingerprint,
    ],
  );
  ensure(row, "unauthorized", 401);
  if (purpose === "product" && !selfHosted()) await requireSubscription(db, actor.workspaceId);
  if (!brandId) return;
  ensure(row.id);
  return { ...row, id: row.id };
}
export async function requireSubscription(db: Db, workspaceId: string) {
  ensure(
    cloud() && (await first(db, "SELECT 1 WHERE workspace_available($1,true)", [workspaceId])),
    "subscription_required",
    402,
  );
}
export async function brandFor(db: Db, actor: Actor, brandId: string) {
  ensure(!actor.brandId || actor.brandId === brandId, "forbidden", 403);
  const brand = await first<{ id: string; name: string; timezone: string; simulated: boolean }>(
    db,
    "SELECT id,name,timezone,simulated FROM brands WHERE workspace_id=$1 AND id=$2",
    [actor.workspaceId, brandId],
  );
  ensure(brand);
  return brand;
}
export async function audit(
  db: Db,
  actor: Actor,
  action: string,
  subjectId?: string | string[],
  outcome = "success",
) {
  if (Array.isArray(subjectId)) {
    await db.query(
      `INSERT INTO audit_events(workspace_id,grant_id,action,subject_id,outcome)
       SELECT $1,$2,$3,id,$5 FROM unnest($4::uuid[]) AS subjects(id)`,
      [actor.workspaceId, actor.grantId, action, subjectId, outcome],
    );
    return;
  }
  await db.query(
    "INSERT INTO audit_events(workspace_id,grant_id,action,subject_id,outcome) VALUES ($1,$2,$3,$4,$5)",
    [actor.workspaceId, actor.grantId, action, subjectId || null, outcome],
  );
}
export async function limit(key: string, max: number, seconds = 60, db: Db = pool()) {
  const result = await first(
    db,
    `INSERT INTO rate_limits(bucket,hits,reset_at) VALUES($1,1,now()+$2*interval '1 second')
 ON CONFLICT(bucket) DO UPDATE SET hits=CASE WHEN rate_limits.reset_at<=now() THEN 1 ELSE rate_limits.hits+1 END,reset_at=CASE WHEN rate_limits.reset_at<=now() THEN excluded.reset_at ELSE rate_limits.reset_at END
 RETURNING hits, greatest(1,ceil(extract(epoch from reset_at-clock_timestamp())))::int AS seconds`,
    [digest(key), seconds],
  );
  if (!result || result.hits > max)
    throw new AppError("rate_limited", 429, undefined, result?.seconds ?? seconds);
}
// Trust only the header written by the operator's own proxy. Visitors can forge any other.
export function clientAddress(headers: Headers) {
  const name = process.env.CLIENT_IP_HEADER;
  const value = (name && headers.get(name)?.trim()) || "";
  if (isIP(value) === 4) return value;
  if (isIP(value) !== 6 || value.includes("%")) return;
  const [head, tail] = new URL(`http://[${value}]`).hostname.slice(1, -1).split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = [...start, ...Array(8 - start.length - end.length).fill("0"), ...end];
  // One connection usually owns a whole /64. An IPv4 address written as IPv6 keeps its last groups.
  return groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff"
    ? groups.slice(6).join(":")
    : groups.slice(0, 4).join(":");
}
// Count each visitor apart, so one address cannot use up the attempts of everyone else.
// The shared count still protects the server, and is the only one when the address is unknown.
export async function limitVisitor(
  key: string,
  address: string | undefined,
  each: number,
  seconds = 60,
) {
  if (address) await limit(key + "@" + address, each, seconds);
  await limit(key, address ? each * 10 : each, seconds);
}
// Lock the workspace before the authorizing grant. Suspension and closure
// either finish first or see and revoke the freshly issued credential.
export async function lockIssuance(db: Db, workspaceId: string) {
  if (selfHosted()) return;
  ensure(
    cloud() &&
      (await first(
        db,
        "SELECT 1 FROM cloud_workspaces WHERE workspace_id=$1 AND closing_at IS NULL AND suspended_at IS NULL FOR SHARE",
        [workspaceId],
      )),
    "subscription_required",
    402,
  );
}
export async function grant(
  db: Db,
  who: { workspaceId: string; userId: string },
  access: {
    kind: Actor["kind"];
    label: string;
    audience: string;
    scopes: readonly Scope[];
    seconds: number;
    brandId?: string;
    accountIds?: string[];
  },
) {
  const token = "lp_" + nonce();
  const result = await first(
    db,
    `INSERT INTO access_grants(workspace_id,user_id,label,kind,fingerprint,scopes,brand_id,account_ids,audience,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now()+$10*interval '1 second') RETURNING id,expires_at AS "expiresAt"`,
    [
      who.workspaceId,
      who.userId,
      access.label,
      access.kind,
      digest(token),
      access.scopes,
      access.brandId,
      access.accountIds,
      access.audience,
      access.seconds,
    ],
  );
  return { id: result!.id as string, token, expiresAt: result!.expiresAt as Date };
}
export async function authenticate(
  token: string | undefined,
  audience: "web" | "mcp" | "api",
): Promise<Actor> {
  ensure(
    (selfHosted() || cloud()) && token && /^lp_[a-zA-Z0-9_-]{43}$/.test(token),
    "unauthorized",
    401,
  );
  const actor = await first<Actor>(
    pool(),
    `SELECT a.fingerprint,a.id AS "grantId",a.workspace_id AS "workspaceId",a.user_id AS "userId",a.brand_id AS "brandId",a.account_ids AS "accountIds",a.kind,a.scopes,u.email,m.role FROM access_grants a JOIN memberships m USING(user_id,workspace_id) JOIN users u ON u.id=a.user_id WHERE a.fingerprint=$1 AND audience=$2 AND revoked_at IS NULL AND expires_at>now()
   AND a.withdrawn_at IS NULL AND m.removed_at IS NULL AND (m.brand_id IS NULL OR m.brand_id=a.brand_id)
   AND ${cloud() ? "EXISTS(SELECT 1 FROM cloud_workspaces WHERE workspace_id=a.workspace_id AND closing_at IS NULL)" : "NOT EXISTS(SELECT 1 FROM cloud_workspaces WHERE workspace_id=a.workspace_id)"}`,
    [digest(token), audience],
  );
  ensure(actor && (actor.kind === "session") === (audience === "web"), "unauthorized", 401);
  return actor;
}
export const ownerPassword = z.string().min(12).max(256);
const credentials = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: ownerPassword,
  acceptedPolicy: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  code: z.string().max(256).optional(),
  factor: z.string().trim().max(64).optional(),
});
// A browser that has completed a sign-in keeps its own attempts, so strangers who use up the
// shared ones cannot lock the owner out. This value alone never opens a session.
export const browserSeconds = 31536000;
const browserContext = (userId: string) => "browser:" + userId;
const rememberBrowser = (userId: string) =>
  seal({ id: nonce(), until: Date.now() + browserSeconds * 1000 }, browserContext(userId));
function knownBrowser(userId?: string, value?: string) {
  if (!userId || !value || value.length > 512) return;
  try {
    const { id, until } = unseal<{ id: string; until: number }>(value, browserContext(userId));
    return until > Date.now() ? id : undefined;
  } catch {
    return;
  }
}
export async function signIn(input: unknown, setup: boolean, address?: string, browser?: string) {
  ensure(selfHosted(), "not_found", 404);
  const { email, password, code, factor, acceptedPolicy } = credentials.parse(input);
  const policy = operatorPolicy();
  ensure(acceptedPolicy === policy.fingerprint, "policy_consent_required", 422);
  const row = setup
    ? undefined
    : await first(
        pool(),
        "SELECT u.id,u.password_hash,m.workspace_id FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.email=$1 AND m.role='owner' AND m.removed_at IS NULL AND NOT EXISTS(SELECT 1 FROM cloud_workspaces)",
        [email],
      );
  const known = knownBrowser(row?.id, browser);
  if (known) await limit("login-browser:" + known, 8, 300);
  else {
    await limitVisitor("login", address, 30);
    await limitVisitor("login:" + email, address, 8, 300);
  }
  if (setup) {
    ensure(code && same(digest(code), required("BOOTSTRAP_HASH")), "invalid_credentials", 401);
    keys();
    const passwordHash = await hashPassword(password);
    return transaction(async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(534820042)");
      ensure(await setupAvailable(db), "already_configured", 409);
      const user = await first(
        db,
        "INSERT INTO users(email,password_hash) VALUES ($1,$2) RETURNING id",
        [email, passwordHash],
      );
      await db.query("INSERT INTO installation(owner_id) VALUES ($1)", [user!.id]);
      const workspace = await first(db, "INSERT INTO workspaces(name) VALUES ('Studio') RETURNING id");
      await db.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES ($1,$2,'owner')", [
        workspace!.id,
        user!.id,
      ]);
      await recordAcceptance(db, user!.id, acceptedPolicy);
      const created = await session(db, workspace!.id, user!.id);
      return { ...created, browser: rememberBrowser(user!.id) };
    });
  }
  try {
    ensure((await verifyPassword(password, row?.password_hash)) && row, "invalid_credentials", 401);
    return await transaction(async (db) => {
      const current = await first(db, "SELECT password_hash FROM users WHERE id=$1 FOR UPDATE", [
        row.id,
      ]);
      ensure(current?.password_hash === row.password_hash, "invalid_credentials", 401);
      const { consumeFactor } = await import("./factors");
      const method = await consumeFactor(db, row.id, factor);
      await recordAcceptance(db, row.id, acceptedPolicy);
      const created = await session(db, row.workspace_id, row.id);
      await db.query(
        "INSERT INTO audit_events(workspace_id,grant_id,action,subject_id,outcome) VALUES ($1,$2,$3,$4,'success')",
        [row.workspace_id, created.id, "sign_in_" + (method ?? "password"), row.id],
      );
      return { ...created, browser: rememberBrowser(row.id) };
    });
  } catch (error) {
    // The failed attempt has no session. Use the same query for unknown addresses,
    // persist no submitted data and never count the normal second-factor prompt.
    if (error instanceof AppError && ["invalid_credentials", "invalid_factor"].includes(error.code))
      await pool()
        .query(
          `INSERT INTO audit_events(workspace_id,action,subject_id,outcome)
         SELECT workspace_id,'sign_in_failed',user_id,'denied' FROM memberships
         WHERE workspace_id=$1 AND user_id=$2 AND role='owner'`,
          [row?.workspace_id, row?.id],
        )
        .catch(() => {});
    throw error;
  }
}
export async function changePassword(actor: Actor, input: unknown) {
  requireScope(actor, "admin");
  ensure(selfHosted(), "not_found", 404);
  const { currentPassword, newPassword, factor } = z
    .strictObject({
      currentPassword: ownerPassword,
      newPassword: ownerPassword,
      factor: z.string().trim().max(64).optional(),
    })
    .parse(input);
  await limit("password:" + actor.userId, 6, 300);
  ensure(!same(currentPassword, newPassword), "password_unchanged", 422);
  return transaction(async (db) => {
    const user = await first(db, "SELECT password_hash FROM users WHERE id=$1 FOR NO KEY UPDATE", [
      actor.userId,
    ]);
    await lockGrant(db, actor);
    ensure(await verifyPassword(currentPassword, user?.password_hash), "invalid_credentials", 401);
    const { consumeFactor } = await import("./factors");
    await consumeFactor(db, actor.userId, factor);
    await db.query("UPDATE users SET password_hash=$1 WHERE id=$2", [
      await hashPassword(newPassword),
      actor.userId,
    ]);
    await audit(db, actor, "change_password", actor.userId);
    return replaceSessions(db, actor);
  });
}
export async function revokeWebSessions(db: Db, userId: string) {
  await db.query(
    "UPDATE access_grants SET revoked_at=now() WHERE kind='session' AND user_id=$1 AND revoked_at IS NULL",
    [userId],
  );
  await db.query("DELETE FROM auth_flows WHERE user_id=$1", [userId]);
}
export async function replaceSessions(db: Db, actor: Actor) {
  await revokeWebSessions(db, actor.userId);
  return session(db, actor.workspaceId, actor.userId);
}
function session(db: Db, workspaceId: string, userId: string) {
  return grant(
    db,
    { workspaceId, userId },
    { kind: "session", label: "Web", scopes: [...scopes, "admin"], audience: "web", seconds: 43200 },
  );
}
export function publicError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof z.ZodError)
    return new AppError(
      "invalid_input",
      400,
      error.issues.slice(0, 12).map((issue) => issue.path.join(".")),
    );
  if (error instanceof SyntaxError) return new AppError("invalid_input", 400);
  const code = (error as { code?: string })?.code;
  if (code === "23505") return new AppError("conflict", 409);
  if (code === "23503") return new AppError("in_use", 409);
  if (code === "40001" || code === "40P01") return new AppError("concurrent_update", 409);
  console.error(
    "Internal error",
    error instanceof Error ? error.name : "unknown",
    /^[A-Z0-9_]{3,24}$/.test(code ?? "") ? code : "",
  );
  return new AppError("internal_error", 500);
}
