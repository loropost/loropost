import type { NextRequest } from "next/server";
import { execute } from "@loro/core/operations";
import { isOperation } from "@loro/contracts/index";
import { responseFor } from "@loro/contracts/responses";
import { ensure } from "@loro/core/security";
import { access, failure, json, reply } from "../../../../server/http";
export async function POST(request: NextRequest, context: { params: Promise<{ operation: string }> }) {
  try {
    const { operation } = await context.params;
    ensure(isOperation(operation));
    const actor = await access(request);
    const result = await execute(actor, operation, await json(request));
    if (actor.kind === "session") return reply(result);
    // Apply the same strict public wire contract as MCP before returning data to API keys.
    const payload = JSON.parse(JSON.stringify(result));
    ensure(responseFor(operation)?.safeParse(payload).success, "response_contract_failed", 500);
    return reply(payload);
  } catch (error) {
    return failure(error);
  }
}
