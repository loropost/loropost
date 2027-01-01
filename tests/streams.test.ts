import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Readable } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { getObject, mediaStream, objectBody } from "../packages/core/storage";
import { parse, remote } from "../packages/providers/http";
import { S3Client } from "@aws-sdk/client-s3";
import { readAll, streamRange } from "../packages/providers/assets";
import type { Delivery, DeliveryMedia } from "../packages/providers/delivery";

function source() {
  let chunks = 0;
  const stream = new Readable({
    highWaterMark: 65536,
    read() {
      this.push(++chunks > 64 ? null : Buffer.alloc(65536));
    },
  });
  return { stream, count: () => chunks };
}

test("a slow consumer keeps bounded S3 buffers and cancellation closes the source", async () => {
  const { stream, count } = source();
  const body = mediaStream(stream);
  await setImmediate();
  assert(count() > 0 && count() <= 5, "producer read ahead of backpressure");
  await body.cancel();
  assert(stream.destroyed);
  const controller = new AbortController();
  const second = source().stream;
  const signalBody = mediaStream(second, controller.signal);
  controller.abort();
  await signalBody.cancel().catch(() => {});
  assert(second.destroyed);
  const third = source().stream;
  assert.throws(() => mediaStream(third, controller.signal));
  assert(third.destroyed);
});

test("an invalid S3 range or content length closes the unused response", () => {
  for (const [size, range] of [
    [4, "bytes 0-3/14"],
    [5, "bytes 4-8/14"],
    [4, undefined],
    [4, "bytes 4-7/7"],
  ] as const) {
    const { stream } = source();
    const response = { Body: stream, ContentLength: size, ContentRange: range } as Awaited<
      ReturnType<typeof getObject>
    >;
    assert.throws(() => objectBody(response, 4, "media_not_ready", "bytes 4-7/14"), /media_not_ready/);
    assert(stream.destroyed);
  }
});

test("provider success, invalid JSON and oversized responses release their readers", async () => {
  for (const payload of ["{}", "!", "x".repeat(2000001)]) {
    const response = new Response(payload);
    if (payload === "{}") await parse(response);
    else await assert.rejects(parse(response), /invalid_response/);
    assert.equal(response.body?.locked, false);
  }
});

test("a refused network request never leaves an unread upload running", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline");
  });
  for (const url of ["https://example.invalid", "https://www.linkedin.com/dms-uploads/1"]) {
    const { stream } = source();
    await assert.rejects(remote(url, { method: "PUT", body: mediaStream(stream) }));
    assert(stream.destroyed);
  }
});

function useMockStorage(t: TestContext) {
  const before = process.env;
  t.after(() => {
    process.env = before;
  });
  process.env = {
    ...before,
    S3_ENDPOINT: "https://localhost",
    S3_REGION: "auto",
    S3_ACCESS_KEY: "example",
    S3_SECRET_KEY: "example",
    S3_BUCKET: "example",
  };
}

test("multipart covers reject overlong and truncated streams and stop after the first oversized chunk", async (t) => {
  useMockStorage(t);
  const { stream, count } = source();
  const short = Readable.from([Buffer.alloc(1)]);
  const exact = Readable.from([Buffer.alloc(1), Buffer.alloc(3)]);
  const streams = [stream, short, exact];
  t.mock.method(S3Client.prototype, "send", async () => ({ Body: streams.shift(), ContentLength: 4 }));
  await assert.rejects(readAll("oversized", 4), /media_not_ready/);
  assert(stream.destroyed && count() <= 3);
  await assert.rejects(readAll("short", 4), /media_not_ready/);
  assert(short.destroyed);
  assert.deepEqual(await readAll("valid", 4), new Uint8Array(4));
  assert(exact.destroyed);
});

test("a delivery losing its lease during storage I/O stops and closes the stream before transport", async (t) => {
  useMockStorage(t);
  const { stream } = source();
  let opened = false,
    checked = false;
  t.mock.method(S3Client.prototype, "send", async () => {
    opened = true;
    return { Body: stream, ContentLength: 4, ContentRange: "bytes 4-7/14" };
  });
  const task = {
    check: async () => {
      checked = opened;
      throw new Error("lease_lost");
    },
  } as unknown as Delivery;
  await assert.rejects(
    streamRange(task, { key: "video", size: 14 } as DeliveryMedia, 4, 7),
    /lease_lost/,
  );
  assert(checked && stream.destroyed);
});

test("early rejections release the input and preserve the size error when cancellation fails", async () => {
  const { readBody } = await import("../apps/web/server/http");
  for (const declared of ["100", null]) {
    let cancelled = false;
    const source = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.alloc(100));
      },
      cancel() {
        cancelled = true;
        throw new Error("already disconnected");
      },
    });
    const reply = new Response(source, { headers: declared ? { "Content-Length": declared } : {} });
    await assert.rejects(readBody(reply, 10), /body_too_large/);
    assert.equal(cancelled, true);
    assert.equal(source.locked, false);
  }
});
test("assistant metadata requests share only in-flight work and discard invalid bodies", async (t) => {
  const { verifyAssistant } = await import("../apps/web/server/assistant-oauth");
  const { assistants } = await import("../apps/web/assistants");
  const real = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  let fetched = 0,
    discarded = 0;
  globalThis.fetch = async () => {
    fetched++;
    return new Response(
      new ReadableStream({
        cancel() {
          discarded++;
        },
      }),
      { status: 500 },
    );
  };
  const attempts = await Promise.allSettled([verifyAssistant("chatgpt"), verifyAssistant("chatgpt")]);
  assert(attempts.every((r) => r.status === "rejected"));
  assert.equal(fetched, 1);
  assert.equal(discarded, 1);
  globalThis.fetch = async () => {
    fetched++;
    return Response.json(
      {
        client_id: assistants.chatgpt.clientId,
        client_name: "ChatGPT",
        redirect_uris: [assistants.chatgpt.redirect],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  };
  await verifyAssistant("chatgpt");
  await verifyAssistant("chatgpt");
  assert.equal(fetched, 3);
});
test("missing and oversized provider photos are discarded without holding readers", async (t) => {
  const { thumbnail } = await import("../packages/providers/profile");
  const real = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = real;
  });
  for (const size of [10, 10000000]) {
    const response = new Response("invalid", {
      headers: { "Content-Length": String(size), "Content-Type": "image/png" },
    });
    globalThis.fetch = async () => response;
    assert.equal(await thumbnail("youtube", "https://yt3.ggpht.com/a"), undefined);
    assert.equal(response.body?.locked, false);
    assert.equal(response.bodyUsed, true);
  }
});
