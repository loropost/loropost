import { cloud } from "@loro/core/deployment";
import { z } from "zod";
import { digest, ensure, nonce, origin } from "@loro/core/security";
import { revokeMachineGrant } from "@loro/core/grants";
import { transaction, first, type Db } from "@loro/db/index";
import { assistants, assistantFor, type Assistant } from "../assistants";
import { readBody } from "./http";
import { discardBody } from "@loro/core/http-body";

const metadata = z.object({
  client_id: z.string(),
  client_name: z.string().min(1),
  redirect_uris: z.array(z.string()),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  grant_types: z.array(z.string()),
});
const validUntil = new Map<Assistant, number>();
const checking = new Map<Assistant, Promise<void>>();

export async function verifyAssistant(key: Assistant) {
  if ((validUntil.get(key) ?? 0) > Date.now()) return;
  const pending = checking.get(key);
  if (pending) return pending;
  const task = loadAssistant(key).finally(() => {
    checking.delete(key);
  });
  checking.set(key, task);
  return task;
}

async function loadAssistant(key: Assistant) {
  const { clientId, redirect } = assistants[key];
  // Never fetch a supplied URL or follow redirects. No session or grant leaves LoroPost.
  try {
    const response = await fetch(clientId, {
      headers: { Accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
    ) {
      await discardBody(response);
      throw new Error();
    }
    const document = metadata.parse(JSON.parse(await readBody(response, 32768)));
    const methods = document.token_endpoint_auth_methods_supported ?? [
      document.token_endpoint_auth_method,
    ];
    if (
      document.client_id !== clientId ||
      !document.redirect_uris.includes(redirect) ||
      !methods.includes("none") ||
      !document.grant_types.includes("authorization_code") ||
      !document.grant_types.includes("refresh_token")
    )
      throw new Error();
    const cache = response.headers.get("cache-control") ?? "";
    const seconds = Number(cache.match(/\bmax-age=(\d+)/i)?.[1] ?? 0);
    if (seconds && !/no-store|no-cache/i.test(cache))
      validUntil.set(key, Date.now() + 1000 * Math.min(300, seconds));
  } catch {
    ensure(false, "client_unavailable", 503);
  }
}
async function newRefresh(db: Db, id: string) {
  const token = "lpr_" + nonce();
  await db.query("INSERT INTO mcp_refresh_tokens(fingerprint,grant_id) VALUES ($1,$2)", [
    digest(token),
    id,
  ]);
  return token;
}
export async function enableRefresh(db: Db, id: string, key: Assistant) {
  await db.query(
    "UPDATE access_grants SET mcp_client=$2,refresh_until=now()+interval '30 days' WHERE id=$1",
    [id, key],
  );
  return newRefresh(db, id);
}
export async function rotateRefresh(params: URLSearchParams) {
  const key = assistantFor(params.get("client_id") ?? "");
  const token = params.get("refresh_token") ?? "";
  ensure(
    key &&
      /^lpr_[a-zA-Z0-9_-]{43}$/.test(token) &&
      (!params.has("resource") || params.get("resource") === origin() + "/mcp"),
    "invalid_grant",
    400,
  );
  const fingerprint = digest(token);
  const result = await transaction(async (db) => {
    const row = await first<{
      id: string;
      workspaceId: string;
      userId: string;
      scopes: string[];
      consumed: boolean;
    }>(
      db,
      `SELECT g.id,g.workspace_id AS "workspaceId",g.user_id AS "userId",g.scopes,t.consumed FROM mcp_refresh_tokens t
      JOIN access_grants g ON g.id=t.grant_id JOIN memberships m USING(user_id,workspace_id)
      WHERE t.fingerprint=$1 AND g.mcp_client=$2 AND g.kind='oauth' AND g.audience='mcp'
      AND g.revoked_at IS NULL AND m.role IN ('owner','admin') AND m.removed_at IS NULL AND g.withdrawn_at IS NULL AND workspace_available(g.workspace_id,${cloud()}) AND g.refresh_until>clock_timestamp()
      FOR SHARE OF m FOR UPDATE OF g,t`,
      [fingerprint, key],
    );
    ensure(row, "invalid_grant", 400);
    if (row.consumed) {
      // Commit the revocation and its audit event before returning invalid_grant.
      await revokeMachineGrant(db, row, row.id);
      await db.query(
        `INSERT INTO audit_events(workspace_id,grant_id,action,subject_id,outcome)
         VALUES ($1,$2,'mcp_refresh_reuse',$2,'revoked')`,
        [row.workspaceId, row.id],
      );
      return null;
    }
    const requested = params
      .get("scope")
      ?.split(" ")
      .filter((s) => s !== "offline_access");
    ensure(
      !requested ||
        (requested.length === row.scopes.length && row.scopes.every((s) => requested.includes(s))),
      "invalid_scope",
      400,
    );
    const access = "lp_" + nonce();
    const updated = await first<{ seconds: number }>(
      db,
      `UPDATE access_grants SET fingerprint=$2,
      expires_at=least(refresh_until,now()+interval '1 hour') WHERE id=$1
      RETURNING floor(extract(epoch from expires_at-now()))::int AS seconds`,
      [row.id, digest(access)],
    );
    ensure(updated && updated.seconds > 0, "invalid_grant", 400);
    await db.query("UPDATE mcp_refresh_tokens SET consumed=true WHERE fingerprint=$1", [fingerprint]);
    return {
      access_token: access,
      token_type: "Bearer",
      expires_in: updated.seconds,
      scope: row.scopes.join(" "),
      refresh_token: await newRefresh(db, row.id),
    };
  });
  ensure(result, "invalid_grant", 400);
  return result;
}
