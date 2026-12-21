import assert from "node:assert/strict";
import { fixture } from "./integration/fixture";
import { closeDb, first, pool, transaction } from "../packages/db/index";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
async function launch(workspaceId: string) {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ["--import", "tsx", "tests/benchmark-worker.ts", workspaceId],
    { timeout: 120_000 },
  );
  return Number(stdout.trim());
}
const context = await fixture();
try {
  const { actor, brandId, workspaceId, addAccount } = context;
  const accounts = await Promise.all(
    ["instagram", "facebook", "youtube", "tiktok"].map((network) => addAccount("success", network)),
  );
  await transaction(async (db) => {
    await db.query(
      "INSERT INTO posts(workspace_id,brand_id,timezone,status,scheduled_at) SELECT $1,$2,'UTC','scheduled',now() FROM generate_series(1,250)",
      [workspaceId, brandId],
    );
    await db.query(
      `INSERT INTO post_revisions(workspace_id,brand_id,post_id,revision,content,author_id)
 SELECT workspace_id,brand_id,id,1,$2,$3 FROM posts WHERE workspace_id=$1`,
      [
        workspaceId,
        {
          title: "Bench",
          text: "Burst",
          targets: accounts.map((accountId) => ({ accountId })),
          mediaIds: [],
        },
        actor.userId,
      ],
    );
    await db.query(
      `INSERT INTO approvals(workspace_id,brand_id,post_id,revision,grant_id,scheduled_at,timezone) SELECT workspace_id,brand_id,id,1,$2,scheduled_at,'UTC' FROM posts WHERE workspace_id=$1`,
      [workspaceId, actor.grantId],
    );
    await db.query(
      `INSERT INTO post_targets(workspace_id,brand_id,post_id,revision,account_id,state,run_at) SELECT workspace_id,brand_id,id,1,unnest($2::uuid[]),'queued',scheduled_at FROM posts WHERE workspace_id=$1`,
      [workspaceId, accounts],
    );
  });
  const start = performance.now();
  const workers = await Promise.all([launch(workspaceId), launch(workspaceId)]);
  const elapsedSeconds = (performance.now() - start) / 1000;
  const stats = await first(
    pool(),
    `SELECT count(*)::int AS targets,count(r.remote_id)::int AS receipts,coalesce(sum(r.requests-1),0)::int AS duplicates,
 count(*) filter(where t.state='published')::int AS published,percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch from t.started_at-p.scheduled_at)) AS p50,
 percentile_cont(0.95) WITHIN GROUP (ORDER BY extract(epoch from t.started_at-p.scheduled_at)) AS p95,max(extract(epoch from t.started_at-p.scheduled_at))::float8 AS maximum
 FROM post_targets t JOIN posts p ON p.id=t.post_id LEFT JOIN simulation_receipts r ON r.target_id=t.id WHERE t.workspace_id=$1`,
    [workspaceId],
  );
  console.log({ workers, elapsedSeconds, ...stats });
  assert(workers.every((count) => count > 0));
  assert.equal(workers[0] + workers[1], 1000);
  assert.equal(stats?.published, 1000);
  assert.equal(stats?.duplicates, 0);
  assert.equal(stats?.receipts, 1000);
  assert(stats.p95 < 60);
} finally {
  await context.dispose();
  await closeDb();
}
