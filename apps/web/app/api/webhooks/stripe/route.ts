import { stripeClient, billingFailure } from "@loro/core/cloud/billing";
import { verifyEvent, receiveEvent } from "@loro/core/cloud/stripe-events";
import { failure, readBody, reply } from "../../../../server/http";

export async function POST(request: Request) {
  try {
    const client = stripeClient();
    const event = verifyEvent(
      client,
      await readBody(request, 1048576),
      request.headers.get("stripe-signature"),
    );
    await receiveEvent(client, event);
    return reply({ received: true });
  } catch (error) {
    return failure(billingFailure(error));
  }
}
