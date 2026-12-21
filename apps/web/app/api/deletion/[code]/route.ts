import { deletionStatus } from "@loro/providers/webhooks";
import { failure, reply } from "../../../../server/http";
export async function GET(_request: Request, context: { params: Promise<{ code: string }> }) {
  try {
    return reply(await deletionStatus((await context.params).code));
  } catch (error) {
    return failure(error);
  }
}
