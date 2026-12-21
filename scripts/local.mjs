import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
const secret = () => randomBytes(32).toString("base64url");
if (existsSync(".env")) {
  console.info("Keeping existing configuration.");
  process.exit(0);
}
const password = secret(),
  code = secret();
const settings = {
  POSTGRES_PASSWORD: password,
  DATABASE_URL: `postgres://loropost:${password}@127.0.0.1:55438/loropost`,
  S3_ACCESS_KEY: secret().slice(0, 20),
  S3_SECRET_KEY: secret(),
  TOKEN_KEYS: "1:" + secret(),
  BOOTSTRAP_HASH: createHash("sha256").update(code).digest("hex"),
};
const source = readFileSync(".env.example", "utf8").replace(/^(\w+)=$/gm, (line, name) =>
  Object.hasOwn(settings, name) ? name + "=" + settings[name] : line,
);
mkdirSync(".local", { mode: 0o700, recursive: true });
writeFileSync(".local/setup-code", code + "\n", { flag: "wx", mode: 0o600 });
writeFileSync(".env", source, { flag: "wx", mode: 0o600 });
console.info("Local configuration generated. The one-time setup code is in .local/setup-code.");
