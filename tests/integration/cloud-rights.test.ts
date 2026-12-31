import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { fixture, localOnly } from "./fixture";
import { first, closeDb, pool } from "../../packages/db/index";
import { rights } from "../../packages/core/cloud/rights";
import { exportWorkspace } from "../../packages/core/export";
import { deliverMail } from "../../packages/core/cloud/mail";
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
  await pool().query(
    "UPDATE cloud_workspaces SET subscription_id=$2,status='active',paid_until=now()+interval '1 day' WHERE workspace_id=$1",
    [workspaceId, "sub_" + randomUUID()],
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
  assert((await rights(actor, input)).closed);
  await assert.rejects(authenticate(a.token, "web"), /unauthorized/);
  assert.equal(await closeWorkspace(), true);
  assert.equal((await pool().query("SELECT 1 FROM workspaces WHERE id=$1", [workspaceId])).rowCount, 0);
  assert.equal((await pool().query("SELECT 1 FROM users WHERE id=$1", [actor.userId])).rowCount, 0);
  assert(await first(pool(), "SELECT 1 FROM cloud_erased WHERE workspace_id=$1", [workspaceId]));
  assert.equal((await authenticate(b.token, "web")).workspaceId, b.workspaceId);
});
