import { randomBytes, createHash } from "node:crypto";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
mkdirSync(".local", { mode: 0o700, recursive: true });
const directory = mkdtempSync(".local/railway-");
const code = randomBytes(32).toString("base64url");
const settings = [
  "TOKEN_KEYS=1:" + randomBytes(32).toString("base64url"),
  "BOOTSTRAP_HASH=" + createHash("sha256").update(code).digest("hex"),
];
writeFileSync(join(directory, "private.env"), settings.join("\n") + "\n", { mode: 0o600, flag: "wx" });
writeFileSync(join(directory, "setup-code"), code + "\n", { mode: 0o600, flag: "wx" });
console.info(
  "New installation secrets in",
  directory,
  ". Transfer them to your secret manager. Never reuse them to upgrade an existing installation.",
);
