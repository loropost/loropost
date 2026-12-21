import { createCipheriv, createDecipheriv, randomBytes, createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { type Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";

export const entry = z.strictObject({
  file: z.uuid(),
  nonce: z.string().length(16),
  tag: z.string().length(22),
  bytes: z.int().nonnegative(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});
export type Entry = z.infer<typeof entry>;
const manifest = z.strictObject({
  format: z.literal(1),
  takenAt: z.iso.datetime(),
  database: entry,
  objects: z.array(z.strictObject({ key: z.string().startsWith("verified/"), entry })),
  assets: z.int().nonnegative(),
});
export type Manifest = z.infer<typeof manifest>;

function meter() {
  const hash = createHash("sha256");
  let bytes = 0;
  const stream = new Transform({
    transform(chunk, _, next) {
      hash.update(chunk);
      bytes += chunk.length;
      next(null, chunk);
    },
  });
  return { stream, summary: () => ({ bytes, sha256: hash.digest("hex") }) };
}
export async function encryptStream(source: Readable, directory: string, key: Buffer): Promise<Entry> {
  const file = crypto.randomUUID(),
    nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("loropost/1/" + file));
  const measured = meter();
  await pipeline(
    source,
    measured.stream,
    cipher,
    createWriteStream(join(directory, file), { flags: "wx", mode: 0o600 }),
  );
  return {
    file,
    nonce: nonce.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ...measured.summary(),
  };
}
export async function decodeFile(directory: string, record: Entry, key: Buffer, output: string) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(record.nonce, "base64url"));
  decipher.setAAD(Buffer.from("loropost/1/" + record.file));
  decipher.setAuthTag(Buffer.from(record.tag, "base64url"));
  const measured = meter();
  await pipeline(
    createReadStream(join(directory, record.file)),
    decipher,
    measured.stream,
    createWriteStream(output, { flags: "wx", mode: 0o600 }),
  );
  const { bytes, sha256 } = measured.summary();
  if (bytes !== record.bytes || sha256 !== record.sha256)
    throw new Error("Archive verification failed");
}
export async function finishArchive(directory: string, content: Manifest, key: Buffer) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("loropost/1/index"));
  const encoded = Buffer.concat([
    cipher.update(JSON.stringify(manifest.parse(content))),
    cipher.final(),
  ]);
  await writeFile(join(directory, "index.loro"), Buffer.concat([nonce, cipher.getAuthTag(), encoded]), {
    mode: 0o600,
    flag: "wx",
  });
}
export async function openArchive(directory: string, key: Buffer) {
  const path = join(directory, "index.loro");
  const { size } = await stat(path);
  if (size < 29 || size > 64 * 1024 * 1024) throw new Error("Invalid archive size");
  const data = await readFile(path);
  const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from("loropost/1/index"));
  decipher.setAuthTag(data.subarray(12, 28));
  const index = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
  return manifest.parse(JSON.parse(index));
}
