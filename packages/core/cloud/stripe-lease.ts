import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { first, pool, type Db } from "../../db/index";
import { AppError, ensure } from "../security";

export type Fence = (db: Db) => Promise<void>;

// Checkout uses one intent per owner across workspaces. Subscription changes
// and webhooks share a key even *before* Checkout has linked the workspace.
// Short collisions normally resolve on the first retry. A longer collision
// returns an error so Stripe retries the event, never an acknowledgement.
export async function serializeStripe<T>(
  kind: "checkout" | "subscription",
  id: string,
  work: (fence: Fence) => Promise<T>,
): Promise<T> {
  const resource = kind + ":" + id,
    holder = randomUUID();
  for (const wait of [0, 40, 120, 360, 900]) {
    if (wait) await delay(wait);
    const acquired = await pool().query(
      `INSERT INTO cloud_billing_leases(resource,holder,expires_at)
       VALUES($1,$2,clock_timestamp()+interval '60 seconds')
       ON CONFLICT(resource) DO UPDATE SET holder=$2,expires_at=excluded.expires_at
       WHERE cloud_billing_leases.expires_at<=clock_timestamp()`,
      [resource, holder],
    );
    if (!acquired.rowCount) continue;
    try {
      return await work(async (db) => {
        ensure(
          await first(
            db,
            `SELECT 1 FROM cloud_billing_leases
          WHERE resource=$1 AND holder=$2 AND expires_at>clock_timestamp() FOR UPDATE`,
            [resource, holder],
          ),
          "billing_unavailable",
          503,
        );
      });
    } finally {
      await pool().query("DELETE FROM cloud_billing_leases WHERE resource=$1 AND holder=$2", [
        resource,
        holder,
      ]);
    }
  }
  throw kind === "checkout"
    ? new AppError("checkout_pending", 409)
    : new AppError("billing_unavailable", 503);
}
