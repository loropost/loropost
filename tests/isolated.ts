import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { testDatabase } from "./database";
const suite = process.argv[2];
if (!["integration", "bench", "owner-image"].includes(suite)) throw new Error("Missing test suite");
const database = await testDatabase();
try {
  const args =
    suite === "bench"
      ? ["tests/benchmark.ts"]
      : suite === "owner-image"
        ? ["--test", "tests/integration/owner-reset.test.ts"]
        : [
            "--test",
            "--test-concurrency=1",
            ...readdirSync("tests/integration")
              .filter((name) => name.endsWith(".test.ts"))
              .map((name) => "tests/integration/" + name),
          ];
  const child = spawn(process.execPath, ["--import", "tsx", ...args], {
    env: database.env,
    stdio: "inherit",
  });
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} finally {
  await database.close();
}
