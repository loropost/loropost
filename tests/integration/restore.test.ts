import pg from "pg";
import { verifyPassword } from "../../packages/core/security";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fixture } from "./fixture";
import { execute } from "../../packages/core/operations";
import { pool, closeDb } from "../../packages/db/index";
import { removeObject } from "../../packages/core/storage";
import { backup, restore } from "../../scripts/recovery/database";
import { openArchive } from "../../scripts/recovery/archive";
after(closeDb);
test("encrypted PostgreSQL and object recovery is isolated, paused and respects later erasure", async (t) => {
  const context = await fixture();
  const { actor, workspaceId } = context;
  await mkdir(".local", { mode: 0o700, recursive: true });
  const root = await mkdtemp(".local/drill-");
  t.after(async () => {
    const items = await pool().query("SELECT object_key FROM media_assets WHERE workspace_id=$1", [
      workspaceId,
    ]);
    for (const row of items.rows) await removeObject(row.object_key);
    await pool().query("DELETE FROM installation WHERE owner_id=$1", [actor.userId]);
    await context.dispose();
    await rm(root, { force: true, recursive: true });
  });
  await pool().query("INSERT INTO installation(owner_id) VALUES($1)", [actor.userId]);
  await pool().query(
    "INSERT INTO authenticators(user_id,secret,last_counter,recovery_hashes) VALUES($1,'disabled',1,'{}')",
    [actor.userId],
  );
  await execute(actor, "create_brand", {
    name: "Archive example",
    requestId: randomUUID(),
    timezone: "UTC",
    simulated: true,
    examples: true,
  });
  const items = await pool().query(
    "SELECT id,object_key FROM media_assets WHERE workspace_id=$1 ORDER BY id",
    [workspaceId],
  );
  assert.equal(items.rows.length, 6);
  const accountId = await context.addAccount("success", "facebook");
  const pending = await execute(actor, "create_draft", {
    brandId: context.brandId,
    requestId: randomUUID(),
    content: { text: "Erased after the snapshot", targets: [{ accountId }] },
  });
  const automation = { brandId: context.brandId, requestId: randomUUID(), timezone: "UTC" };
  const repeated = await execute(actor, "create_draft", {
    brandId: context.brandId,
    requestId: randomUUID(),
    content: { text: "Every Monday", targets: [{ accountId }] },
  });
  await execute(actor, "save_recurrence", {
    ...automation,
    postId: repeated.postId,
    revision: 1,
    days: [1],
    time: "09:00",
  });
  await execute(actor, "save_feed", {
    brandId: context.brandId,
    requestId: randomUUID(),
    name: "Blog",
    url: "https://blog.loropost.com/feed.xml",
    accountIds: [accountId],
  });
  await execute(actor, "create_webhook", {
    brandId: context.brandId,
    name: "Team",
    url: "https://hooks.loropost.com/team",
    events: ["delivery.uncertain"],
  });
  await pool().query("UPDATE rss_feeds SET checked_at=now(),etag='v' WHERE workspace_id=$1", [
    workspaceId,
  ]);
  // An interrupted delivery becomes uncertain in the copy. Nobody should be told about it.
  await pool().query("UPDATE post_targets SET state='processing' WHERE post_id=$1", [repeated.postId]);
  const key = randomBytes(32);
  const { archive, objects } = await backup(root, key);
  assert.equal(objects, 6);
  await execute(actor, "delete_draft", {
    brandId: context.brandId,
    postId: pending.postId,
    revision: 1,
    requestId: randomUUID(),
  });
  const options = { verifyOnly: true, workingDirectory: root, excludedIds: [items.rows[0].id] };
  await assert.rejects(restore(archive, randomBytes(32), options));
  await pool().query("UPDATE media_assets SET status='deleted' WHERE id=$1", [items.rows[1].id]);
  const result = await restore(archive, key, options);
  assert.deepEqual(result, {
    database: undefined,
    passwordFile: undefined,
    restored: 4,
    excluded: 2,
    verifiedObjects: 4,
    posts: 21,
    active: 0,
    pending: 0,
    credentials: 0,
    approvals: 0,
    access: 0,
  });
  const retained = await restore(archive, key, { ...options, verifyOnly: false });
  assert(retained.database && /^loropost_recovery_[a-f0-9]{16}$/.test(retained.database));
  const recoveredUrl = new URL(process.env.DATABASE_URL!);
  recoveredUrl.pathname = "/" + retained.database;
  const recovered = new pg.Client({ connectionString: recoveredUrl.href });
  await recovered.connect();
  try {
    assert.equal(
      (await recovered.query("SELECT 1 FROM erased_posts WHERE id=$1", [pending.postId])).rowCount,
      1,
    );
    assert.equal(
      (await recovered.query("SELECT 1 FROM post_revisions WHERE post_id=$1", [pending.postId]))
        .rowCount,
      0,
    );
    assert.equal((await recovered.query("SELECT user_id FROM authenticators")).rowCount, 0);
    const automated = await recovered.query(
      `SELECT (SELECT state FROM recurrences) AS series,(SELECT next_at FROM recurrences) AS next,
        (SELECT state FROM rss_feeds) AS feed,(SELECT checked_at FROM rss_feeds) AS checked,(SELECT count(*)::int FROM webhooks) AS webhooks,
        (SELECT count(*)::int FROM alerts) AS alerts`,
    );
    assert.deepEqual(automated.rows[0], {
      series: "paused",
      next: null,
      feed: "paused",
      checked: null,
      webhooks: 0,
      alerts: 0,
    });
    const owner = await recovered.query("SELECT password_hash FROM users WHERE id=$1", [actor.userId]);
    const password = (await readFile(retained.passwordFile!, "utf8")).trim();
    assert(await verifyPassword(password, owner.rows[0].password_hash));
    const recreated = await recovered.query("SELECT object_key FROM media_assets WHERE status='ready'");
    for (const row of recreated.rows) {
      assert(!items.rows.some((item) => item.object_key === row.object_key));
      await removeObject(row.object_key);
    }
  } finally {
    await recovered.end();
    await pool().query("DROP DATABASE " + retained.database);
  }
  const source = await pool().query(
    "SELECT count(*)::int AS remaining FROM post_targets WHERE workspace_id=$1 AND state='queued'",
    [workspaceId],
  );
  assert.equal(source.rows[0].remaining, 16);
  const index = await openArchive(archive, key);
  const file = join(archive, index.database.file),
    buffer = await readFile(file);
  buffer[0] ^= 1;
  await writeFile(file, buffer);
  await assert.rejects(restore(archive, key, options));
});
