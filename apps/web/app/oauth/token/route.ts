import { exchange } from "../../../server/oauth";
import { reply, failure, readBody } from "../../../server/http";
import { ensure, limit } from "@loro/core/security";
export async function POST(request: Request) {
  try {
    await limit("mcp-exchange", 60);
    ensure(
      request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"),
      "invalid_request",
      400,
    );
    return reply(await exchange(new URLSearchParams(await readBody(request, 8192))));
  } catch (error) {
    return failure(error);
  }
}
