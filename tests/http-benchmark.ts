import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { standalone, root, secret } from "./browser/standalone";

// Exercise the production HTTP server and real database without any external accounts.
const app = await standalone();
try {
  let cookie = "";
  async function post(path: string, input: unknown) {
    const response = await fetch(root + path, {
      method: "POST",
      headers: { origin: root, "Content-Type": "application/json", cookie },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200, path + " returned " + response.status);
    const fresh = response.headers.get("set-cookie");
    if (fresh) cookie = fresh.split(";")[0];
    return response.json();
  }
  await post("/api/session", {
    action: "setup",
    email: "owner@example.invalid",
    password: secret(),
    code: app.setupCode,
  });
  const brand = await post("/api/v1/create_brand", {
    requestId: randomUUID(),
    name: "HTTP fixture",
    timezone: "UTC",
    simulated: true,
    examples: true,
  });
  const { items: accounts } = await post("/api/v1/list_accounts", { brandId: brand.id });
  assert.equal(accounts.length, 4);
  const accountIds = accounts.map((item: { id: string }) => item.id);
  const { db } = app;
  const { workspace_id: workspace, user_id: user } = (
    await db.query("SELECT workspace_id,user_id FROM memberships WHERE role='owner'")
  ).rows[0];
  const content = {
    title: "Archived",
    text: "Older calendar item",
    mediaIds: [],
    targets: accountIds.map((accountId: string) => ({ accountId })),
  };
  const items = 2000;
  await db.query(
    `WITH added AS (
       INSERT INTO posts(workspace_id,brand_id,timezone,status,scheduled_at,created_at,updated_at)
       SELECT $1,$2,'UTC','closed',stamp,stamp,stamp FROM
       (SELECT now()-(i+90)*interval '1 day' AS stamp FROM generate_series(1,$3) i) dates RETURNING *
     ), revisions AS (
       INSERT INTO post_revisions(workspace_id,brand_id,post_id,revision,content,author_id)
       SELECT workspace_id,brand_id,id,1,$4,$5 FROM added RETURNING post_id
     )
     INSERT INTO post_targets(workspace_id,brand_id,post_id,revision,account_id,state,published_at,remote_id)
     SELECT workspace_id,brand_id,id,1,account_id,'published',scheduled_at,gen_random_uuid()::text
     FROM added JOIN revisions ON post_id=id CROSS JOIN unnest($6::uuid[]) account_id`,
    [workspace, brand.id, items, content, user, accountIds],
  );
  for (const name of ["posts", "post_revisions", "post_targets", "metric_samples"])
    await db.query("ANALYZE " + name);
  const metrics = { brandId: brand.id, accountId: accounts[0].id, days: 90 };
  const routes = [
    {
      name: "get_overview",
      input: { brandId: brand.id },
      check: (data: { published: number }) => data.published === items + 10,
    },
    {
      name: "get_calendar",
      input: { brandId: brand.id, order: "recent", limit: 25 },
      check: (data: { items: unknown[] }) => data.items.length === 25,
    },
    {
      name: "get_analytics",
      input: metrics,
      check: (data: { items: unknown[] }) => data.items.length >= 90,
    },
    {
      name: "get_top_posts",
      input: { ...metrics, metric: "views" },
      check: (data: { items: unknown[] }) => data.items.length > 0,
    },
  ];
  const sample = async (route: (typeof routes)[number]) => {
    const start = performance.now();
    const response = await post("/api/v1/" + route.name, route.input);
    const duration = performance.now() - start;
    assert(route.check(response), route.name + " produced unexpected content");
    return duration;
  };
  for (const route of routes) await sample(route);
  const durations = routes.map(() => [] as number[]);
  const start = performance.now();
  const concurrency = 4,
    perClient = 40;
  await Promise.all(
    Array.from({ length: concurrency }, async (_, client) => {
      for (let i = 0; i < perClient; i++) {
        const index = (client + i) % routes.length;
        durations[index].push(await sample(routes[index]));
      }
    }),
  );
  const seconds = (performance.now() - start) / 1000;
  console.info({
    concurrency,
    requests: concurrency * perClient,
    seconds,
    requestsPerSecond: Math.round((concurrency * perClient) / seconds),
    historicalPosts: items,
    historicalTargets: items * accounts.length,
  });
  const summaries = durations.map((values, index) => {
    values.sort((a, b) => a - b);
    const percentile = (p: number) => Number(values[Math.ceil(values.length * p) - 1].toFixed(2));
    return {
      operation: routes[index].name,
      samples: values.length,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      maxMs: percentile(1),
    };
  });
  console.table(summaries);
} finally {
  await app.close();
}
