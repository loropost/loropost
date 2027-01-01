import { z } from "zod";
import { withWarning, type Published, type Receipt } from "./contract";
import type { Delivery } from "./delivery";
import {
  bearer,
  form,
  graph,
  identifier,
  payload,
  ProviderError,
  query,
  request,
  youtube,
} from "./http";
import { variantFor } from "./assets";
import { linkedinHeaders, linkedinUrl, linkedinOwner, postUrn } from "./linkedin";

const created = z.object({ id: identifier });

async function sendComment(task: Delivery, token: string, remoteId: string, message: string) {
  switch (task.network) {
    case "instagram":
    case "facebook":
      await request(
        created,
        graph(task.network, identifier.parse(remoteId) + "/comments"),
        form({ message }, token),
      );
      return;
    case "youtube":
      await request(
        created,
        query(youtube("commentThreads"), { part: "snippet" }),
        payload(
          {
            snippet: {
              videoId: identifier.parse(remoteId),
              topLevelComment: { snippet: { textOriginal: message } },
            },
          },
          token,
        ),
      );
      return;
    case "linkedin": {
      const object = postUrn.parse(remoteId);
      await request(
        z.unknown(),
        linkedinUrl("socialActions/" + encodeURIComponent(object) + "/comments"),
        {
          method: "POST",
          headers: { ...bearer(token), ...linkedinHeaders() },
          body: JSON.stringify({
            actor: linkedinOwner(task.remoteId),
            object,
            message: { text: message },
          }),
        },
      );
      return;
    }
    default:
      throw new ProviderError("provider_rejected");
  }
}

// The post is already public here. Whatever happens to its first comment, the delivery
// stays published, and a comment whose reply was lost is never sent twice.
export async function firstComment(
  task: Delivery,
  receipt: Published,
  recover: boolean,
  credentials: () => Promise<string>,
): Promise<Receipt> {
  const message = variantFor(task).firstComment?.trim();
  if (!message) return receipt;
  const tries = (task.checkpoint?.step === "comment_pending" ? task.checkpoint.tries : 0) ?? 0;
  const pending = {
    step: "comment_pending",
    remoteId: receipt.remoteId,
    url: receipt.url,
    warning: receipt.warning,
    tries,
  };
  const without = (warning: string): Receipt => withWarning(receipt, warning);
  if (recover)
    return task.polls >= 230
      ? without("comment_failed")
      : { state: "processing", checkpoint: pending, waitSeconds: 2 };
  const later = (waitSeconds: number): Receipt =>
    tries >= 3 || task.polls >= 230
      ? without("comment_failed")
      : {
          state: "processing",
          checkpoint: { ...pending, tries: tries + 1 },
          waitSeconds: Math.min(1800, waitSeconds),
        };
  let token: string;
  try {
    // A public receipt must survive even a crash during credential renewal.
    if (task.checkpoint?.step !== "comment_pending") await task.save(pending);
    await task.check("read");
    token = await credentials();
    await task.save({ ...pending, step: "commenting" });
    // Both renewal and checkpoint persistence can outlive the approval.
    await task.check("read");
  } catch (error) {
    // Nothing has been sent yet.
    return error instanceof ProviderError && error.kind === "network_error"
      ? later(60)
      : without("comment_failed");
  }
  try {
    await sendComment(task, token, receipt.remoteId, message);
    return receipt;
  } catch (error) {
    if (!(error instanceof ProviderError)) return without("comment_unconfirmed");
    switch (error.kind) {
      case "permission_denied":
        return without("comment_permission");
      case "rate_limited":
        return later(error.delay);
      // Networks can refuse comments for a moment after a post goes live.
      case "provider_rejected":
        return later(60 * (tries + 1));
      case "reconnect":
        return without("comment_failed");
      default:
        return without("comment_unconfirmed");
    }
  }
}
