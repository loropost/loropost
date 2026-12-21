import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { closeDb, pool, first } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { syncOne } from "../../packages/core/analytics";
import { expireProviderData } from "../../packages/providers/tokens";
import { ProviderError } from "../../packages/providers/http";
import { Temporal } from "@js-temporal/polyfill";
after(closeDb);

async function channel() {
  const context = await fixture();
  const previous = { ...process.env };
  const { actor, brandId, workspaceId } = context;
  const accountId = await context.addAccount("success", "youtube");
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  await pool().query(
    `WITH added AS (INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes)
      VALUES ($1,$2,'youtube','channel','fixture','{}') RETURNING id)
    UPDATE social_accounts SET grant_id=(SELECT id FROM added),profile_checked_at=now() WHERE id=$3`,
    [workspaceId, brandId, accountId],
  );
  process.env.LIVE_PROVIDERS = "youtube";
  return {
    ...context,
    accountId,
    schedule: () =>
      pool().query("UPDATE social_accounts SET next_sync_at=now() WHERE id=$1", [accountId]),
    current: () => first(pool(), "SELECT * FROM social_accounts WHERE id=$1", [accountId]),
    dispose: async () => {
      process.env = previous;
      await context.dispose();
    },
    async delivered(remoteId: string, days: number) {
      const result = await execute(actor, "create_draft", {
        brandId,
        requestId: randomUUID(),
        content: { text: "Local copy", targets: [{ accountId }] },
      });
      await pool().query(
        `UPDATE post_targets SET state='published',published_at=now()-$2*interval '1 day',remote_id=$3,remote_url='https://example.invalid/item' WHERE post_id=$1`,
        [result.postId, days, remoteId],
      );
      return result.postId;
    },
  };
}

test("a concurrent sync request is preserved, and an obsolete claim cannot replace a new connection", async (t) => {
  const target = await channel();
  t.after(target.dispose);
  const { actor, accountId, brandId } = target;
  let nested = false;
  await syncOne(async () => {
    await execute(actor, "sync_account", { brandId, accountId, requestId: randomUUID() });
    nested = await syncOne(async () => ({ samples: [] }));
    return { samples: [{ metric: "views", value: 12 }] };
  });
  assert.equal(nested, false);
  assert.equal(
    await syncOne(async () => {
      // Reauthorization can replace credentials under the same grant ID.
      await pool().query(
        "UPDATE social_accounts SET sync_lease_id=NULL,sync_lease_until=NULL,next_sync_at=now(),sync_error=NULL WHERE id=$1",
        [accountId],
      );
      throw new ProviderError("reconnect");
    }),
    true,
  );
  const current = await target.current();
  assert.equal(current?.state, "active");
  assert.equal(current?.sync_error, null);
  await syncOne(async () => {
    await pool().query(
      "UPDATE social_accounts SET sync_lease_until=now()-interval '1 second' WHERE id=$1",
      [accountId],
    );
    await syncOne(async () => ({ samples: [{ metric: "views", value: 0 }] }));
    return { samples: [{ metric: "views", value: 88 }] };
  });
  const report = await execute(actor, "get_analytics", { brandId, accountId });
  assert.equal(report.items.length, 1);
  assert.equal(report.items[0].value, 0);
  await target.schedule();
  await syncOne(async () => {
    throw new ProviderError("rate_limited", 7200);
  });
  assert.equal((await target.current())?.sync_error, "rate_limited");
  await assert.rejects(
    execute(actor, "sync_account", { brandId, accountId, requestId: randomUUID() }),
    /rate_limited/,
  );
  assert.equal(await syncOne(async () => ({ samples: [] })), false);
});

test("YouTube checks age, receipt expiry and Pacific reporting days independently of delivery history", async (t) => {
  const target = await channel();
  t.after(target.dispose);
  const { actor, brandId, accountId } = target;
  const available = await target.delivered("available", 65);
  const expired = await target.delivered("expired", 32);
  const missing = await target.delivered("missing", 2);
  const recent = await target.delivered("recent", 0);
  const today = Temporal.Now.plainDateISO("America/Los_Angeles");
  const daily = Array.from({ length: 10 }, (_, i) => ({
    metric: "daily_views",
    period: today.subtract({ days: i }).toString(),
    timezone: "America/Los_Angeles",
    value: i,
  }));
  let requested: string[] = [];
  await syncOne(async (_account, posts) => {
    requested = posts;
    return {
      profileName: "Updated name",
      profileHandle: "@new-name",
      profileImage: Buffer.from("photo"),
      checkedVideos: { available: ["available"], missing: ["missing", "recent"] },
      samples: [
        ...daily,
        { remoteId: "available", metric: "views", value: 42 },
        { remoteId: "expired", metric: "views", value: 11 },
      ],
    };
  });
  assert.deepEqual(new Set(requested), new Set(["available", "expired", "missing", "recent"]));
  assert.equal((await target.current())?.name, "Updated name");
  const synced = await target.current();
  assert.equal(synced?.profile_handle, "@new-name");
  assert.equal(synced?.profile_image.toString(), "photo");
  const account = (await execute(actor, "list_accounts", { brandId })).items[0];
  assert(account.avatarVersion && account.handle === "@new-name");
  assert(!("profile_image" in account));
  await pool().query(
    "UPDATE social_accounts SET profile_image_at=now()-interval '30 days' WHERE id=$1",
    [accountId],
  );
  assert.equal((await execute(actor, "list_accounts", { brandId })).items[0].avatarVersion, null);
  const report = await execute(actor, "get_timeseries", {
    brandId,
    accountId,
    days: 7,
    metric: "daily_views",
  });
  assert.deepEqual(
    report.items.map((row: { value: number }) => row.value),
    [7, 6, 5, 4, 3, 2, 1],
  );
  const receipt = async (postId: string) =>
    (await execute(actor, "get_post_results", { brandId, postId })).targets[0];
  assert.equal((await receipt(missing)).remoteId, null);
  assert.equal((await receipt(recent)).remoteId, "recent");
  await pool().query(
    "UPDATE metric_samples SET collected_at=now()-interval '30 days' WHERE account_id=$1 AND remote_id='expired'",
    [accountId],
  );
  assert.equal((await receipt(expired)).metrics.length, 0);
  await expireProviderData();
  assert.equal((await target.current())?.profile_image, null);
  const preserved = await receipt(available);
  assert.equal(preserved.remoteId, "available");
  assert.equal(preserved.metrics[0].value, 42);
  const erased = await receipt(expired);
  assert.equal(erased.state, "published");
  assert.equal(erased.remoteId, null);
  assert.equal(erased.remoteUrl, null);
  assert.equal(
    (
      await pool().query(
        "SELECT remote_id FROM metric_samples WHERE account_id=$1 AND remote_id='expired'",
        [accountId],
      )
    ).rowCount,
    0,
  );
  await assert.rejects(execute(actor, "export_analytics", { brandId, accountId }), /export_restricted/);
});
