import { configurationIssues, deliveryWindowMs } from "../packages/core/runtime";
import { demoEnabled, liveNetworks } from "../packages/core/security";

const service = process.argv[2] ?? "all";
if (!["worker", "web", "all"].includes(service) || process.argv.length > 3) {
  console.error("Usage: pnpm run doctor [worker|web|all]");
  process.exitCode = 2;
} else {
  const issues = configurationIssues(service as "worker" | "web" | "all");
  if (issues.length) {
    console.error("Invalid or missing settings:", issues.join(", "));
    process.exitCode = 1;
  } else {
    console.info("Offline configuration checks passed for", service);
    console.info("Simulation:", demoEnabled() ? "enabled" : "disabled");
    console.info("Live integrations:", liveNetworks().length);
    if (service !== "web")
      console.info("Local delivery:", deliveryWindowMs() === null ? "stopped" : "enabled");
    console.info("No connections, credentials or provider approvals were tested.");
  }
}
