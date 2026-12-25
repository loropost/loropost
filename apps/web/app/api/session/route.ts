import type { NextRequest } from "next/server";
import { first, pool, transaction } from "@loro/db/index";
import { ensure, signIn, changePassword, audit, lockGrant, clientAddress } from "@loro/core/security";
import {
  access,
  browserCookie,
  checkOrigin,
  failure,
  json,
  reply,
  setSession,
} from "../../../server/http";
export async function GET(request: NextRequest) {
  try {
    if (!(await first(pool(), "SELECT 1 FROM installation"))) return reply({ setup: true });
    const actor = await access(request, "web");
    return reply({ email: actor.email });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: NextRequest) {
  try {
    checkOrigin(request, true);
    const body = await json(request, 4096);
    ensure(body && typeof body === "object" && !Array.isArray(body), "invalid_input", 400);
    const { action, ...input } = body;
    if (action === "change_password") {
      const result = await changePassword(await access(request, "web"), input);
      return setSession(reply({ ok: true }), result.token);
    }
    if (action === "logout") {
      const actor = await access(request, "web");
      await transaction(async (db) => {
        await db.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [actor.userId]);
        await lockGrant(db, actor);
        await db.query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [actor.grantId]);
        await audit(db, actor, "sign_out", actor.userId);
      });
      return setSession(reply({ ok: true }), "");
    }
    ensure(action === "setup" || action === "login", "invalid_input", 400);
    const result = await signIn(
      input,
      action === "setup",
      clientAddress(request.headers),
      request.cookies.get(browserCookie())?.value,
    );
    return setSession(reply({ ok: true }), result.token, result.browser);
  } catch (error) {
    return failure(error);
  }
}
