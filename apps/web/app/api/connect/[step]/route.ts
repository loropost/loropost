import type { NextRequest } from "next/server";
import { startConnection, selectConnection } from "@loro/providers/accounts";
import { ensure } from "@loro/core/security";
import { access, failure, reply, json } from "../../../../server/http";
export async function POST(request: NextRequest, context: { params: Promise<{ step: string }> }) {
  try {
    const actor = await access(request, "web"),
      input = await json(request, 4096);
    const { step } = await context.params;
    if (step === "start") return reply(await startConnection(actor, input));
    ensure(step === "choices" || step === "confirm");
    return reply(await selectConnection(actor, input, step === "confirm"));
  } catch (error) {
    return failure(error);
  }
}
