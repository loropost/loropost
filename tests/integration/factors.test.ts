import { test, after } from "node:test";
import { TOTP, Secret } from "otpauth";
import assert from "node:assert/strict";
import { fixture } from "./fixture";
import { closeDb, first, pool } from "../../packages/db/index";
import {
  signIn,
  authenticate,
  hashPassword,
  changePassword,
  nonce,
} from "../../packages/core/security";
import { manageFactor } from "../../packages/core/factors";
after(closeDb);

test("two-step enrollment requires proof, serializes parallel use and consumes recovery codes once", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor } = context;
  const email = actor.email,
    password = nonce();
  await pool().query("UPDATE users SET password_hash=$1 WHERE id=$2", [
    await hashPassword(password),
    actor.userId,
  ]);
  const timestamp = Date.now();
  t.mock.method(Date, "now", () => timestamp);
  await assert.rejects(
    manageFactor(actor, { action: "start", password: nonce() }),
    /invalid_credentials/,
  );
  const start = await manageFactor(actor, { action: "start", password });
  assert("secret" in start.data);
  const { secret, pending } = start.data;
  const generator = new TOTP({ secret: Secret.fromBase32(secret!) });
  const previous = generator.generate({ timestamp: timestamp - 30000 });
  const current = generator.generate({ timestamp });
  const future = generator.generate({ timestamp: timestamp + 30000 });
  if (future !== current && future !== previous)
    await assert.rejects(
      manageFactor(actor, { action: "confirm", pending, code: future }),
      /invalid_factor/,
    );
  const enabled = await manageFactor(actor, { action: "confirm", pending, code: previous });
  assert("codes" in enabled.data && enabled.data.codes);
  assert.equal(enabled.data.codes.length, 10);
  const stored = await first(pool(), "SELECT * FROM authenticators WHERE user_id=$1", [actor.userId]);
  assert(stored);
  assert.ok(!JSON.stringify(stored).includes(secret!));
  assert.ok(!JSON.stringify(stored).includes(enabled.data.codes[0]));
  await assert.rejects(authenticate(context.token, "web"), /unauthorized/);
  await assert.rejects(manageFactor(actor, { action: "status" }), /unauthorized/);
  await assert.rejects(
    changePassword(actor, { currentPassword: password, newPassword: nonce(), factor: current }),
    /unauthorized/,
  );
  await assert.rejects(signIn({ email, password }, false), /factor_required/);
  await assert.rejects(signIn({ email, password, factor: previous }, false), /invalid_factor/);
  const attempts = await Promise.allSettled(
    [1, 2].map(() => signIn({ email, password, factor: current }, false)),
  );
  assert.equal(attempts.filter((result) => result.status === "fulfilled").length, 1);
  const recovery = enabled.data.codes[0];
  const recovered = await signIn({ email, password, factor: recovery }, false);
  await assert.rejects(signIn({ email, password, factor: recovery }, false), /invalid_factor/);
  const owner = await authenticate(recovered.token, "web");
  const status = await manageFactor(owner, { action: "status" });
  assert("remaining" in status.data && status.data.remaining === 9);
  assert(!JSON.stringify(status).includes(secret!));
  await assert.rejects(
    changePassword(owner, { currentPassword: password, newPassword: nonce() }),
    /factor_required/,
  );
  const replaced = await manageFactor(owner, {
    action: "replace",
    password,
    code: enabled.data.codes[1],
  });
  assert("token" in replaced && "codes" in replaced.data && replaced.data.codes);
  const latest = await authenticate(replaced.token, "web");
  await assert.rejects(
    manageFactor(latest, { action: "disable", password, code: enabled.data.codes[2] }),
    /invalid_factor/,
  );
  await manageFactor(latest, { action: "disable", password, code: replaced.data.codes[0] });
  assert.equal(
    (await pool().query("SELECT * FROM authenticators WHERE user_id=$1", [actor.userId])).rowCount,
    0,
  );
  assert.ok((await signIn({ email, password }, false)).token);
});
