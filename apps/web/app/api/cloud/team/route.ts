import type { NextRequest } from "next/server";
import { team, accountOverview } from "@loro/core/cloud/workspaces";
import { access, failure, json, reply, setSession } from "../../../../server/http";
export async function GET(request: NextRequest) {
  try {
    return reply(await accountOverview(await access(request, "web", "account")));
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: NextRequest) {
  try {
    const result = await team(await access(request, "web", "account"), await json(request, 4096));
    const response = reply({ ok: true, ended: result.ended });
    return "token" in result && result.token ? setSession(response, result.token) : response;
  } catch (error) {
    return failure(error);
  }
}
