import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { AppError } from "../packages/core/security";
import { reserveProviderSlots } from "../packages/core/cloud/provider-capacity";
import { pool, transaction, first, closeDb } from "../packages/db/index";
import { localOnly } from "./integration/fixture";
import { deliverOne } from "../apps/worker/queue";
import { closeWorkspace } from "../apps/worker/closure";

localOnly();
process.env.DEPLOYMENT_MODE = "cloud";
const batch = Number(process.env.BENCH_CLOUD_BATCH ?? 128);
assert(Number.isSafeInteger(batch) && batch >= 4 && batch <= 1000);
async function seed(start: number, total: number) {
  await transaction(async (db) => {
    await db.query("SET LOCAL statement_timeout='90s'");
    await db.query(
      `CREATE TEMP TABLE seed ON COMMIT DROP AS SELECT i,gen_random_uuid() AS w,gen_random_uuid() AS u,gen_random_uuid() AS b,
   gen_random_uuid() AS a,gen_random_uuid() AS g,gen_random_uuid() AS p FROM generate_series($1::int,$2::int) i`,
      [start, total],
    );
    await db.query("INSERT INTO workspaces(id,name) SELECT w,'Lab '||i FROM seed");
    await db.query(
      "INSERT INTO users(id,email,password_hash) SELECT u,u::text||'@example.invalid','disabled' FROM seed",
    );
    await db.query("INSERT INTO memberships(workspace_id,user_id,role) SELECT w,u,'owner' FROM seed");
    await db.query(
      "INSERT INTO cloud_workspaces(workspace_id,status,paid_until) SELECT w,'active',now()+interval '1 month' FROM seed",
    );
    await db.query(
      "INSERT INTO brands(workspace_id,id,name,timezone,simulated) SELECT w,b,'Lab','UTC',true FROM seed",
    );
    await db.query(
      "INSERT INTO social_accounts(id,workspace_id,brand_id,network,remote_id,name) SELECT a,w,b,'instagram',a::text,'Example' FROM seed",
    );
    await db.query(`INSERT INTO access_grants(id,workspace_id,user_id,label,kind,fingerprint,scopes,audience,expires_at)
    SELECT g,w,u,'Bench','session',g::text,ARRAY['read','publish'],'web',now()+interval '1 day' FROM seed`);
    await db.query(
      "INSERT INTO posts(id,workspace_id,brand_id,timezone,status,scheduled_at) SELECT p,w,b,'UTC','scheduled',now() FROM seed",
    );
    await db.query(`INSERT INTO post_revisions(workspace_id,brand_id,post_id,revision,content,author_id)
   SELECT w,b,p,1,jsonb_build_object('text','Bench','mediaIds','[]'::jsonb,'targets',jsonb_build_array(jsonb_build_object('accountId',a))),u FROM seed`);
    await db.query(
      "INSERT INTO approvals(workspace_id,brand_id,post_id,revision,grant_id,scheduled_at,timezone) SELECT w,b,p,1,g,now(),'UTC' FROM seed",
    );
    await db.query(
      "INSERT INTO post_targets(workspace_id,brand_id,post_id,revision,account_id,state,run_at) SELECT w,b,p,1,a,'queued',now() FROM seed",
    );
  });
  await pool().query("ANALYZE");
}
async function run(spaces: number, previous: number) {
  const latencies: number[] = [];
  const start = performance.now();
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next++ < batch) {
        const at = performance.now();
        assert(await deliverOne());
        latencies.push(performance.now() - at);
      }
    }),
  );
  const elapsed = (performance.now() - start) / 1000;
  latencies.sort((a, b) => a - b);
  const published = await first(
    pool(),
    `SELECT count(*)::int AS n,count(DISTINCT workspace_id)::int AS distinct_workspaces,
    coalesce(sum(requests-1),0)::int AS duplicates FROM post_targets t JOIN simulation_receipts r ON t.id=r.target_id WHERE state='published'`,
  );
  assert(published);
  assert.equal(latencies.length, batch);
  assert.equal(published.n, previous + batch);
  assert.equal(published.distinct_workspaces, published.n);
  assert.equal(published.duplicates, 0);
  console.log(
    JSON.stringify({
      activeWorkspaces: spaces,
      dueAtStart: spaces - published.n + batch,
      simulatedDeliveries: batch,
      seconds: +elapsed.toFixed(3),
      perSecond: +(batch / elapsed).toFixed(1),
      p50Ms: Math.round(latencies[Math.floor(batch * 0.5)]),
      p95Ms: Math.round(latencies[Math.floor(batch * 0.95)]),
      duplicates: published.duplicates,
    }),
  );
}
// Model a hypothetical approved cap for the local reservation query only.
// No credentials, account lookup, creator info or publish calls are involved.
async function creatorBurst(spaces: number) {
  localOnly();
  const cap = spaces * 1.25,
    requests = 48,
    remaining = requests / 2,
    existing = cap - remaining;
  const at = new Date(spaces === 10000 ? "2030-01-03T00:00:00Z" : "2030-01-10T00:00:00Z");
  const rows = Math.floor(cap * 1.75);
  Object.assign(process.env, {
    TIKTOK_MODE: "direct",
    TIKTOK_AUDITED: "true",
    CLOUD_TIKTOK_CREATOR_LIMIT: String(cap),
  });
  // One new subject enters just as another one leaves. The same number
  // of distinct creators remains present until the final expiry.
  await pool().query(
    `INSERT INTO cloud_provider_slots(target_id,subject,network,slot_at)
    SELECT gen_random_uuid(),repeat(md5(i::text),2),'tiktok',
    $1::timestamptz+((i/$2::int)-1)*interval '24 hours'+((i%$2::int)+1)*interval '1 second'
    FROM generate_series(0,$3::int-1) i`,
    [at, existing, rows],
  );
  await pool().query("ANALYZE cloud_provider_slots");
  const latencies: number[] = [];
  let next = 0,
    admitted = 0;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next++ < requests) {
        const began = performance.now();
        try {
          await transaction((db) =>
            reserveProviderSlots(db, [
              {
                id: randomUUID(),
                remoteId: randomUUID(),
                network: "tiktok",
                workspaceId: randomUUID(),
                accountId: randomUUID(),
                brandId: randomUUID(),
                runAt: at,
                simulated: false,
                grantId: randomUUID(),
              },
            ]),
          );
          admitted++;
        } catch (error) {
          if (!(error instanceof AppError) || error.code !== "tiktok_creator_capacity") throw error;
        }
        latencies.push(performance.now() - began);
      }
    }),
  );
  assert.equal(admitted, remaining);
  latencies.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      activeWorkspaces: spaces,
      hypotheticalCreatorCap: cap,
      calendarRows: rows,
      requests,
      admitted,
      refused: requests - admitted,
      perSecond: +((requests * 1000) / (performance.now() - start)).toFixed(1),
      p95Ms: Math.round(latencies[Math.floor(requests * 0.95)]),
    }),
  );
}
async function eraseTenant() {
  const size = 1000;
  const { w, b, g, u } = (await first(
    pool(),
    `SELECT w.id AS w,b.id AS b,g.id AS g,g.user_id AS u
    FROM workspaces w JOIN brands b ON b.workspace_id=w.id JOIN access_grants g ON g.workspace_id=w.id WHERE w.name='Lab 1'`,
  ))!;
  await transaction(async (db) => {
    await db.query(
      `WITH made AS (INSERT INTO posts(workspace_id,brand_id,timezone,status,scheduled_at)
      SELECT $1,$2,'UTC','scheduled',now() FROM generate_series(1,$3) RETURNING id),
      revisions AS (INSERT INTO post_revisions(workspace_id,brand_id,post_id,revision,content,author_id)
      SELECT $1,$2,id,1,'{"text":"Bench"}'::jsonb,$4 FROM made RETURNING post_id)
      INSERT INTO approvals(workspace_id,brand_id,post_id,revision,grant_id,scheduled_at,timezone)
        SELECT $1,$2,post_id,1,$5,now(),'UTC' FROM revisions`,
      [w, b, size, u, g],
    );
    await db.query("UPDATE cloud_workspaces SET closing_at=now() WHERE workspace_id=$1", [w]);
  });
  const began = performance.now();
  let batches = 0,
    slowest = 0;
  for (;;) {
    const time = performance.now();
    const removed = await closeWorkspace();
    if (!removed) break;
    batches++;
    slowest = Math.max(slowest, performance.now() - time);
    assert(batches <= size);
  }
  const elapsed = performance.now() - began;
  const result = await first(
    pool(),
    "SELECT count(*)::int AS n,count(*) FILTER(WHERE id=$1)::int AS erased FROM workspaces",
    [w],
  );
  assert.deepEqual(result, { n: 29999, erased: 0 });
  assert.equal((await pool().query("SELECT 1 FROM approvals WHERE workspace_id=$1", [w])).rowCount, 0);
  console.log(
    JSON.stringify({
      closingPosts: size + 1,
      retainedWorkspaces: result.n,
      batches,
      totalMs: Math.round(elapsed),
      maxBatchMs: Math.round(slowest),
    }),
  );
}

try {
  await seed(1, 10000);
  await run(10000, 0);
  await seed(10001, 30000);
  await run(30000, batch);
  await creatorBurst(10000);
  await creatorBurst(30000);
  await eraseTenant();
} finally {
  await closeDb();
}
