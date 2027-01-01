import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fixture, localOnly } from "./fixture";
import { first, closeDb, pool } from "../../packages/db/index";
import { rights } from "../../packages/core/cloud/rights";
import { exportWorkspace } from "../../packages/core/export";
import { deliverMail, enqueue, housekeepCloud } from "../../packages/core/cloud/mail";
import type Stripe from "stripe";
import { closeWorkspace } from "../../apps/worker/closure";
import { authenticate, unseal } from "../../packages/core/security";

localOnly();
Object.assign(process.env, {
  DEPLOYMENT_MODE: "cloud",
  CLOUD_REGISTRATION: "closed",
  CLOUD_EMAIL: "true",
  CLOUD_REPLY_TO: "service@example.org",
});
after(closeDb);

test("only the correct owner can withdraw, the evidence is encrypted and repeat submissions receive the same receipt", async (t) => {
  const a = await fixture(true),
    b = await fixture(true);
  t.after(a.dispose);
  t.after(b.dispose);
  const contractId = randomUUID();
  const workspaceId = a.workspaceId;
  await pool().query(
    "UPDATE cloud_workspaces SET status='ended',subscription_id=$1,contract_id=$2 WHERE workspace_id=$3",
    ["sub_" + randomUUID(), contractId, workspaceId],
  );
  const input = {
    action: "withdraw",
    workspaceId,
    contractId,
    name: "Example Owner",
    email: a.actor.email,
    locale: "es",
  };
  await assert.rejects(rights(b.actor, input), /forbidden/);
  await assert.rejects(
    rights(a.actor, { ...input, email: "different@example.org" }),
    /subscription_changed/,
  );
  await assert.rejects(rights(a.actor, { ...input, contractId: randomUUID() }), /subscription_changed/);
  const [one, two] = await Promise.all([rights(a.actor, input), rights(a.actor, input)]);
  assert(one.receipt);
  assert.deepEqual(one, two);
  assert(one.receipt.text.includes(contractId));
  assert(one.receipt.text.includes(one.receipt.submittedAt));
  const row = await first(pool(), "SELECT id,details FROM cloud_withdrawals WHERE contract_id=$1", [
    contractId,
  ]);
  assert(row && !row.details.includes("Example Owner"));
  assert.deepEqual(unseal(row.details, "withdrawal:" + row.id), one.receipt);
  const messages = (
    await pool().query("SELECT id,message FROM cloud_mail WHERE dedupe=ANY($1)", [
      ["withdrawal:" + row.id, "operator:" + row.id],
    ])
  ).rows;
  assert.equal(messages.length, 2);
  for (const msg of messages) assert(!msg.message.includes(a.actor.email));
  await pool().query("DELETE FROM cloud_mail WHERE id=ANY($1)", [messages.map((row) => row.id)]);
  const data = await Array.fromAsync(exportWorkspace(a.actor, async () => {}));
  assert(data.some((line) => line.includes(a.brandId)));
  assert(
    !data.some(
      (line) => line.includes(b.brandId) || line.includes("sub_") || line.includes(a.actor.email),
    ),
  );
});

test("closure needs renewal stopped, a code bound to the session and the workspace name before removing only local data", async (t) => {
  const a = await fixture(true),
    b = await fixture(true);
  t.after(a.dispose);
  t.after(b.dispose);
  const { actor, workspaceId } = a;
  const request = { action: "request_closure", workspaceId, locale: "en" };
  await assert.rejects(rights(actor, request), /internal_workspace/);
  const sub = {
    id: "sub_" + randomUUID(),
    customer: "cus_" + randomUUID(),
    status: "active",
    livemode: false,
    managed_payments: { enabled: true },
    metadata: { loropost_workspace: workspaceId },
    cancel_at_period_end: false,
  };
  const stripe = {
    subscriptions: {
      retrieve: async (id: string) => {
        assert.equal(id, sub.id);
        await pool().query("SELECT 1 FROM cloud_workspaces WHERE workspace_id=$1 FOR UPDATE NOWAIT", [
          workspaceId,
        ]);
        return { ...sub };
      },
    },
  } as unknown as Stripe;
  await pool().query(
    "UPDATE cloud_workspaces SET subscription_id=$2,customer_id=$3,contract_id=gen_random_uuid(),status='active',paid_until=now()+interval '1 day' WHERE workspace_id=$1",
    [workspaceId, sub.id, sub.customer],
  );
  await assert.rejects(rights(actor, request), /cancel_renewal_first/);
  await pool().query("UPDATE cloud_workspaces SET cancel_at_end=true WHERE workspace_id=$1", [
    workspaceId,
  ]);
  await rights(actor, request);
  let code = "";
  const encrypted = await first(
    pool(),
    "SELECT id,message FROM cloud_mail WHERE purpose='closure' AND workspace_id=$1",
    [workspaceId],
  );
  assert(encrypted);
  const fake = async ({ to, text }: { to: string; text: string }) => {
    if (to === actor.email) code = text.match(/\b\d{8}\b/)?.[0] ?? "";
    return true;
  };
  for (let i = 0; i < 8 && !code; i++) await deliverMail(fake);
  assert(code);
  const input = { ...request, action: "close", code, name: "Fixture" };
  await assert.rejects(rights(actor, { ...input, name: "Other" }), /wrong_workspace/);
  await assert.rejects(
    rights(actor, { ...input, code: code === "12345678" ? "87654321" : "12345678" }),
    /invalid_closure_code/,
  );
  await assert.rejects(rights(b.actor, input), /forbidden/);
  await a.addAccount();
  // A portal action can restore renewal while its webhook is still in transit.
  await assert.rejects(rights(actor, input, stripe), /cancel_renewal_first/);
  assert(await authenticate(a.token, "web"));
  sub.cancel_at_period_end = true;
  sub.livemode = true;
  await assert.rejects(rights(actor, input, stripe), /subscription_changed/);
  sub.livemode = false;
  assert((await rights(actor, input, stripe)).closed);
  await assert.rejects(authenticate(a.token, "web"), /unauthorized/);
  assert.equal(await closeWorkspace(), true);
  assert.equal((await pool().query("SELECT 1 FROM workspaces WHERE id=$1", [workspaceId])).rowCount, 0);
  assert.equal((await pool().query("SELECT 1 FROM users WHERE id=$1", [actor.userId])).rowCount, 0);
  assert(await first(pool(), "SELECT 1 FROM cloud_erased WHERE workspace_id=$1", [workspaceId]));
  // The provider already counted this mail. Closing the workspace must
  // preserve the monthly allowance without retaining a recipient or link.
  const counted = await first(
    pool(),
    "SELECT workspace_id,message,dedupe,sent_at IS NOT NULL AS sent FROM cloud_mail WHERE id=$1",
    [encrypted.id],
  );
  assert.deepEqual(counted, { workspace_id: null, message: "", dedupe: null, sent: true });
  assert.equal((await authenticate(b.token, "web")).workspaceId, b.workspaceId);
});

test("requesting a replacement closure code drops unsent older messages", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  const { workspaceId, actor } = room;
  await pool().query("UPDATE cloud_workspaces SET status='pending' WHERE workspace_id=$1", [
    workspaceId,
  ]);
  const ask = () => rights(actor, { action: "request_closure", workspaceId, locale: "en" });
  const pending = async () =>
    (
      await pool().query(
        "SELECT id FROM cloud_mail WHERE workspace_id=$1 AND purpose='closure' AND sent_at IS NULL",
        [workspaceId],
      )
    ).rows;
  await ask();
  const original = await pending();
  await ask();
  const current = await pending();
  assert.equal(current.length, 1);
  assert.notEqual(current[0].id, original[0].id);
});

test("email retries free expired leases and late failures never clear a newer successful attempt", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  const { workspaceId } = room;
  const before = process.env;
  t.after(() => {
    process.env = before;
  });
  const sent = await first(
    pool(),
    "SELECT count(*)::int AS n FROM cloud_mail WHERE sent_at>=date_trunc('day',now()) OR lease_until>now()",
  );
  process.env = { ...before, CLOUD_MAIL_DAILY: String(sent!.n + 1) };
  await enqueue(
    pool(),
    "test",
    { to: room.actor.email, subject: "Test", text: "A" },
    { workspaceId, priority: 100 },
  );
  const row = await first(
    pool(),
    "UPDATE cloud_mail SET attempts=1,lease_until=now()-interval '1 second' WHERE workspace_id=$1 AND purpose='test' RETURNING id",
    [workspaceId],
  );
  let retried = false;
  await deliverMail(async (_, id) => {
    assert.equal(id, row!.id);
    await pool().query("UPDATE cloud_mail SET lease_until=now()-interval '1 second' WHERE id=$1", [id]);
    retried = await deliverMail(async () => true);
    return false;
  });
  assert(retried);
  const result = await first(
    pool(),
    "SELECT attempts,message,sent_at,lease_until FROM cloud_mail WHERE id=$1",
    [row!.id],
  );
  assert(result?.sent_at);
  assert.equal(result.message, "");
  assert.equal(result.attempts, 3);
  assert.equal(result.lease_until, null);
});

test("an outage longer than the email retry window erases the payload and reports failure without resending", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  const { workspaceId } = room;
  await enqueue(
    pool(),
    "withdrawal",
    { to: room.actor.email, subject: "receipt", text: "private" },
    { workspaceId, priority: 100, expires: new Date(Date.now() + 6 * 86400000) },
  );
  const row = await first(
    pool(),
    "UPDATE cloud_mail SET attempts=1,first_attempt_at=now()-interval '24 hours' WHERE workspace_id=$1 RETURNING id",
    [workspaceId],
  );
  let called = false;
  await deliverMail(async (_, id) => {
    called ||= row!.id === id;
    return true;
  });
  assert.equal(called, false);
  await housekeepCloud();
  const expired = await first(pool(), "SELECT message,failed_at,sent_at FROM cloud_mail WHERE id=$1", [
    row!.id,
  ]);
  assert(expired?.failed_at);
  assert.equal(expired.message, "");
  assert.equal(expired.sent_at, null);
});

test("a failed purge keeps its evidence and does not starve unrelated workspace closures", async (t) => {
  const stuck = await fixture(true),
    next = await fixture(true);
  t.after(stuck.dispose);
  t.after(next.dispose);
  await pool().query(
    `INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes)
    VALUES($1,$2,'youtube','test','cannot decrypt','{}')`,
    [stuck.workspaceId, stuck.brandId],
  );
  await pool().query(
    `UPDATE cloud_workspaces SET status='ended',closing_at=CASE WHEN workspace_id=$1 THEN now()-interval '1 hour' ELSE now() END
    WHERE workspace_id IN ($1,$2)`,
    [stuck.workspaceId, next.workspaceId],
  );
  await assert.rejects(closeWorkspace());
  assert.equal(await closeWorkspace(), true);
  assert.equal(await closeWorkspace(), false);
  assert(
    await first(
      pool(),
      "SELECT 1 FROM oauth_grants WHERE workspace_id=$1 AND credentials='cannot decrypt' AND revoked_at IS NULL",
      [stuck.workspaceId],
    ),
  );
  assert.equal(
    await first(pool(), "SELECT 1 FROM workspaces WHERE id=$1", [next.workspaceId]),
    undefined,
  );
});

test("usage cleanup bounds the rows removed at a month boundary and retains recent usage", async (t) => {
  const room = await fixture(true);
  t.after(room.dispose);
  await pool().query(
    `INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes)
  SELECT $1::uuid,gen_random_uuid(),date_trunc('month',now())-interval '14 months','delivery',1 FROM generate_series(1,5001)
  UNION ALL SELECT $1::uuid,gen_random_uuid(),date_trunc('month',now())-interval '13 months','upload',42`,
    [room.workspaceId],
  );
  const used = async () =>
    Number(
      (await first(pool(), "SELECT sum(bytes) AS total FROM cloud_usage WHERE workspace_id=$1", [
        room.workspaceId,
      ]))!.total,
    );
  assert.equal(await housekeepCloud(), true);
  assert.equal(await used(), 43);
  assert.equal(await housekeepCloud(), false);
  assert.equal(await used(), 42);
});
