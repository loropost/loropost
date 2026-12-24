import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { nonce, grant, authenticate } from "../../packages/core/security";
import { canConfigureProviders } from "../../packages/core/deployment";
import { operatorPolicy, recordAcceptance } from "../../packages/core/policies";
import { redirectUri, providerScopes } from "../../packages/providers/accounts";
import { providerSetup } from "../../apps/web/server/provider-setup";

after(closeDb);

test("only the unscoped installation owner can bookmark guides, and managed deployments never serve them", async (t) => {
  const db = pool();
  const primary = await fixture(),
    other = await fixture();
  const { actor } = primary;
  const previous = process.env;
  process.env = { ...previous };
  t.after(async () => {
    process.env = previous;
    await db.query("DELETE FROM installation WHERE owner_id=$1", [actor.userId]);
    await primary.dispose();
    await other.dispose();
  });
  await assert.rejects(providerSetup(actor, {}), /forbidden/);
  await db.query("INSERT INTO installation(owner_id) VALUES($1)", [actor.userId]);
  const key = await grant(db, actor, {
    kind: "token",
    label: "Owner API",
    scopes: ["read"],
    audience: "api",
    seconds: 3600,
  });
  const machine = await authenticate(key.token, "api");
  for (const unauthorized of [
    other.actor,
    machine,
    { ...actor, role: "viewer" },
    { ...actor, scopes: [] },
  ]) {
    assert.equal(await canConfigureProviders(db, unauthorized), false);
    await assert.rejects(providerSetup(unauthorized, {}), /forbidden/);
  }
  assert.equal(await canConfigureProviders(db, { ...actor, brandId: primary.brandId }), false);
  for (const value of ["cloud", "SELF-HOSTED", "wrong", ""]) {
    process.env.DEPLOYMENT_MODE = value;
    assert.equal(await canConfigureProviders(db, actor), false);
    await assert.rejects(providerSetup(actor, {}), /not_found/);
    await assert.rejects(providerSetup(actor, { network: "instagram", step: 3 }), /not_found/);
  }
  delete process.env.DEPLOYMENT_MODE;
  assert.equal(await canConfigureProviders(db, actor), true);
  await assert.rejects(providerSetup(actor, { network: "instagram", step: 4, clientSecret: nonce() }));
  await assert.rejects(providerSetup(actor, { network: "other", step: 1 }));
  for (const step of [0, -1, 6, 2.2, "5"])
    await assert.rejects(providerSetup(actor, { network: "instagram", step }));
  for (const step of [2, 3, 5]) await providerSetup(actor, { network: "instagram", step });
  await providerSetup(actor, { network: "tiktok", step: 2 });
  const snapshot = await providerSetup(actor, {});
  assert("items" in snapshot);
  assert.deepEqual(
    snapshot.items.map((v) => v.step),
    [5, 0, 0, 2, 0],
  );
  assert(snapshot.items.every((item) => !item.authorizedCount && !item.canAuthorize));
  await db.query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [actor.grantId]);
  await assert.rejects(providerSetup(actor, { network: "facebook", step: 4 }), /unauthorized/);
});

test("setup diagnostics share OAuth settings, redact credentials and separate Web, worker, consent and real grants", async (t) => {
  const db = pool();
  const example = await fixture();
  const { actor, brandId, workspaceId } = example;
  const accountId = await example.addAccount();
  const heartbeat = randomUUID();
  const previous = process.env;
  const id = nonce(),
    value = nonce();
  process.env = {
    ...previous,
    APP_URL: "https://studio.example.invalid",
    LIVE_PROVIDERS: "instagram,youtube",
    INSTAGRAM_CLIENT_ID: id,
    INSTAGRAM_CLIENT_SECRET: value,
    YOUTUBE_CLIENT_ID: id,
    YOUTUBE_CLIENT_SECRET: value,
    TIKTOK_MODE: "direct",
    YOUTUBE_NATIVE_SCHEDULE: "true",
    PRIVACY_URL: "https://example.invalid/privacy",
    TERMS_URL: "https://example.invalid/terms",
  };
  t.after(async () => {
    process.env = previous;
    await db.query("DELETE FROM worker_heartbeats WHERE id=$1", [heartbeat]);
    await db.query("DELETE FROM installation WHERE owner_id=$1", [actor.userId]);
    await example.dispose();
  });
  await db.query("INSERT INTO installation(owner_id) VALUES($1)", [actor.userId]);
  const status = async () => {
    const result = await providerSetup(actor, {});
    assert("items" in result);
    const payload = JSON.stringify(result);
    for (const secret of [
      value,
      id,
      process.env.TOKEN_KEYS!,
      process.env.DATABASE_URL!,
      process.env.S3_SECRET_KEY!,
    ])
      assert(!payload.includes(secret));
    for (const item of result.items) {
      assert.equal(item.callback, redirectUri(item.network));
      assert.deepEqual(item.scopes, providerScopes(item.network));
    }
    return result.items;
  };
  const [insta, fb, yt, tt] = await status();
  assert.equal(insta.canAuthorize, true);
  assert.equal(insta.workerReady, false);
  assert.equal(insta.authorizedCount, 0);
  assert.equal(insta.webhook, "https://studio.example.invalid/api/webhooks/instagram");
  assert.equal(insta.unified, false);
  process.env.INSTAGRAM_CONFIG_ID = "456780123456";
  const [unified] = await status();
  assert.equal(unified.unified, true);
  assert.equal(unified.configPresent, true);
  assert.equal(unified.webhook, "https://studio.example.invalid/api/webhooks/facebook");
  assert(!JSON.stringify(unified).includes(process.env.INSTAGRAM_CONFIG_ID));
  assert.deepEqual(unified.scopes, [
    "instagram_basic",
    "instagram_content_publish",
    "instagram_manage_insights",
  ]);
  process.env.FACEBOOK_CONFIG_ID = "7890123456";
  process.env.FACEBOOK_USE_INSTAGRAM_APP = "true";
  const [, pages] = await status();
  assert(pages.clientId && pages.clientSecret && pages.configPresent && pages.shared);
  assert(!JSON.stringify(pages).includes(process.env.FACEBOOK_CONFIG_ID));
  assert.equal(pages.webhook, unified.webhook);
  delete process.env.FACEBOOK_CONFIG_ID;
  delete process.env.FACEBOOK_USE_INSTAGRAM_APP;
  delete process.env.INSTAGRAM_CONFIG_ID;
  assert(!fb.enabled && !fb.clientSecret);
  assert(!yt.canAuthorize && yt.scopes.some((s) => s.endsWith("youtube.force-ssl")));
  assert(yt.needsConsent);
  assert.equal(yt.webhook, null);
  assert(tt.scopes.includes("video.publish"));
  await recordAcceptance(db, actor.userId, operatorPolicy().fingerprint);
  await db.query(
    "INSERT INTO worker_heartbeats(id,last_seen_at,version,delivery_enabled,live_networks) VALUES($1,now(),'test',false,'{instagram}')",
    [heartbeat],
  );
  const middle = await status();
  assert(middle[0].workerReady && !middle[0].deliveryEnabled);
  assert(middle[2].canAuthorize && !middle[2].workerReady);
  assert(!middle[2].needsConsent);
  await db.query("UPDATE worker_heartbeats SET last_seen_at=now()-interval '2 minutes' WHERE id=$1", [
    heartbeat,
  ]);
  await db.query(
    `WITH connected AS (INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes) VALUES($1,$2,'instagram','test',$3,'{}') RETURNING id)
 UPDATE social_accounts SET grant_id=connected.id FROM connected WHERE social_accounts.id=$4`,
    [workspaceId, brandId, value, accountId],
  );
  assert.equal((await status())[0].authorizedCount, 0);
  await db.query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  const linked = (await status())[0];
  assert.equal(linked.authorizedCount, 1);
  assert.equal(linked.workerReady, false);
  await db.query("UPDATE social_accounts SET state='reconnect' WHERE id=$1", [accountId]);
  const failed = (await status())[0];
  assert.equal(failed.authorizedCount, 0);
  assert.equal(failed.reconnectCount, 1);
  process.env.INSTAGRAM_CLIENT_SECRET = "<replace-me>";
  assert.equal((await status())[0].canAuthorize, false);
});
