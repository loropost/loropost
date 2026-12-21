import type { NextRequest } from "next/server";
import { execute } from "@loro/core/operations";
import { isOperation } from "@loro/contracts/index";
import { ensure } from "@loro/core/security";
import { access, failure, json, reply } from "../../../../server/http";
export async function POST(request: NextRequest, context: { params: Promise<{ operation: string }> }) {
  try {
    const { operation } = await context.params;
    ensure(isOperation(operation));
    const actor = await access(request);
    return reply(await execute(actor, operation, await json(request)));
  } catch (error) {
    return failure(error);
  }
}
