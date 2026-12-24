import type { Publisher, Receipt } from "./contract";
import type { Delivery } from "./delivery";
import { firstComment } from "./comments";
import { linkedin } from "./linkedin";
import { accessToken } from "./tokens";
import { instagram, facebook, providerFailure } from "./meta";
import { publishYoutube } from "./youtube";
import { publishTikTok } from "./tiktok";
import { ProviderError } from "./http";
const adapters = {
  instagram,
  facebook,
  youtube: publishYoutube,
  tiktok: publishTikTok,
  linkedin,
};
// Once a post is live its checkpoint only tracks the first comment.
function liveReceipt({ checkpoint }: Delivery) {
  if (!checkpoint?.remoteId || !["comment_pending", "commenting"].includes(checkpoint.step)) return;
  const { remoteId, url, warning } = checkpoint;
  return { state: "published" as const, remoteId, url, ...(warning && { warning }) };
}
async function run(task: Delivery, recover: boolean): Promise<Receipt> {
  const live = liveReceipt(task);
  // The reply to this comment was lost. Report it instead of risking a duplicate.
  if (live && task.checkpoint!.step === "commenting")
    return { ...live, warning: "comment_unconfirmed" };
  const receipt = live ?? (await deliver(task, recover));
  if (receipt.state !== "published") return receipt;
  return firstComment(task, receipt, recover, () => accessToken(task));
}
async function deliver(task: Delivery, recover: boolean): Promise<Receipt> {
  if (task.simulated || !task.grantId) return { state: "reconnect", reason: "reconnect" };
  let token: string | undefined;
  const intent = recover ? "read" : task.nativeAt ? "native" : "publish";
  try {
    token = await accessToken(task, undefined, undefined, intent);
    return await adapters[task.network](task, token, recover);
  } catch (error) {
    if (
      error instanceof ProviderError &&
      error.kind === "reconnect" &&
      token &&
      task.network !== "facebook"
    ) {
      try {
        const next = await accessToken(task, token, undefined, intent);
        return await adapters[task.network](task, next, recover || !!task.checkpoint);
      } catch (second) {
        return providerFailure(second, task, recover);
      }
    }
    if (task.checkpoint && error instanceof ProviderError && error.kind === "network_error") {
      // Defer all requests with a possible external side effect to a read-only check.
      try {
        return await adapters[task.network](task, token || (await accessToken(task)), true);
      } catch {
        return providerFailure(error, task);
      }
    }
    return providerFailure(error, task, recover);
  }
}
export const live: Publisher<Delivery> = {
  send: (task) => run(task, false),
  reconcile: (task) => run(task, true),
};
