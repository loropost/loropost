import { pool, first } from "../db/index";
import type { Publisher, Receipt } from "./contract";
import type { Delivery } from "./delivery";
export const simulated: Publisher<Delivery> = {
  async send(task): Promise<Receipt> {
    if (task.operation === "poll") return simulated.reconcile(task);
    if (task.behavior === "fail_once" && task.attempt === 1)
      return { state: "failed", reason: "simulated_failure" };
    if (task.behavior === "manual") return { state: "action_required", reason: "finish_in_app" };
    if (task.behavior === "ambiguous") return { state: "uncertain", reason: "receipt_missing" };
    const receipt = await first(
      pool(),
      `INSERT INTO simulation_receipts(target_id) VALUES ($1) ON CONFLICT(target_id) DO UPDATE SET requests=simulation_receipts.requests+1 RETURNING remote_id`,
      [task.id],
    );
    if (task.behavior === "lost_reply") throw new Error("Simulated lost reply");
    if (task.behavior === "slow")
      return { state: "processing", checkpoint: { step: "pending" }, waitSeconds: 1 };
    return { state: "published", remoteId: receipt!.remote_id };
  },
  async reconcile(task) {
    const row = await first(pool(), "SELECT remote_id FROM simulation_receipts WHERE target_id=$1", [
      task.id,
    ]);
    return row
      ? { state: "published", remoteId: row.remote_id }
      : { state: "uncertain", reason: "receipt_missing" };
  },
};
