import type { NextRequest } from "next/server";
import { billing, billingFailure } from "@loro/core/cloud/billing";
import { access, failure, json, reply } from "../../../../server/http";
export async function POST(request: NextRequest) {
  try {
    return reply(await billing(await access(request, "web", "account"), await json(request, 4096)));
  } catch (error) {
    return failure(billingFailure(error));
  }
}
