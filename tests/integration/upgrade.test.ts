import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { closeDb, first, transaction } from "../../packages/db/index";
import { localOnly } from "./fixture";

localOnly();
after(closeDb);

test("upgrading a populated 029 database keeps existing accounts, charges, and explicit pauses", async () => {
  const folder = new URL("../../packages/db/migrations/", import.meta.url);
  const files = (await readdir(folder)).filter((f) => f.endsWith(".sql")).sort();
  const rollback = new Error("Discard the isolated upgrade schema");
  await assert.rejects(
    transaction(async (db) => {
      await db.query("CREATE SCHEMA upgrade_fixture");
      await db.query("SET LOCAL search_path TO upgrade_fixture,pg_catalog");
      const apply = async (name: string) => db.query(await readFile(new URL(name, folder), "utf8"));
      for (const name of files.filter((f) => f < "030")) await apply(name);
      await db.query(`
    INSERT INTO cloud_installation(singleton) VALUES(true);
    INSERT INTO workspaces(name,paused) VALUES('Existing team',true);
    INSERT INTO cloud_workspaces(workspace_id,status,paid_until,customer_id,subscription_id)
      SELECT id,'active',now()+interval '2 days','old_customer','old_subscription' FROM workspaces;
    INSERT INTO brands(workspace_id,name,timezone,simulated) SELECT id,'Brand','UTC',false FROM workspaces;
    INSERT INTO social_accounts(workspace_id,brand_id,network,remote_id,name,state)
      SELECT workspace_id,id,'tiktok','existing','Profile','paused' FROM brands;
    INSERT INTO webhooks(workspace_id,brand_id,name,format,language,host,endpoint,events)
      SELECT workspace_id,id,'Hook','json','es','example.invalid','fixture',ARRAY['delivery.failed'] FROM brands;
    INSERT INTO worker_heartbeats(id,last_seen_at,version,live_networks)
      VALUES (gen_random_uuid(),now(),'old',ARRAY['tiktok']);
    INSERT INTO cloud_mail(id,purpose,message,attempts,expires_at)
      VALUES (gen_random_uuid(),'withdrawal','fixture',1,now()+interval '4 days'),
             (gen_random_uuid(),'signin','fixture',0,now()+interval '8 minutes');
    WITH sample AS (
      SELECT gen_random_uuid() AS id,workspace_id,b.id AS brand_id,prefix,status FROM brands b CROSS JOIN
      (VALUES('incoming','deleted'),('incoming','deleting'),('verified','deleted'),('incoming','verifying'),('verified','ready')) AS files(prefix,status)
    ) INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,mime,size_bytes,status)
    SELECT id,workspace_id,brand_id,'asset',prefix||'/'||workspace_id||'/'||id,'image/jpeg',101,status FROM sample;
    INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes)
      SELECT workspace_id,id,current_date,'upload',size_bytes FROM media_assets;
    `);
      for (const name of files.filter((f) => f >= "030")) await apply(name);
      const state = await first(
        db,
        `SELECT
      (SELECT count(*)::int FROM cloud_usage) AS retained,
      (SELECT count(*)::int FROM media_assets) AS assets,
      (SELECT paused AND c.status='active' AND c.subscription_id='old_subscription'
       FROM workspaces w JOIN cloud_workspaces c ON w.id=c.workspace_id) AS billing,
      (SELECT state='paused' AND remote_id='existing' AND authorization_version=0 FROM social_accounts) AS account,
      (SELECT active AND approved_by IS NULL FROM webhooks) AS legacy,
      (SELECT cardinality(public_networks)=0 AND live_networks=ARRAY['tiktok'] FROM worker_heartbeats) AS coverage,
      (SELECT first_attempt_at < now()-interval '2 days' FROM cloud_mail WHERE purpose='withdrawal') AS expired,
      (SELECT first_attempt_at IS NULL FROM cloud_mail WHERE purpose='signin') AS fresh`,
      );
      assert.deepEqual(state, {
        retained: 3,
        assets: 5,
        billing: true,
        account: true,
        legacy: true,
        coverage: true,
        expired: true,
        fresh: true,
      });
      await db.query("UPDATE media_assets SET status='deleting' WHERE status IN ('verifying','ready')");
      const usage = await first(
        db,
        "SELECT sum(bytes)::int AS total,bool_and(m.object_key LIKE 'verified/%') AS verified FROM cloud_usage u JOIN media_assets m ON m.id=u.item_id",
      );
      assert.deepEqual(usage, { total: 202, verified: true });
      throw rollback;
    }),
    (error) => error === rollback,
  );
});

test("transaction cannot report success after an intercepted SQL failure discarded its work", async () => {
  await assert.rejects(
    transaction(async (db) => {
      await db.query("SELECT 1 / 0").catch(() => {});
      return "success";
    }),
    /Transaction did not commit/,
  );
  const result = await transaction(async (db) => {
    await db.query("SAVEPOINT item");
    await db.query("SELECT 1 / 0").catch(() => db.query("ROLLBACK TO SAVEPOINT item"));
    return (await first(db, "SELECT 42 AS answer"))!.answer;
  });
  assert.equal(result, 42);
});
