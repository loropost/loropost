import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { responses } from "../../packages/contracts/responses";
import { execute } from "../../packages/core/operations";
import { grant, authenticate } from "../../packages/core/security";
import { syncOne } from "../../packages/core/analytics";
import { drain } from "../../apps/worker/queue";
import { operations } from "../../clients/sdk/index.mjs";
after(closeDb);

test("wire schemas cover the SDK, including a scheduling-only client and a restricted analytics export", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor, brandId, workspaceId } = context;
  const accountId = await context.addAccount("fail_once", "facebook");
  const content = { text: "Keep the approved copy", targets: [{ accountId }] };
  const permission = await grant(pool(), actor, {
    kind: "token",
    audience: "api",
    label: "Scheduler",
    scopes: ["schedule"],
    brandId,
    accountIds: [accountId],
    seconds: 3600,
  });
  const scheduler = await authenticate(permission.token, "api");
  const covered = new Set<string>();
  async function check<K extends keyof typeof responses>(name: K, args: unknown, user = actor) {
    const result = await execute(user, name, args);
    const parsed = responses[name].safeParse(JSON.parse(JSON.stringify(result)));
    assert.ok(
      parsed.success,
      name + " " + JSON.stringify(parsed.error?.issues?.map((issue) => [issue.code, issue.path])),
    );
    covered.add(name);
    return result;
  }
  await check("list_brands", {});
  for (const name of ["list_accounts", "get_capabilities", "get_sync_status", "list_media"] as const)
    await check(name, { brandId });
  const draft = await check("create_draft", { brandId, content, requestId: randomUUID() });
  const piece = { brandId, postId: draft.postId };
  const updated = await check("update_draft", {
    ...piece,
    revision: 1,
    content,
    requestId: randomUUID(),
  });
  const revision = { ...piece, revision: updated.revision };
  const copy = await check("duplicate_post", { ...piece, requestId: randomUUID() });
  await check("preview_post", revision);
  await check("validate_post", revision);
  const schedule = {
    ...revision,
    at: new Date(Date.now() + 3600000).toISOString(),
    timezone: "UTC",
    requestId: randomUUID(),
  };
  await check("schedule_post", schedule, scheduler);
  const newTime = await check(
    "reschedule_post",
    { ...schedule, at: new Date(Date.now() + 7200000).toISOString(), requestId: randomUUID() },
    scheduler,
  );
  assert.equal(newTime.revision, 3);
  await assert.rejects(
    execute(actor, "delete_draft", { ...piece, revision: 3, requestId: randomUUID() }),
    /invalid_status/,
  );
  assert.equal((await check("get_post", piece)).content.text, content.text);
  await assert.rejects(
    execute(scheduler, "update_draft", { ...piece, revision: 3, content, requestId: randomUUID() }),
    /forbidden/,
  );
  await check("get_calendar", { brandId });
  await check("get_overview", { brandId });
  await assert.rejects(execute(scheduler, "get_operations", { brandId }), /forbidden/);
  await check("cancel_schedule", { ...piece, revision: 3, requestId: randomUUID() }, scheduler);
  await assert.rejects(
    execute(scheduler, "delete_draft", { ...piece, revision: 3, requestId: randomUUID() }),
    /forbidden/,
  );
  await assert.rejects(
    execute(actor, "delete_draft", { ...piece, revision: 1, requestId: randomUUID() }),
    /stale_revision/,
  );
  await execute(actor, "delete_draft", { ...piece, revision: 3, requestId: randomUUID() });
  await assert.rejects(execute(actor, "get_post", piece), /not_found/);
  const batch = {
    brandId,
    rows: [{ postId: copy.postId, revision: 1, at: schedule.at, timezone: "UTC" }],
  };
  await check("preview_bulk", batch, scheduler);
  await check("preview_bulk", { ...batch, rows: [...batch.rows, ...batch.rows] }, scheduler);
  await check("bulk_schedule", { ...batch, requestId: randomUUID() }, scheduler);
  const live = await check("create_draft", { brandId, content, requestId: randomUUID() });
  const approved = { brandId, postId: live.postId, revision: 1 };
  await check("publish_now", { ...approved, requestId: randomUUID() });
  await drain(1, { workspaceId });
  await check("retry_failed_targets", {
    ...approved,
    requestId: randomUUID(),
    accountIds: [accountId],
  });
  await drain(1, { workspaceId });
  await syncOne();
  const result = await check("get_post_results", { brandId, postId: live.postId });
  assert.equal(result.state, "published");
  assert.ok(result.targets[0].metrics.length);
  const health = await execute(actor, "get_operations", { brandId });
  assert.equal(health.networks.length, 1);
  assert.equal(health.networks[0].completed, 1);
  assert.equal(health.networks[0].samples, 1);
  assert.equal(health.networks[0].available, false);
  assert.equal(health.nativeCount, 0);
  assert.equal(health.pendingRevocations, 0);
  for (const name of ["get_analytics", "get_top_posts", "export_analytics"] as const) {
    const value = await check(name, { brandId, accountId });
    assert.ok(value.items.length);
  }
  await check("get_timeseries", { brandId, accountId, metric: "followers" });
  const key = () => ({ brandId, requestId: randomUUID() });
  const weekly = { timezone: "Europe/Madrid", days: [1, 5] };
  const label = await check("save_label", { ...key(), name: "Launch" });
  await check("set_post_labels", { ...key(), postId: live.postId, labelIds: [label.id] });
  await check("list_labels", { brandId });
  await check("delete_label", { ...key(), labelId: label.id });
  const queue = await check("save_queue", { ...key(), ...weekly, name: "Weekly", times: ["09:00"] });
  const waiting = await check("create_draft", { ...key(), content });
  await check("add_to_queue", {
    ...key(),
    queueId: queue.id,
    rows: [{ postId: waiting.postId, revision: 1 }],
  });
  await check("list_queues", { brandId });
  const feed = await check("save_feed", {
    ...key(),
    name: "Blog",
    url: "https://blog.loropost.com/feed.xml",
    accountIds: [accountId],
    queueId: queue.id,
  });
  await check("list_feeds", { brandId });
  await check("pause_feed", { ...key(), feedId: feed.id, paused: true });
  await check("delete_feed", { ...key(), feedId: feed.id });
  await check("delete_queue", { ...key(), queueId: queue.id });
  const recurrence = await check("save_recurrence", {
    ...key(),
    ...weekly,
    postId: live.postId,
    revision: 1,
    time: "09:00",
  });
  await check("list_recurrences", { brandId });
  for (const paused of [true, false])
    await check("pause_recurrence", { ...key(), recurrenceId: recurrence.id, paused });
  await check("delete_recurrence", { ...key(), recurrenceId: recurrence.id });
  const comments = await check("list_comments", { brandId, accountId });
  assert.ok(comments.items.length);
  const commentId = comments.items[0].id;
  await check("reply_to_comment", { ...key(), accountId, commentId, text: "Thanks" });
  await check("hide_comment", { ...key(), accountId, commentId, hidden: true });
  assert.ok((await check("list_alerts", { brandId, seen: true, published: true })).items.length);
  // Browser tests validate both signed-upload responses with the real storage service.
  assert.deepEqual(operations.filter((name) => !covered.has(name)).sort(), [
    "complete_upload",
    "create_upload",
  ]);
});
