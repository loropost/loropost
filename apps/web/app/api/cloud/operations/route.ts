import type { NextRequest } from "next/server";
import { operations } from "@loro/core/cloud/operations";
import { access, failure, json, reply } from "../../../../server/http";
export async function POST(request: NextRequest) {
  try {
    return reply(await operations(await access(request, "web", "account"), await json(request, 4096)));
  } catch (error) {
    return failure(error);
  }
}
