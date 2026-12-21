import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { operatorPolicy, recordAcceptance } from "../../packages/core/policies";
import { startConnection } from "../../packages/providers/accounts";
after(closeDb);

test("Google authorization waits for the owner's current installation policies", async (t) => {
  const env = { ...process.env };
  const context = await fixture();
  t.after(async () => {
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
  const connect = () => startConnection(actor, { brandId, network: "youtube" });
  await assert.rejects(connect(), /operator_policies_required/);
  await recordAcceptance(pool(), actor.userId, operatorPolicy().fingerprint);
  const login = await connect();
  assert.equal(new URL(login.url).hostname, "accounts.google.com");
  process.env.POLICY_VERSION = "2";
  await assert.rejects(connect(), /operator_policies_required/);
});
