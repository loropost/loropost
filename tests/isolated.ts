import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { testDatabase } from "./database";
const suite = process.argv[2];
// Optional file names run one part of the suite against its own temporary database.
const only = process.argv.slice(3);
if (!["integration", "bench", "cloud-bench", "owner-image"].includes(suite))
  throw new Error("Missing test suite");
const tests = readdirSync("tests/integration").filter((name) => name.endsWith(".test.ts"));
if (suite === "integration") {
  const unknown = only.filter((name) => !tests.includes(name + ".test.ts"));
  if (unknown.length) throw new Error("Unknown integration test files " + unknown.join(", "));
}
const database = await testDatabase();
try {
  const args =
    suite === "cloud-bench"
      ? ["tests/cloud-benchmark.ts"]
      : suite === "bench"
        ? ["tests/benchmark.ts"]
        : suite === "owner-image"
          ? ["--test", "tests/integration/owner-reset.test.ts"]
          : [
              "--test",
              "--test-concurrency=1",
              ...tests
                .filter((name) => !only.length || only.includes(name.replace(".test.ts", "")))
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
