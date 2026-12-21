import { z } from "zod";
import { receiveEvent } from "@loro/providers/webhooks";
import { failure, reply, readBody } from "../../../../server/http";
export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  try {
    const provider = z.enum(["instagram", "facebook", "tiktok"]).parse((await context.params).provider);
    return reply(await receiveEvent(provider, await readBody(request, 131072), request.headers));
  } catch (error) {
    return failure(error);
  }
}
