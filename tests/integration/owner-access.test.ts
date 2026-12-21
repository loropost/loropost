import assert from "node:assert/strict";
import { test, after } from "node:test";
import { randomUUID } from "node:crypto";
import { closeDb, pool } from "../../packages/db/index";
import { grant, authenticate } from "../../packages/core/security";
import { execute } from "../../packages/core/operations";
import { fixture } from "./fixture";
after(closeDb);

test("only owner sessions can inspect paged credentials or close other browsers in their workspace", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const second = await fixture();
  t.after(second.dispose);
  const { actor, brandId } = context;
  const session = await grant(pool(), actor, {
    kind: "session",
    label: "Other browser",
    audience: "web",
    scopes: ["read", "admin"],
    seconds: 600,
  });
  const first = await execute(actor, "list_sessions", { limit: 1 });
  assert.equal(first.items[0].current, true);
  assert.equal(first.hasMore, true);
  const more = await execute(actor, "list_sessions", { limit: 1, offset: 1 });
  assert.equal(more.items[0].id, session.id);
  assert.equal(more.hasMore, false);
  assert(!JSON.stringify(more).includes(session.token));
  const close = (grantId: string) =>
    execute(actor, "end_session", { grantId, requestId: randomUUID() });
  await assert.rejects(close(actor.grantId), /invalid_input/);
  await assert.rejects(close(second.actor.grantId), /not_found/);
  await close(session.id);
  await assert.rejects(authenticate(session.token, "web"), /unauthorized/);
  assert.equal((await execute(actor, "list_sessions", {})).items.length, 1);
  const issue = async () =>
    execute(actor, "create_access", {
      brandId,
      label: "API example",
      audience: "api",
      scopes: ["read"],
      days: 1,
    });
  const oldest = await issue();
  await issue();
  const client = await authenticate(oldest.token, "api");
  await assert.rejects(execute(client, "list_sessions", {}), /forbidden/);
  await assert.rejects(
    execute(client, "end_session", { grantId: actor.grantId, requestId: randomUUID() }),
    /forbidden/,
  );
  await assert.rejects(execute(client, "list_access", {}), /forbidden/);
  assert.equal((await execute(actor, "list_access", { limit: 1 })).hasMore, true);
  const last = await execute(actor, "list_access", { limit: 1, offset: 1 });
  assert.equal(last.items[0].id, oldest.id);
  assert.equal(last.items[0].pending, 0);
  assert(!JSON.stringify(last).includes(oldest.token));
  const events = await execute(actor, "get_audit", { limit: 1 });
  assert.equal(events.hasMore, true);
  assert.equal(events.items.length, 1);
});
