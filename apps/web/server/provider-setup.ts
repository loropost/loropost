import { z } from "zod";
import { network, type Network } from "@loro/contracts/index";
import { sharedMetaApp, facebookConfigId } from "@loro/core/meta-config";
import { acceptedCurrentPolicy, operatorPolicy } from "@loro/core/policies";
import { canConfigureProviders, selfHosted } from "@loro/core/deployment";
import { ensure, liveNetworks, lockGrant, origin, requireScope, type Actor } from "@loro/core/security";
import { storageEndpoint } from "@loro/core/storage-endpoint";
import { type Db, transaction } from "@loro/db/index";
import { directMode, providerScopes, redirectUri } from "@loro/providers/accounts";
import { instagramConfigId } from "@loro/providers/http";
import { instagramScopes } from "@loro/providers/instagram-login";

const bookmark = z.strictObject({ network, step: z.int().min(1).max(5) });
const request = z.union([z.strictObject({}), bookmark]);
type Worker = { networks: string[]; enabled: boolean };
type Progress = { network: Network; step: number };
type Connection = { network: Network; linked: number; reconnect: number };

// Return booleans only. Neither credential values nor parts of them belong in
// client responses. A successful provider authorization is the actual test.
function present(name: string) {
  const value = process.env[name];
  return (
    !!value?.trim() &&
    value === value.trim() &&
    !/^(?:<.+>|replace[_-]?me|change[_-]?me|your[_-].*)$/i.test(value)
  );
}
async function report(db: Db, actor: Actor) {
  const app = origin();
  const policy = operatorPolicy();
  const live = network.options.filter((value) => liveNetworks().includes(value));
  const workers = (
    await db.query<Worker>(
      `SELECT live_networks AS networks,delivery_enabled AS enabled
     FROM worker_heartbeats WHERE last_seen_at > now()-interval '45 seconds'`,
    )
  ).rows;
  const progress = (
    await db.query<Progress>(
      "SELECT network,step FROM provider_guide_progress WHERE workspace_id=$1 AND user_id=$2",
      [actor.workspaceId, actor.userId],
    )
  ).rows;
  const accounts = (
    await db.query<Connection>(
      `SELECT a.network,
     count(*) FILTER(WHERE a.state IN ('active','paused') AND g.revoked_at IS NULL AND g.id IS NOT NULL)::int AS linked,
     count(*) FILTER(WHERE a.state='reconnect' OR g.revoked_at IS NOT NULL)::int AS reconnect
     FROM social_accounts a JOIN brands b ON b.id=a.brand_id AND b.workspace_id=a.workspace_id
     LEFT JOIN oauth_grants g ON g.id=a.grant_id AND g.workspace_id=a.workspace_id AND g.brand_id=a.brand_id AND g.provider=a.network
     WHERE a.workspace_id=$1 AND NOT b.simulated AND a.state<>'disconnected' GROUP BY a.network`,
      [actor.workspaceId],
    )
  ).rows;
  const consent = await acceptedCurrentPolicy(db, actor.userId);
  const https = app.startsWith("https://");
  const storageHttps = storageEndpoint(true).publicOrigin.startsWith("https://");
  const items = network.options.map((provider) => {
    const shared = provider === "facebook" && sharedMetaApp();
    const name = shared ? "INSTAGRAM" : provider.toUpperCase();
    const clientId = present(name + "_CLIENT_ID");
    const clientSecret = present(name + "_CLIENT_SECRET");
    const configPresent =
      provider === "facebook"
        ? !!facebookConfigId()
        : provider === "instagram" && !!instagramConfigId();
    const unified = provider === "instagram" && (configPresent || (!clientId && !clientSecret));
    const sharedCallbacks =
      unified &&
      (!process.env.FACEBOOK_CLIENT_ID ||
        process.env.FACEBOOK_CLIENT_ID === process.env.INSTAGRAM_CLIENT_ID);
    const enabled = live.includes(provider);
    const matches = workers.filter((worker) => worker.networks.includes(provider));
    const link = accounts.find((a) => a.network === provider);
    return {
      network: provider,
      step: progress.find((item) => item.network === provider)?.step ?? 0,
      callback: redirectUri(provider),
      webhook:
        provider === "youtube" || provider === "linkedin"
          ? null
          : app + "/api/webhooks/" + (sharedCallbacks ? "facebook" : provider),
      scopes: unified ? instagramScopes() : providerScopes(provider),
      unified,
      configPresent,
      shared,
      enabled,
      clientId,
      clientSecret,
      authorizedCount: link?.linked ?? 0,
      reconnectCount: link?.reconnect ?? 0,
      workerReady: workers.length > 0 && matches.length === workers.length,
      deliveryEnabled: matches.some((worker) => worker.enabled),
      needsConsent:
        provider === "youtube" &&
        enabled &&
        clientId &&
        clientSecret &&
        !!policy.fingerprint &&
        !consent,
      canAuthorize:
        enabled &&
        clientId &&
        clientSecret &&
        (https || provider === "youtube") &&
        (provider !== "youtube" || consent),
    };
  });
  return {
    app,
    https,
    storageHttps,
    live,
    items,
    policy: {
      privacy: policy.privacy ?? null,
      terms: policy.terms ?? null,
      deletion: policy.deletion ?? null,
      consent,
    },
    railway: !!process.env.RAILWAY_PROJECT_ID,
    directPost: directMode(),
    youtubeNative: process.env.YOUTUBE_NATIVE_SCHEDULE === "true",
    workerOnline: workers.length > 0,
  };
}

export type SetupReport = Awaited<ReturnType<typeof report>>;
export type NetworkSetup = SetupReport["items"][number];
export async function providerSetup(actor: Actor, input: unknown) {
  ensure(selfHosted());
  requireScope(actor, "admin");
  const parsed = request.parse(input);
  return transaction(async (db) => {
    await lockGrant(db, actor);
    ensure(await canConfigureProviders(db, actor), "forbidden", 403);
    if ("network" in parsed) {
      await db.query(
        `INSERT INTO provider_guide_progress(workspace_id,user_id,network,step)
       VALUES($1,$2,$3,$4) ON CONFLICT (workspace_id,user_id,network)
       DO UPDATE SET step=excluded.step WHERE provider_guide_progress.step<>excluded.step`,
        [actor.workspaceId, actor.userId, parsed.network, parsed.step],
      );
      return { ok: true };
    }
    return report(db, actor);
  });
}
