import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import {
  createClient,
  operations,
  recoveryActions,
  LoroPostError,
  type Requests,
  type Results,
} from "../clients/sdk/index.mjs";
import { permissions, type Operation } from "../packages/contracts/index";
import { recoveryActions as serverActions } from "../packages/contracts/recovery";
import type { z } from "zod";
import type { schemas } from "../packages/contracts/index";
const token = "lp_" + randomBytes(32).toString("base64url");
const config = {
  baseUrl: "https://studio.example.org",
  token,
  storageOrigin: "https://storage.example.org",
};
const input = {
  brandId: randomUUID(),
  name: "clip.mp4",
  file: new Blob([new Uint8Array(32)], { type: "video/mp4" }),
  requestId: randomUUID(),
};
type Public = { [K in Operation]: (typeof permissions)[K] extends "admin" ? never : K }[Operation];
type Assert<T extends true> = T;
type CheckRequests = Assert<
  keyof Requests extends Public ? (Public extends keyof Requests ? true : false) : false
>;
type CheckResults = Assert<
  keyof Results extends Public ? (Public extends keyof Results ? true : false) : false
>;
type CheckParameters = Assert<
  { [K in Public]: Requests[K] extends z.input<(typeof schemas)[K]> ? true : false }[Public]
>;

test("the independent SDK exposes the same public operations and compatible request types", () => {
  const types: [CheckRequests, CheckResults, CheckParameters] = [true, true, true];
  assert.ok(types.every(Boolean));
  const expected = Object.keys(permissions).filter(
    (name) => permissions[name as Operation] !== "admin",
  );
  assert.deepEqual([...operations].sort(), expected.sort());
  assert.deepEqual(recoveryActions, serverActions);
});
test("the SDK sends bearer credentials only to the API and raw file bytes only to pinned storage", async (t) => {
  const client = createClient(config);
  const mediaId = randomUUID();
  const requests: { url: string; init: RequestInit }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
    requests.push({ url: String(url), init });
    if (requests.length === 1)
      return Response.json({
        mediaId,
        url: config.storageOrigin + "/incoming/file?signature=temporary",
        headers: { "Content-Type": "video/mp4", Authorization: "untrusted" },
      });
    if (requests.length === 2) return new Response(null, { status: 204 });
    return Response.json({ mediaId, status: "verifying" });
  });
  const result = await client.upload(input);
  assert.equal(result.mediaId, mediaId);
  assert.equal(requests.length, 3);
  assert.deepEqual(
    requests.map((r) => r.init.method),
    ["POST", "PUT", "POST"],
  );
  for (const [index, request] of requests.entries()) {
    assert.equal(request.init.credentials, "omit");
    assert.equal(request.init.redirect, "error");
    if (index === 1) {
      assert.deepEqual(request.init.headers, { "Content-Type": "video/mp4" });
      assert.equal(request.init.body, input.file);
    } else {
      assert.equal(new URL(request.url).origin, config.baseUrl);
      assert.equal(new Headers(request.init.headers).get("Authorization"), "Bearer " + token);
    }
  }
  assert.equal(JSON.parse(requests[2].init.body as string).requestId, input.requestId + ":complete");
  assert.equal(JSON.stringify(client), "{}");
});
test("the SDK rejects untrusted origins, admin operations, malformed keys and upload destinations", async (t) => {
  for (const baseUrl of [
    "http://studio.example.org",
    "https://studio.example.org/api/",
    "https://user@studio.example.org",
    "data:,",
    "https://studio.example.org?x=3",
  ])
    assert.throws(() => createClient({ ...config, baseUrl }), { code: "invalid_origin" });
  assert.throws(() => createClient({ ...config, token: "" }), { code: "invalid_token" });
  const client = createClient(config);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({
      mediaId: randomUUID(),
      url: "https://another.example.org/incoming?signature=private",
      headers: { "Content-Type": "video/mp4" },
    });
  });
  await assert.rejects(client.call("create_access" as "list_brands", {}), {
    code: "invalid_operation",
  });
  await assert.rejects(createClient({ ...config, storageOrigin: undefined }).upload(input), {
    code: "storage_origin_required",
  });
  await assert.rejects(client.upload(input), { code: "invalid_upload_destination" });
  assert.equal(calls, 1);
});
test("SDK errors contain safe codes and retry delays with no automatic retries", async (t) => {
  let calls = 0;
  const client = createClient(config);
  t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1)
      return Response.json(
        { error: "rate_limited", fields: { token }, nextAction: "retry_later" },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    throw new Error("transport details " + token);
  });
  await assert.rejects(client.call("list_brands", {}), {
    status: 429,
    code: "rate_limited",
    retryAfterSeconds: 60,
    nextAction: "retry_later",
  });
  assert.equal(
    new LoroPostError("unknown", 400, undefined, token as "check_upload").nextAction,
    undefined,
  );
  await assert.rejects(
    client.call("list_brands", {}),
    (error) =>
      error instanceof LoroPostError &&
      error.code === "transport_error" &&
      !JSON.stringify(error).includes(token),
  );
  assert.equal(calls, 2);
});
