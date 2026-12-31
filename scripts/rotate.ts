import { pool, closeDb, transaction } from "../packages/db/index";
import { keys, seal, unseal } from "../packages/core/security";
const current = keys().keys().next().value;
if (!current) throw new Error("Missing active key version");
try {
  let outstanding = 0;
  for (const [table, id, column, context] of [
    ["authenticators", "user_id", "secret", "authenticator"],
    ["oauth_grants", "id", "credentials", "grant"],
    ["post_targets", "id", "checkpoint", "delivery"],
    ["pending_revocations", "grant_id", "credentials", "revoke"],
    ["webhooks", "id", "endpoint", "webhook"],
    ["cloud_mail", "id", "message", "mail"],
    ["cloud_challenges", "fingerprint", "payload", "challenge"],
    ["cloud_withdrawals", "id", "details", "withdrawal"],
  ]) {
    let total = 0;
    while (true) {
      const changed = await transaction(async (db) => {
        const rows = await db.query(
          `SELECT ${id} AS id,${column} AS encrypted FROM ${table} WHERE ${column}<>'' AND split_part(${column},'.',1)<>$1 LIMIT 100 FOR UPDATE SKIP LOCKED`,
          [current],
        );
        for (const row of rows.rows) {
          const key = context + ":" + row.id;
          await db.query(`UPDATE ${table} SET ${column}=$2 WHERE ${id}=$1`, [
            row.id,
            seal(unseal(row.encrypted, key), key),
          ]);
        }
        return rows.rows.length;
      });
      if (!changed) break;
      total += changed;
    }
    const remaining = await pool().query(
      `SELECT count(*)::int AS count FROM ${table} WHERE ${column}<>'' AND split_part(${column},'.',1)<>$1`,
      [current],
    );
    outstanding += remaining.rows[0].count;
    console.info(table, total, "rotated,", remaining.rows[0].count, "pending");
  }
  const pending = await pool().query(
    "SELECT count(*)::int AS count FROM auth_flows WHERE data ? 'sealed' AND split_part(data->>'sealed','.',1)<>$1 AND expires_at>now()",
    [current],
  );
  console.info(pending.rows[0].count, "unexpired sign-in flows still need previous keys");
  if (outstanding + pending.rows[0].count > 0) {
    console.error("Keep the old keys and repeat rotation after pending work finishes.");
    process.exitCode = 2;
  }
} finally {
  await closeDb();
}
