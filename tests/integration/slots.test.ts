import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { closeDb } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
after(closeDb);

test("guarded concurrent reservations for the same channel and instant admit just one writer", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const { actor, brandId, addAccount } = f;
  const accountId = await addAccount(),
    other = await addAccount();
  const at = new Date(Date.now() + 3600000).toISOString();
  const create = async (id = accountId) => {
    const { postId } = await execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { text: "Launch", targets: [{ accountId: id }] },
    });
    return {
      brandId,
      postId,
      revision: 1,
      timezone: "UTC",
      at,
      avoidConflicts: true,
      requestId: randomUUID(),
    };
  };
  const rows = await Promise.all([create(), create()]);
  const results = await Promise.allSettled(rows.map((input) => execute(actor, "schedule_post", input)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const blocked = results.findIndex((r) => r.status === "rejected");
  assert.match((results[blocked] as PromiseRejectedResult).reason.message, /slot_conflict/);
  const winner = rows[1 - blocked];
  assert.equal((await execute(actor, "schedule_post", winner)).revision, 1);
  await execute(actor, "schedule_post", await create(other));
  const self = await execute(actor, "reschedule_post", { ...winner, requestId: randomUUID() });
  assert.equal(self.revision, 2);
  const remaining = rows[blocked];
  assert.equal(
    (await execute(actor, "get_post", { brandId, postId: remaining.postId })).state,
    "draft",
  );
  await execute(actor, "schedule_post", { ...remaining, avoidConflicts: false });
  assert.equal((await execute(actor, "get_calendar", { brandId, state: "scheduled" })).items.length, 3);
});

test("bulk scheduling rechecks time slots after review and rolls the entire batch back", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const { actor, brandId } = f,
    accountId = await f.addAccount();
  const now = new Date();
  const create = async (hours: number) => {
    const { postId } = await execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { text: "Batch", targets: [{ accountId }] },
    });
    return {
      postId,
      revision: 1,
      timezone: "UTC",
      at: new Date(now.valueOf() + hours * 3600000).toISOString(),
    };
  };
  const [a, b, c] = await Promise.all([create(2), create(3), create(3)]);
  const submit = (rows: (typeof a)[]) =>
    execute(actor, "bulk_schedule", { brandId, rows, requestId: randomUUID(), avoidConflicts: true });
  await assert.rejects(submit([b, c]), /slot_conflict/);
  const batch = { brandId, rows: [a, b] };
  assert.equal(
    (await execute(actor, "preview_bulk", batch)).rows.some((r: { conflict: boolean }) => r.conflict),
    false,
  );
  await execute(actor, "schedule_post", { brandId, ...c, requestId: randomUUID() });
  await assert.rejects(submit(batch.rows), /slot_conflict/);
  const accept = (ids: string[]) =>
    execute(actor, "bulk_schedule", {
      ...batch,
      requestId: randomUUID(),
      avoidConflicts: true,
      acceptedConflictIds: ids,
    });
  await assert.rejects(accept([c.postId]), /invalid_batch/);
  await assert.rejects(accept([a.postId]), /slot_conflict/);
  assert.equal((await execute(actor, "get_calendar", { brandId, state: "draft" })).items.length, 2);
  await execute(actor, "cancel_schedule", {
    brandId,
    postId: c.postId,
    revision: 1,
    requestId: randomUUID(),
  });
  assert.equal((await submit(batch.rows)).scheduled.length, 2);
});
