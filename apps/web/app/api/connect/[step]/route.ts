import type { NextRequest } from "next/server";
import { startConnection, selectConnection } from "@loro/providers/accounts";
import { selfHosted } from "@loro/core/deployment";
import { providerSetup } from "../../../../server/provider-setup";
import { ensure } from "@loro/core/security";
import { access, failure, reply, json } from "../../../../server/http";
export async function POST(request: NextRequest, context: { params: Promise<{ step: string }> }) {
  try {
    const { step } = await context.params;
    if (step === "guides") ensure(selfHosted());
    const actor = await access(request, "web"),
      // Only confirmation can contain up to 500 Page identifiers (200 ASCII bytes each).
      input = await json(request, step === "confirm" ? 100 * 1024 : 4096);
    if (step === "guides") return reply(await providerSetup(actor, input));
    if (step === "start") return reply(await startConnection(actor, input));
    ensure(step === "choices" || step === "confirm");
    return reply(await selectConnection(actor, input, step === "confirm"));
  } catch (error) {
    return failure(error);
  }
}
