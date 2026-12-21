import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { closeDb } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { drain } from "../../apps/worker/queue";

after(closeDb);
test("malformed stop or delay settings leave approved deliveries untouched until corrected", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor, brandId, workspaceId, addAccount } = context;
  const accountId = await addAccount();
  const draft = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Emergency stop", targets: [{ accountId }] },
  });
  const query = { brandId, postId: draft.postId };
  await execute(actor, "publish_now", { ...query, revision: 1, requestId: randomUUID() });
  const options = { workspaceId, now: new Date(Date.now() + 5000) };
  for (const [stop, delay] of [
    ["true", "3600"],
    ["TRUE", "3600"],
    ["", "3600"],
    ["false", "typo"],
    ["false", "-1"],
  ]) {
    process.env.DISABLE_DELIVERIES = stop;
    process.env.MAX_LATE_SECONDS = delay;
    assert.equal(await drain(2, options), 0);
    const item = (await execute(actor, "get_post", query)).targets[0];
    assert.equal(item.state, "queued");
    assert.equal(item.attempt, 0);
  }
  process.env.DISABLE_DELIVERIES = "false";
  process.env.MAX_LATE_SECONDS = "3600";
  assert.equal(await drain(2, options), 1);
  const result = (await execute(actor, "get_post", query)).targets[0];
  assert.equal(result.state, "published");
  assert.equal(result.attempt, 1);
});
