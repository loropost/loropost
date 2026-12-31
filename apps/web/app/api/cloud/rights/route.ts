import type { NextRequest } from "next/server";
import { rights } from "@loro/core/cloud/rights";
import { access, failure, json, reply, setSession } from "../../../../server/http";
export async function POST(request: NextRequest) {
  try {
    const result = await rights(await access(request, "web", "account"), await json(request, 4096));
    const response = reply(result);
    return result.closed ? setSession(response, "") : response;
  } catch (error) {
    return failure(error);
  }
}
