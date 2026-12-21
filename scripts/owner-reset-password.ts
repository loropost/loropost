import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { closeDb, first, transaction } from "../packages/db/index";
import {
  hashPassword,
  ownerPassword,
  revokeWebSessions,
  same,
  verifyPassword,
} from "../packages/core/security";

class OperatorError extends Error {}

// This entry point is only shipped in the worker image. No web route, email,
// command-line secret, environment variable or redirected input can trigger it.
async function promptPassword() {
  const { stdin, stderr } = process;
  if (process.argv.length !== 2 || !stdin.isTTY || !stderr.isTTY) {
    throw new OperatorError("Use a private interactive terminal with no arguments or redirection.");
  }
  const mute = new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });
  const terminal = createInterface({ input: stdin, output: mute, terminal: true, historySize: 0 });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  terminal.once("SIGINT", cancel);
  terminal.once("close", cancel);
  async function ask(label: string) {
    const answer = terminal.question("", { signal: controller.signal });
    stderr.write(label);
    try {
      return await answer;
    } catch {
      throw new OperatorError("Cancelled.");
    } finally {
      stderr.write("\n");
    }
  }
  try {
    stderr.write("Reset the installation owner password and sign out all of their browsers.\n");
    const value = await ask("New password (hidden, 12-256 characters): ");
    if (
      !ownerPassword.safeParse(value).success ||
      !value.trim() ||
      /[\u0000-\u001f\u007f]/u.test(value)
    )
      throw new OperatorError("Invalid password. Use 12-256 characters without control characters.");
    const confirmation = await ask("Confirm password (hidden): ");
    if (!same(value, confirmation)) throw new OperatorError("Passwords do not match.");
    return value;
  } finally {
    terminal.close();
    mute.end();
  }
}

async function resetOwnerPassword(password: string) {
  const hash = await hashPassword(password);
  return transaction(async (db) => {
    // The same user row is locked and rechecked when sign-in issues a session.
    const owner = await first<{ id: string; password_hash: string }>(
      db,
      "SELECT u.id,u.password_hash FROM installation i JOIN users u ON u.id=i.owner_id WHERE i.singleton FOR UPDATE OF i,u",
    );
    if (!owner) throw new OperatorError("No installation owner. Complete initial setup first.");
    if (await verifyPassword(password, owner.password_hash))
      throw new OperatorError("Choose a different password.");
    await db.query("UPDATE users SET password_hash=$1 WHERE id=$2", [hash, owner.id]);
    await revokeWebSessions(db, owner.id);
    const audit = await db.query(
      `INSERT INTO audit_events(workspace_id,action,subject_id,outcome)
     SELECT workspace_id,'owner_password_reset',user_id,'success' FROM memberships WHERE user_id=$1 AND role='owner'`,
      [owner.id],
    );
    if (!audit.rowCount) throw new OperatorError("Owner membership missing. No changes were made.");
  });
}

try {
  const password = await promptPassword();
  await resetOwnerPassword(password);
  console.error(
    "Owner password reset. Previous web sessions closed. Two-factor settings are unchanged.",
  );
} catch (error) {
  // Database and parser errors can contain private values. Never log the exception.
  console.error(
    error instanceof OperatorError
      ? error.message
      : "Reset failed. Check the database connection, migrations and owner account.",
  );
  process.exitCode = 1;
} finally {
  await closeDb().catch(() => {
    process.exitCode = 1;
  });
}
