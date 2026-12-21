import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  nonce,
  seal,
  unseal,
  hashPassword,
  verifyPassword,
  origin,
  checkAccounts,
  type Actor,
} from "../packages/core/security";
import { resolveLocal, localTime } from "../packages/contracts/time";
import { schemas } from "../packages/contracts/index";
test("record encryption binds the key version, purpose and identifier", () => {
  process.env.TOKEN_KEYS = "1:" + nonce();
  const encrypted = seal({ token: "private" }, "account:1");
  assert(!encrypted.includes("private"));
  assert.throws(() => unseal(encrypted, "account:2"));
  process.env.TOKEN_KEYS = "2:" + nonce() + "," + process.env.TOKEN_KEYS;
  assert.deepEqual(unseal(encrypted, "account:1"), { token: "private" });
  assert(seal({}, "account:1").startsWith("2."));
});
test("password verification rejects absent users and mismatches", async () => {
  const password = nonce(),
    value = await hashPassword(password);
  assert(await verifyPassword(password, value));
  assert(!(await verifyPassword(nonce(), value)));
  assert(!(await verifyPassword(password)));
});
test("external deployment requires an HTTPS origin", () => {
  process.env.APP_URL = "http://example.org";
  assert.throws(origin);
  process.env.APP_URL = "https://example.org/path";
  assert.throws(origin);
  process.env.APP_URL = "http://127.0.0.1:3410";
  assert.equal(origin(), process.env.APP_URL);
});
test("explicit account restrictions are an intersection", () => {
  const id = randomUUID(),
    actor = { accountIds: [id] } as Actor;
  checkAccounts(actor, [id]);
  assert.throws(() => checkAccounts(actor, [id, randomUUID()]));
});
test("DST gaps and folds cannot silently move an approved time", () => {
  const zone = "Europe/Madrid";
  assert.throws(() => resolveLocal("2026-03-29T02:30", zone), /nonexistent_time/);
  assert.throws(() => resolveLocal("2026-10-25T02:30", zone), /ambiguous_time/);
  const early = resolveLocal("2026-10-25T02:30", zone, "earlier");
  const late = resolveLocal("2026-10-25T02:30", zone, "later");
  assert.equal(Date.parse(late) - Date.parse(early), 3600000);
  assert.equal(localTime(early, zone), localTime(late, zone));
});
test("strict contracts reject unknown authority and unqualified times", () => {
  const input = {
    requestId: randomUUID(),
    brandId: randomUUID(),
    postId: randomUUID(),
    revision: 1,
    timezone: "UTC",
    at: "2027-01-01T10:00:00",
  };
  assert(!schemas.schedule_post.safeParse(input).success);
  assert(!schemas.schedule_post.safeParse({ ...input, at: input.at + "Z", admin: true }).success);
  assert(schemas.schedule_post.safeParse({ ...input, at: input.at + "Z" }).success);
});
