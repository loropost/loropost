import { test } from "node:test";
import assert from "node:assert/strict";
import { publicLink, operatorPolicy } from "../packages/core/policies";

test("operator links use HTTPS and policy decisions are versioned", (t) => {
  const old = { ...process.env };
  t.after(() => {
    process.env = old;
  });
  for (const value of [
    "javascript:alert(1)",
    "data:,hello",
    "http://example.invalid",
    "https://u:password@example.invalid/terms",
    "https://example.invalid/privacy?secret=hidden",
    "/privacy",
  ])
    assert.equal(publicLink(value), undefined);
  Object.assign(process.env, {
    PRIVACY_URL: "https://studio.example.invalid/privacy",
    TERMS_URL: "https://studio.example.invalid/terms",
    POLICY_VERSION: "a",
    LIVE_PROVIDERS: "",
  });
  const first = operatorPolicy();
  assert.equal(first.privacy, "https://studio.example.invalid/privacy");
  assert.equal(first.fingerprint?.length, 64);
  process.env.POLICY_VERSION = "b";
  const next = operatorPolicy();
  assert.notEqual(next.fingerprint, first.fingerprint);
  process.env.LIVE_PROVIDERS = "youtube";
  assert.notEqual(operatorPolicy().fingerprint, next.fingerprint);
  process.env.PRIVACY_URL = "";
  assert.equal(operatorPolicy().fingerprint, undefined);
});
