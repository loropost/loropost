import { cloud } from "@loro/core/deployment";
import { createHash } from "node:crypto";
import { assistantFor, assistants } from "../assistants";
import { enableRefresh, rotateRefresh, verifyAssistant } from "./assistant-oauth";
import { mcpClients } from "@loro/core/runtime";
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
  lockIssuance,
  type Actor,
} from "@loro/core/security";
import { transaction, first, pool } from "@loro/db/index";
function uniqueParameters(params: URLSearchParams) {
  ensure(new Set(params.keys()).size === params.size, "invalid_request", 400);
}
export function authorization(params: URLSearchParams) {
  uniqueParameters(params);
  const clientId = params.get("client_id") || "",
    callback = params.get("redirect_uri") || "";
  const clients = mcpClients();
  const assistant = assistantFor(clientId);
  ensure(
    assistant
      ? assistants[assistant].redirect === callback
      : Object.hasOwn(clients, clientId) && clients[clientId].includes(callback),
    "unknown_client",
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
  const requestedScopes = (params.get("scope") || "read").split(" ").filter(Boolean);
  const permissions = requestedScopes.filter((s) => s !== "offline_access");
  const requested = z
    .array(z.enum(scopes))
    .min(1)
    .max(5)
    .parse(permissions.length ? [...new Set(permissions)] : ["read"]);
  return { clientId, callback, challenge, state, requested, assistant };
}
export async function approve(actor: Actor, input: unknown) {
  requireScope(actor, "admin");
  const { query, brandId, allow, permissions } = z
    .strictObject({
      query: z.string().max(6000),
      brandId: z.uuid(),
      allow: z.boolean(),
      permissions: z.array(z.enum(scopes)).min(1).max(5).optional(),
    })
    .parse(input);
  const details = authorization(new URLSearchParams(query)),
    url = new URL(details.callback);
  url.searchParams.set("state", details.state);
  url.searchParams.set("iss", origin());
  if (!allow) url.searchParams.set("error", "access_denied");
  else {
    ensure(!details.assistant || permissions, "invalid_scope", 400);
    if (permissions) {
      ensure(
        permissions.every((scope) => details.requested.includes(scope)),
        "invalid_scope",
        400,
      );
      details.requested = details.requested.filter((scope) => permissions.includes(scope));
    }
    if (details.assistant) await verifyAssistant(details.assistant);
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
  uniqueParameters(params);
  ensure(!params.has("client_secret") && !params.has("client_assertion"), "invalid_client", 400);
  if (params.get("grant_type") === "refresh_token") return rotateRefresh(params);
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
  const assistant = assistantFor(clientId);
  ensure(
    !assistant || (assistant === row.data.assistant && callback === assistants[assistant].redirect),
    "invalid_grant",
    400,
  );
  const result = await transaction(async (db) => {
    await lockIssuance(db, row.workspace_id);
    const active = await first(
      db,
      `SELECT 1 FROM memberships m JOIN access_grants g USING(user_id,workspace_id)
      WHERE g.id=$1 AND g.workspace_id=$2 AND g.user_id=$3 AND g.kind='session' AND g.audience='web'
      AND m.role IN ('owner','admin') AND m.removed_at IS NULL AND g.withdrawn_at IS NULL AND workspace_available(g.workspace_id,${cloud()}) AND g.revoked_at IS NULL AND g.expires_at>clock_timestamp() FOR SHARE OF m,g`,
      [row.data.sessionId, row.workspace_id, row.user_id],
    );
    ensure(active, "invalid_grant", 400);
    const issued = await grant(
      db,
      { workspaceId: row.workspace_id, userId: row.user_id },
      {
        kind: "oauth",
        label: assistant ? assistants[assistant].name : clientId,
        audience: "mcp",
        brandId,
        scopes: requested,
        seconds: 3600,
      },
    );
    return {
      token: issued.token,
      refresh: assistant ? await enableRefresh(db, issued.id, assistant) : undefined,
    };
  });
  return {
    access_token: result.token,
    ...(result.refresh && { refresh_token: result.refresh }),
    token_type: "Bearer",
    expires_in: 3600,
    scope: requested.join(" "),
  };
}
