import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ensure,
  origin,
  scopes,
  nonce,
  digest,
  grant,
  same,
  audit,
  requireScope,
  lockGrant,
  type Actor,
} from "@loro/core/security";
import { transaction, first, pool } from "@loro/db/index";
export function authorization(params: URLSearchParams) {
  const clientId = params.get("client_id") || "",
    callback = params.get("redirect_uri") || "";
  const clients = z
    .record(z.string(), z.array(z.url()))
    .parse(JSON.parse(process.env.MCP_CLIENTS || "{}"));
  ensure(
    Object.hasOwn(clients, clientId) && clients[clientId].includes(callback),
    "unknown_client",
    400,
  );
  const url = new URL(callback);
  ensure(
    (url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname))) &&
      !url.hash &&
      !url.username &&
      !url.password,
    "invalid_redirect",
    400,
  );
  ensure(
    params.get("resource") === origin() + "/mcp" &&
      params.get("response_type") === "code" &&
      params.get("code_challenge_method") === "S256",
    "invalid_request",
    400,
  );
  const challenge = z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .parse(params.get("code_challenge"));
  const state = z.string().min(1).max(2048).parse(params.get("state"));
  const requested = z
    .array(z.enum(scopes))
    .min(1)
    .max(5)
    .parse((params.get("scope") || "read").split(" "));
  return { clientId, callback, challenge, state, requested };
}
export async function approve(actor: Actor, input: unknown) {
  requireScope(actor, "admin");
  const { query, brandId, allow } = z
    .strictObject({ query: z.string().max(6000), brandId: z.uuid(), allow: z.boolean() })
    .parse(input);
  const details = authorization(new URLSearchParams(query)),
    url = new URL(details.callback);
  url.searchParams.set("state", details.state);
  url.searchParams.set("iss", origin());
  if (!allow) url.searchParams.set("error", "access_denied");
  else {
    const code = nonce();
    await transaction(async (db) => {
      await lockGrant(db, actor, brandId);
      await db.query(
        "INSERT INTO auth_flows(digest,workspace_id,user_id,purpose,data,expires_at) VALUES ($1,$2,$3,'mcp',$4,now()+interval '90 seconds')",
        [
          digest(code),
          actor.workspaceId,
          actor.userId,
          { ...details, brandId, sessionId: actor.grantId },
        ],
      );
      await audit(db, actor, "authorize_mcp", brandId);
    });
    url.searchParams.set("code", code);
  }
  return { url: url.href };
}
export async function exchange(params: URLSearchParams) {
  ensure(
    params.get("grant_type") === "authorization_code" && params.get("resource") === origin() + "/mcp",
    "invalid_grant",
    400,
  );
  const code = params.get("code") || "",
    verifier = params.get("code_verifier") || "";
  ensure(/^[A-Za-z0-9._~-]{43,128}$/.test(verifier), "invalid_grant", 400);
  const row = await first(
    pool(),
    "DELETE FROM auth_flows WHERE digest=$1 AND purpose='mcp' AND expires_at>now() RETURNING data,workspace_id,user_id",
    [digest(code)],
  );
  ensure(row, "invalid_grant", 400);
  const { challenge, requested, brandId, clientId, callback } = row.data;
  ensure(
    clientId === params.get("client_id") &&
      callback === params.get("redirect_uri") &&
      same(challenge, createHash("sha256").update(verifier).digest("base64url")),
    "invalid_grant",
    400,
  );
  const result = await transaction(async (db) => {
    const active = await first(
      db,
      `SELECT 1 FROM access_grants g JOIN memberships m USING(user_id,workspace_id)
      WHERE g.id=$1 AND g.workspace_id=$2 AND g.user_id=$3 AND g.kind='session' AND g.audience='web'
      AND m.role='owner' AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() FOR SHARE OF g,m`,
      [row.data.sessionId, row.workspace_id, row.user_id],
    );
    ensure(active, "invalid_grant", 400);
    return grant(
      db,
      { workspaceId: row.workspace_id, userId: row.user_id },
      { kind: "oauth", label: clientId, audience: "mcp", brandId, scopes: requested, seconds: 3600 },
    );
  });
  return {
    access_token: result.token,
    token_type: "Bearer",
    expires_in: 3600,
    scope: requested.join(" "),
  };
}
