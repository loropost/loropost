import { test } from "node:test";
import assert from "node:assert/strict";
import { storageEndpoint } from "../packages/core/storage-endpoint";
import { readUrl } from "../packages/core/storage";
import { nonce } from "../packages/core/security";

test("presigned reads and browser policy share the exact origin for path and virtual-hosted buckets", async (t) => {
  const old = { ...process.env };
  t.after(() => {
    process.env = old;
  });
  Object.assign(process.env, {
    S3_ACCESS_KEY: "example",
    S3_SECRET_KEY: nonce(),
    S3_BUCKET: "palm-media-12345",
    S3_ENDPOINT: "https://storage.example.invalid",
    S3_PUBLIC_ENDPOINT: "https://storage.example.invalid",
    S3_REGION: "auto",
    S3_FORCE_PATH_STYLE: "true",
  });
  for (const mode of ["true", "false"]) {
    process.env.S3_FORCE_PATH_STYLE = mode;
    const signed = new URL(await readUrl("verified/temporary"));
    assert.equal(signed.origin, storageEndpoint(true).publicOrigin);
    assert.equal(
      signed.hostname,
      mode === "true" ? "storage.example.invalid" : "palm-media-12345.storage.example.invalid",
    );
    assert.equal(
      signed.pathname,
      mode === "true" ? "/palm-media-12345/verified/temporary" : "/verified/temporary",
    );
    assert(signed.searchParams.has("X-Amz-Signature"));
  }
  for (const invalid of [
    "http://somewhere.invalid",
    "https://name@somewhere.invalid",
    "https://storage.example.invalid/path",
    "https://palm-media-12345.storage.example.invalid",
  ]) {
    process.env.S3_PUBLIC_ENDPOINT = invalid;
    assert.throws(() => storageEndpoint(true));
  }
});
