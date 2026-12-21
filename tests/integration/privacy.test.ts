import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { operatorPolicy, acceptedCurrentPolicy } from "../../packages/core/policies";
import {
  startConnection,
  callback,
  selectConnection,
  providerScopes,
} from "../../packages/providers/accounts";
import { AppError, nonce } from "../../packages/core/security";
after(closeDb);

test("Google authorization waits for the owner's current installation policies", async (t) => {
  const env = { ...process.env };
  const context = await fixture();
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = env;
    await context.dispose();
  });
  const { brandId, actor } = context;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  Object.assign(process.env, {
    LIVE_PROVIDERS: "youtube",
    YOUTUBE_CLIENT_ID: "test",
    YOUTUBE_CLIENT_SECRET: "test",
    PRIVACY_URL: "https://studio.example.invalid/privacy",
    TERMS_URL: "https://studio.example.invalid/terms",
    POLICY_VERSION: "1",
  });
  const connect = (acceptedPolicy?: string) =>
    startConnection(actor, { brandId, network: "youtube", acceptedPolicy });
  const firstVersion = operatorPolicy().fingerprint!;
  await assert.rejects(connect(), (error: unknown) => {
    assert(error instanceof AppError);
    assert.equal(error.code, "policy_consent_required");
    assert.deepEqual(error.fields, operatorPolicy());
    return true;
  });
  await assert.rejects(connect("0".repeat(64)), /policy_consent_required/);
  assert.equal(await acceptedCurrentPolicy(pool(), actor.userId), false);
  let identity = "first";
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com")
      return Response.json({
        access_token: nonce(),
        refresh_token: nonce(),
        scope: providerScopes("youtube").join(" "),
      });
    assert.equal(url.hostname, "www.googleapis.com");
    return Response.json({
      items: [{ id: identity, snippet: { title: "Channel " + identity, customUrl: "@" + identity } }],
    });
  };
  const choose = async (version?: string) => {
    const url = new URL((await connect(version)).url);
    assert.equal(url.hostname, "accounts.google.com");
    assert.equal(url.searchParams.get("prompt"), "select_account consent");
    assert(!url.href.includes(firstVersion));
    const pending = await callback(
      actor,
      "youtube",
      new URLSearchParams({ state: url.searchParams.get("state")!, code: nonce() }),
    );
    return { brandId, pending, identity };
  };
  const first = await choose(firstVersion);
  await selectConnection(actor, first, true);
  process.env.POLICY_VERSION = "2";
  await assert.rejects(connect(firstVersion), /policy_consent_required/);
  await assert.rejects(connect(), /policy_consent_required/);
  identity = "second";
  const second = await choose(operatorPolicy().fingerprint);
  process.env.POLICY_VERSION = "3";
  await assert.rejects(selectConnection(actor, second, true), /policy_consent_required/);
  assert.equal(await acceptedCurrentPolicy(pool(), actor.userId), false);
  await selectConnection(actor, { ...second, acceptedPolicy: operatorPolicy().fingerprint }, true);
  assert.equal(await acceptedCurrentPolicy(pool(), actor.userId), true);
  assert.deepEqual(
    (
      await pool().query(
        "SELECT remote_id FROM social_accounts WHERE brand_id=$1 AND network='youtube' AND state='active' ORDER BY remote_id",
        [brandId],
      )
    ).rows,
    [{ remote_id: "first" }, { remote_id: "second" }],
  );
  process.env.PRIVACY_URL = "";
  await assert.rejects(connect(firstVersion), /operator_policies_required/);
});
