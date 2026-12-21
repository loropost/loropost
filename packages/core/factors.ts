import { randomBytes } from "node:crypto";
import { TOTP, Secret } from "otpauth";
import { renderSVG } from "uqr";
import { z } from "zod";
import { first, transaction, type Db } from "../db/index";
import {
  type Actor,
  requireScope,
  ensure,
  seal,
  unseal,
  digest,
  nonce,
  verifyPassword,
  audit,
  limit,
  replaceSessions,
} from "./security";

const label = "LoroPost";
const password = z.string().min(12).max(256);
const code = z.string().trim().min(6).max(64);
const actions = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("start"), password }),
  z.strictObject({ action: z.literal("confirm"), pending: z.string().length(43), code }),
  z.strictObject({ action: z.literal("replace"), password, code }),
  z.strictObject({ action: z.literal("disable"), password, code }),
]);
type Seed = { base32: string };
type Pending = Seed & { grantId: string };
const generator = (seed: Seed, email = "owner") =>
  new TOTP({
    issuer: label,
    label: email,
    secret: Secret.fromBase32(seed.base32),
    digits: 6,
    period: 30,
    algorithm: "SHA1",
  });
function counterFor(seed: Seed, code: string, previous?: number) {
  const totp = generator(seed);
  const timestamp = Date.now();
  const delta = totp.validate({ token: code, window: 1, timestamp, afterCounter: previous });
  // Accept only this step or its immediate predecessor. Never admit a future or reused counter.
  ensure(delta === 0 || delta === -1, "invalid_factor", 401);
  const counter = totp.counter({ timestamp }) + delta;
  ensure(previous === undefined || counter > previous, "invalid_factor", 401);
  return counter;
}
const recoveryHash = (userId: string, value: string) =>
  digest("recovery:" + userId + ":" + value.replaceAll("-", "").toLowerCase());
function newRecovery(userId: string) {
  const codes = Array.from({ length: 10 }, () =>
    randomBytes(16).toString("hex").match(/.{8}/g)!.join("-"),
  );
  return { codes, hashes: codes.map((value) => recoveryHash(userId, value)) };
}
// All callers already hold a lock on the user row. Atomic consumption also protects concurrent logins.
export async function consumeFactor(db: Db, userId: string, value?: string) {
  const factor = await first(
    db,
    "SELECT secret,last_counter FROM authenticators WHERE user_id=$1 FOR UPDATE",
    [userId],
  );
  if (!factor) return;
  ensure(value, "factor_required", 401);
  if (/^\d{6}$/.test(value)) {
    const seed = unseal<Seed>(factor.secret, "authenticator:" + userId);
    const step = counterFor(seed, value, Number(factor.last_counter));
    const result = await db.query(
      "UPDATE authenticators SET last_counter=$2 WHERE user_id=$1 AND last_counter<$2",
      [userId, step],
    );
    ensure(result.rowCount, "invalid_factor", 401);
    return "authenticator";
  }
  const result = await db.query(
    "UPDATE authenticators SET recovery_hashes=array_remove(recovery_hashes,$2) WHERE user_id=$1 AND $2=ANY(recovery_hashes)",
    [userId, recoveryHash(userId, value)],
  );
  ensure(result.rowCount, "invalid_factor", 401);
  return "recovery";
}
export async function manageFactor(actor: Actor, input: unknown) {
  requireScope(actor, "admin");
  const action = actions.parse(input);
  if (action.action !== "status") await limit("factor:" + actor.userId, 8, 300);
  return transaction(async (db) => {
    const factor = () =>
      first(
        db,
        'SELECT cardinality(recovery_hashes)::int AS remaining, created_at AS "createdAt" FROM authenticators WHERE user_id=$1',
        [actor.userId],
      );
    if (action.action === "status") {
      const settings = await factor();
      return {
        data: {
          enabled: !!settings,
          remaining: settings?.remaining ?? 0,
          createdAt: settings?.createdAt ?? null,
        },
      };
    }
    const user = await first(db, "SELECT email,password_hash FROM users WHERE id=$1 FOR UPDATE", [
      actor.userId,
    ]);
    ensure(
      user &&
        (await first(
          db,
          "SELECT 1 FROM access_grants WHERE id=$1 AND user_id=$2 AND kind='session' AND revoked_at IS NULL AND expires_at>now()",
          [actor.grantId, actor.userId],
        )),
      "unauthorized",
      401,
    );
    const existing = await factor();
    if (action.action !== "confirm")
      ensure(await verifyPassword(action.password, user.password_hash), "invalid_credentials", 401);
    if (action.action === "start") {
      ensure(!existing, "already_enrolled", 409);
      const seed = { base32: new Secret({ size: 20 }).base32, grantId: actor.grantId };
      const pending = nonce();
      const id = digest(pending);
      await db.query("DELETE FROM auth_flows WHERE user_id=$1 AND purpose='authenticator'", [
        actor.userId,
      ]);
      await db.query(
        "INSERT INTO auth_flows(digest,workspace_id,user_id,purpose,data,expires_at) VALUES($1,$2,$3,'authenticator',$4,now()+interval '5 minutes')",
        [id, actor.workspaceId, actor.userId, { sealed: seal(seed, "flow:" + id) }],
      );
      const svg = renderSVG(generator(seed, user.email).toString());
      return {
        data: {
          pending,
          secret: seed.base32,
          qr: "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"),
        },
      };
    }
    const recovery = action.action === "disable" ? null : newRecovery(actor.userId);
    if (action.action === "confirm") {
      ensure(!existing, "already_enrolled", 409);
      const id = digest(action.pending);
      const flow = await first(
        db,
        "SELECT data FROM auth_flows WHERE digest=$1 AND workspace_id=$2 AND user_id=$3 AND purpose='authenticator' AND expires_at>now() FOR UPDATE",
        [id, actor.workspaceId, actor.userId],
      );
      ensure(flow, "enrollment_expired", 410);
      const seed = unseal<Pending>(flow.data.sealed, "flow:" + id);
      ensure(seed.grantId === actor.grantId, "enrollment_expired", 410);
      const step = counterFor(seed, action.code);
      await db.query(
        "INSERT INTO authenticators(user_id,secret,last_counter,recovery_hashes) VALUES($1,$2,$3,$4)",
        [
          actor.userId,
          seal({ base32: seed.base32 }, "authenticator:" + actor.userId),
          step,
          recovery!.hashes,
        ],
      );
    } else {
      ensure(existing, "factor_required", 409);
      await consumeFactor(db, actor.userId, action.code);
      if (action.action === "disable")
        await db.query("DELETE FROM authenticators WHERE user_id=$1", [actor.userId]);
      else
        await db.query("UPDATE authenticators SET recovery_hashes=$2 WHERE user_id=$1", [
          actor.userId,
          recovery!.hashes,
        ]);
    }
    await audit(db, actor, "authenticator_" + action.action, actor.userId);
    const session = await replaceSessions(db, actor);
    return { token: session.token, data: { enabled: !!recovery, codes: recovery?.codes } };
  });
}
