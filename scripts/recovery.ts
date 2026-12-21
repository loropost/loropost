import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import { backup, restore, services } from "./recovery/database";
const [command, path, ledger] = process.argv.slice(2);
if (!["backup", "restore", "verify"].includes(command))
  throw new Error("Choose backup, verify or restore");
services();
const workingDirectory = ".local/recovery";
await mkdir(workingDirectory, { mode: 0o700, recursive: true });
const keyFile = process.env.BACKUP_KEY_FILE || ".local/recovery.key";
if (command === "backup" && !existsSync(keyFile)) {
  await writeFile(keyFile, randomBytes(32), { mode: 0o600, flag: "wx" });
  console.info(
    "Recovery key created. Store an independent copy of the key outside the backup directory.",
  );
}
const key = await readFile(keyFile);
if (key.length !== 32) throw new Error("Expected a 32-byte recovery key");
if (command === "backup") {
  const result = await backup(path || ".local/backups", key);
  console.info("Encrypted snapshot created", result);
} else {
  if (!path) throw new Error("Supply a trusted snapshot directory");
  const excludedIds = ledger ? z.array(z.uuid()).parse(JSON.parse(await readFile(ledger, "utf8"))) : [];
  if (command === "restore" && process.env.LIVE_PROVIDERS)
    throw new Error("Use a separate local recovery environment with live providers disabled");
  const result = await restore(resolve(path), key, {
    workingDirectory,
    verifyOnly: command === "verify",
    excludedIds,
  });
  console.info(
    command === "verify"
      ? "Recovery rehearsal passed"
      : "Separate recovery database created, paused with all access revoked",
    result,
  );
}
