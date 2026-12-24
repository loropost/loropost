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

test("sign out other sessions covers every page and preserves the current browser and API access", async (t) => {
  const f = await fixture(),
    other = await fixture();
  t.after(f.dispose);
  t.after(other.dispose);
  const { actor, brandId } = f;
  const login = () =>
    grant(pool(), actor, {
      kind: "session",
      label: "Web",
      audience: "web",
      scopes: ["read", "admin"],
      seconds: 600,
    });
  const sessions = await Promise.all(Array.from({ length: 21 }, login));
  const machine = await execute(actor, "create_access", {
    brandId,
    label: "Daily stats",
    audience: "api",
    scopes: ["read"],
    days: 2,
  });
  const client = await authenticate(machine.token, "api");
  const input = { requestId: randomUUID() };
  await assert.rejects(execute(client, "end_other_sessions", input), /forbidden/);
  const results = await Promise.all([
    execute(actor, "end_other_sessions", input),
    execute(actor, "end_other_sessions", input),
  ]);
  assert.deepEqual(results, [{ ended: 21 }, { ended: 21 }]);
  const fresh = await login();
  await execute(actor, "end_other_sessions", input);
  for (const session of sessions)
    await assert.rejects(authenticate(session.token, "web"), /unauthorized/);
  assert.equal((await execute(actor, "list_sessions", {})).items.length, 2);
  assert.equal((await authenticate(fresh.token, "web")).grantId, fresh.id);
  assert.equal((await authenticate(other.token, "web")).grantId, other.actor.grantId);
  assert.equal((await authenticate(machine.token, "api")).grantId, client.grantId);
  const success = await execute(actor, "get_audit", { kind: "session", outcome: "success" });
  assert.equal(
    success.items.filter((event: { action: string }) => event.action === "end_other_sessions").length,
    1,
  );
  const errors = await execute(actor, "get_audit", { kind: "token", outcome: "error" });
  assert.deepEqual(
    errors.items.map((event: { outcome: string }) => event.outcome),
    ["forbidden"],
  );
});

test("failed owner sign-ins are auditable without submitted values and limits report the remaining delay", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const { actor } = f;
  const { limit, hashPassword, signIn, nonce, AppError } = await import("../../packages/core/security");
  const { failure } = await import("../../apps/web/server/http");
  await pool().query("UPDATE users SET password_hash=$1 WHERE id=$2", [
    await hashPassword(nonce()),
    actor.userId,
  ]);
  const password = nonce(),
    factor = nonce();
  for (const email of [actor.email, randomUUID() + "@example.invalid"])
    await assert.rejects(signIn({ email, password, factor }, false), /invalid_credentials/);
  const activity = await execute(actor, "get_audit", { kind: "session", outcome: "error" });
  assert.equal(activity.items.length, 1);
  assert.equal(activity.items[0].action, "sign_in_failed");
  for (const value of [password, factor, actor.email, actor.fingerprint])
    assert(!JSON.stringify(activity).includes(value));
  const key = randomUUID();
  await limit(key, 1, 300);
  await assert.rejects(limit(key, 1, 300), (error: unknown) => {
    assert(error instanceof AppError);
    const response = failure(error);
    assert.equal(response.status, 429);
    const seconds = Number(response.headers.get("retry-after"));
    assert(seconds > 290 && seconds <= 300);
    return true;
  });
});

test("one address cannot use up the sign-in attempts of the others", async (t) => {
  const f = await fixture();
  t.after(f.dispose);
  const { limitVisitor, hashPassword, signIn, nonce } = await import("../../packages/core/security");
  const password = nonce();
  await pool().query("UPDATE users SET password_hash=$1 WHERE id=$2", [
    await hashPassword(password),
    f.actor.userId,
  ]);
  const attempt = (secret: string, address: string) =>
    signIn({ email: f.actor.email, password: secret }, false, address);
  for (let index = 0; index < 8; index++)
    await assert.rejects(attempt("wrong password " + index, "203.0.113.7"), /invalid_credentials/);
  await assert.rejects(attempt(password, "203.0.113.7"), /rate_limited/);
  assert.ok((await attempt(password, "198.51.100.4")).token);

  const key = randomUUID();
  for (let index = 0; index < 5; index++) {
    await limitVisitor(key, "203.0.113.7", 2).catch(() => {});
  }
  for (let index = 0; index < 18; index++) await limitVisitor(key, "198.51.100." + index, 2);
  await assert.rejects(limitVisitor(key, "192.0.2.1", 2), /rate_limited/);

  const shared = randomUUID();
  await limitVisitor(shared, undefined, 2);
  await limitVisitor(shared, undefined, 2);
  await assert.rejects(limitVisitor(shared, undefined, 2), /rate_limited/);
});
