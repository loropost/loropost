import { writeFile } from "node:fs/promises";
import { expireProviderData, retryRevocation } from "../../packages/providers/tokens";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pool, closeDb } from "../../packages/db/index";
import { syncOne } from "../../packages/core/analytics";
import { deliverMail, housekeepCloud, remindTrial } from "../../packages/core/cloud/mail";
import { cloud, deploymentMatches } from "../../packages/core/deployment";
import { sendAlert, warnExpiring } from "../../packages/core/alerts";
import { readFeed } from "../../packages/core/feeds";
import { repeatOne } from "../../packages/core/planning";
import { configurationIssues, deliveryWindowMs } from "../../packages/core/runtime";
import { demoEnabled, liveNetworks } from "../../packages/core/security";
import { workMedia, purgeIncoming, purgeStaging } from "./media";
import { deliverOne } from "./queue";
import { closeWorkspace } from "./closure";
import { cleanup, prune } from "./retention";
import { live } from "../../packages/providers/live";
import { collect } from "../../packages/providers/metrics";
const id = randomUUID(),
  stop = new AbortController();
const issues = configurationIssues("worker");
if (issues.length) throw new Error("Invalid or missing settings: " + issues.join(", "));
const concurrency = Number(process.env.WORKER_CONCURRENCY || 4);
for (const event of ["SIGINT", "SIGTERM"] as const) process.once(event, () => stop.abort());
async function tick(name: string, work: () => Promise<boolean>, interval: number) {
  let failures = 0;
  while (!stop.signal.aborted) {
    try {
      const active = await work();
      failures = 0;
      if (active) continue;
    } catch (error) {
      failures++;
      console.error("Worker operation failed", name, error instanceof Error ? error.name : "unknown");
    }
    await delay(
      Math.min(60000, interval * 2 ** Math.min(6, failures)) + Math.random() * 200,
      undefined,
      { signal: stop.signal },
    ).catch(() => {});
  }
}
async function heartbeat() {
  await pool().query(
    `INSERT INTO worker_heartbeats(id,last_seen_at,version,delivery_enabled,demo_enabled,live_networks) VALUES ($1,clock_timestamp(),'0.1.0',$2,$3,$4)
    ON CONFLICT(id) DO UPDATE SET last_seen_at=clock_timestamp(),delivery_enabled=excluded.delivery_enabled,demo_enabled=excluded.demo_enabled,live_networks=excluded.live_networks`,
    [id, deliveryWindowMs() !== null, demoEnabled(), liveNetworks()],
  );
  if (process.env.WORKER_HEARTBEAT_PATH)
    await writeFile(process.env.WORKER_HEARTBEAT_PATH, id, { mode: 0o600 });
  return false;
}
if (!(await deploymentMatches(pool()))) throw new Error("Incompatible deployment");
await heartbeat();
console.info("LoroPost worker ready");
try {
  await Promise.all([
    tick("heartbeat", heartbeat, 12000),
    ...(cloud()
      ? [
          tick("workspace closure", closeWorkspace, 30000),
          tick("cloud cleanup", housekeepCloud, 60000),
          tick("email", deliverMail, 2500),
          tick("trial reminders", remindTrial, 60000),
        ]
      : []),
    tick("cleanup", cleanup, 60000),
    tick("prune", prune, 3600000),
    tick("retention", expireProviderData, 3600000),
    tick("revoke", retryRevocation, 60000),
    tick("media", workMedia, 1300),
    tick("purge", purgeIncoming, 60000),
    tick("staging", purgeStaging, 300000),
    tick("metrics", () => syncOne(collect), 15000),
    tick("alerts", () => sendAlert(), 5000),
    tick("expiring", warnExpiring, 3600000),
    tick("recurring", () => repeatOne(), 60000),
    tick("feeds", () => readFeed(), 60000),
    ...Array.from({ length: concurrency }, (_, index) =>
      tick("delivery", () => deliverOne({ live }), index === 0 ? 1000 : 3500),
    ),
  ]);
} finally {
  await pool()
    .query("DELETE FROM worker_heartbeats WHERE id=$1", [id])
    .catch(() => {});
  await closeDb();
  console.info("LoroPost worker stopped");
}
