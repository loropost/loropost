import type { NextRequest } from "next/server";
import { z } from "zod";
import { checkoutStatus } from "@loro/core/cloud/billing";
import { access, failure, json, reply } from "../../../../../server/http";

export async function POST(request: NextRequest) {
  try {
    const actor = await access(request, "web", "account");
    const { checkoutId } = z.strictObject({ checkoutId: z.uuid() }).parse(await json(request, 1024));
    return reply(await checkoutStatus(actor, checkoutId));
  } catch (error) {
    return failure(error);
  }
}
