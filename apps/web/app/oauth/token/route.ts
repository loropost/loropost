import { exchange } from "../../../server/oauth";
import { reply, failure, readBody } from "../../../server/http";
import { ensure, clientAddress, limitVisitor } from "@loro/core/security";
export async function POST(request: Request) {
  try {
    ensure(
      request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"),
      "invalid_request",
      400,
    );
    const params = new URLSearchParams(await readBody(request, 8192));
    // Codes and refresh tokens are too long to guess. Counting only refusals keeps a visitor
    // who sends invalid ones from blocking the renewals of a connected assistant.
    return reply(
      await exchange(params).catch(async (error) => {
        await limitVisitor("mcp-exchange", clientAddress(request.headers), 60);
        throw error;
      }),
    );
  } catch (error) {
    return failure(error);
  }
}
