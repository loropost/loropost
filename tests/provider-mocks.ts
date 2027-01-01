import { afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { nonce } from "../packages/core/security";
import type { Network, Checkpoint } from "../packages/providers/contract";
import type { Delivery } from "../packages/providers/delivery";
const original = globalThis.fetch;
const originalSend = S3Client.prototype.send;
afterEach(() => {
  globalThis.fetch = original;
  S3Client.prototype.send = originalSend;
});
export const token = nonce();
export const secret = nonce();
Object.assign(process.env, {
  APP_URL: "http://127.0.0.1:3410",
  TIKTOK_CLIENT_ID: "client",
  TIKTOK_CLIENT_SECRET: secret,
  FACEBOOK_CLIENT_ID: "client",
  FACEBOOK_CLIENT_SECRET: secret,
  INSTAGRAM_CLIENT_ID: "client",
  INSTAGRAM_CLIENT_SECRET: secret,
  YOUTUBE_CLIENT_ID: "client",
  YOUTUBE_CLIENT_SECRET: secret,
  LINKEDIN_CLIENT_ID: "client",
  LINKEDIN_CLIENT_SECRET: secret,
  S3_ACCESS_KEY: "example",
  S3_SECRET_KEY: nonce(),
  S3_BUCKET: "test-media",
  S3_REGION: "us-east-1",
  S3_ENDPOINT: "https://media.example.invalid",
  S3_PUBLIC_ENDPOINT: "https://media.example.invalid",
});
export function mock(responses: unknown[]) {
  const calls: { url: URL; options: RequestInit }[] = [];
  globalThis.fetch = async (input, options = {}) => {
    calls.push({ url: new URL(String(input)), options });
    const result = responses.shift();
    if (result instanceof Error) throw result;
    assert.notEqual(result, undefined);
    return result instanceof Response ? result : Response.json(result);
  };
  return calls;
}
export function task(network: Network, checkpoint?: Checkpoint): Delivery {
  const accountId = randomUUID(),
    id = randomUUID();
  const value: Delivery = {
    id: randomUUID(),
    accountId,
    postId: randomUUID(),
    workspaceId: randomUUID(),
    brandId: randomUUID(),
    network,
    remoteId: "account",
    grantId: randomUUID(),
    operation: checkpoint ? "poll" : "send",
    revision: 1,
    attempt: 1,
    polls: 0,
    simulated: false,
    behavior: "success",
    lease: randomUUID(),
    runAt: new Date(),
    scheduledAt: new Date(),
    checkpoint,
    creatorMode: "inbox",
    content: {
      title: "Title",
      text: "Caption",
      mediaIds: [id],
      targets: [{ accountId, privacy: "public" }],
    },
    media: [{ id, mime: "video/mp4", key: "test", size: 50000000, durationMs: 6000 }],
    async check() {},
    async save(next) {
      value.checkpoint = next;
    },
  };
  return value;
}
// Serve any stored object from memory. Adapters read files through the S3 client, not fetch.
export function storedFile(size: number) {
  const ranges: (string | undefined)[] = [];
  S3Client.prototype.send = async function (command: { input: { Range?: string } }) {
    const range = command.input.Range;
    ranges.push(range);
    const [start, end] = range ? range.replace("bytes=", "").split("-").map(Number) : [0, size - 1];
    const bytes = Buffer.alloc(end - start + 1, 7);
    const Body = Object.assign(Readable.from([bytes]), {
      transformToByteArray: async () => new Uint8Array(bytes),
    });
    return {
      Body,
      ContentLength: bytes.length,
      ContentRange: range ? `bytes ${start}-${end}/${size}` : undefined,
    };
  } as unknown as typeof originalSend;
  return ranges;
}
