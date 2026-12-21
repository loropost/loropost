import type { NextRequest } from "next/server";
import { manageFactor } from "@loro/core/factors";
import { access, failure, reply, json, setSession } from "../../../server/http";
export async function POST(request: NextRequest) {
  try {
    const actor = await access(request, "web");
    const result = await manageFactor(actor, await json(request, 4096));
    const response = reply(result.data);
    return "token" in result && result.token ? setSession(response, result.token) : response;
  } catch (error) {
    return failure(error);
  }
}
