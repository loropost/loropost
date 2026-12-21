import type { NextRequest } from "next/server";
import { first, pool } from "@loro/db/index";
import { ensure, signIn, changePassword } from "@loro/core/security";
import { access, failure, json, reply, setSession, checkOrigin } from "../../../server/http";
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
    const { action, ...input } = await json(request, 4096);
    if (action === "change_password") {
      const result = await changePassword(await access(request, "web"), input);
      return setSession(reply({ ok: true }), result.token);
    }
    if (action === "logout") {
      const actor = await access(request, "web");
      await pool().query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [actor.grantId]);
      return setSession(reply({ ok: true }), "");
    }
    ensure(action === "setup" || action === "login", "invalid_input", 400);
    const result = await signIn(input, action === "setup");
    return setSession(reply({ ok: true }), result.token);
  } catch (error) {
    return failure(error);
  }
}
