import { setTimeout as delay } from "node:timers/promises";
export function createTicker(
  signal: AbortSignal,
  wait = (ms: number) => delay(ms, undefined, { signal }).catch(() => {}),
) {
  return async function tick(
    name: string,
    work: () => Promise<boolean>,
    interval: number,
    alreadyRan = false,
  ) {
    if (alreadyRan) await wait(interval);
    let failures = 0;
    while (!signal.aborted) {
      try {
        const active = await work();
        failures = 0;
        if (active) continue;
      } catch (error) {
        failures++;
        console.error("Worker operation failed", name, error instanceof Error ? error.name : "unknown");
      }
      if (signal.aborted) break;
      // A one-minute cap on short retries must not turn a successful hourly
      // maintenance pass into a full scan every minute. Long-running jobs
      // retry transient failures sooner and back off to their own cadence.
      const next = failures
        ? Math.min(Math.max(60000, interval), Math.min(30000, interval) * 2 ** Math.min(7, failures))
        : interval;
      await wait(next + Math.random() * 200);
    }
  };
}
