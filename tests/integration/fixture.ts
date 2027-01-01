import { randomUUID } from "node:crypto";
import pg from "pg";
import { pool, transaction, first } from "../../packages/db/index";
import { grant, authenticate, scopes, demoEnabled, liveNetworks } from "../../packages/core/security";
export function localOnly() {
  const url = new URL(process.env.DATABASE_URL || "");
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "55438" ||
    url.search ||
    !/^\/loropost_test_[a-f0-9]{16}$/.test(url.pathname) ||
    ![process.env.S3_ENDPOINT, process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT].every(
      (value) => ["http://127.0.0.1:18333", "http://localhost:18333"].includes(value || ""),
    ) ||
    !demoEnabled() ||
    liveNetworks().length
  )
    throw new Error("Tests require an isolated local demo database");
}
// A competing database session is external to the process under test.
// Connect inside try and always end it, even if a second peer cannot connect.
export function competingSession() {
  localOnly();
  return new pg.Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 30000,
    application_name: "loropost-test-peer",
    options: "-c timezone=UTC",
  });
}
export async function fixture(hosted = false) {
  localOnly();
  const workspaceId = randomUUID(),
    userId = randomUUID(),
    brandId = randomUUID();
  const credentials = await transaction(async (db) => {
    await db.query("INSERT INTO workspaces(id,name) VALUES($1,'Fixture')", [workspaceId]);
    await db.query("INSERT INTO users(id,email,password_hash) VALUES ($1,$2,'disabled')", [
      userId,
      userId + "@example.invalid",
    ]);
    await db.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')", [
      workspaceId,
      userId,
    ]);
    await db.query(
      "INSERT INTO brands(id,workspace_id,name,timezone,simulated) VALUES($1,$2,'Palm Studio','Europe/Madrid',true)",
      [brandId, workspaceId],
    );
    if (hosted)
      await db.query("INSERT INTO cloud_workspaces(workspace_id,status) VALUES($1,'internal')", [
        workspaceId,
      ]);
    return grant(
      db,
      { workspaceId, userId },
      { kind: "session", label: "Test", audience: "web", scopes: [...scopes, "admin"], seconds: 3600 },
    );
  });
  const actor = await authenticate(credentials.token, "web");
  const addAccount = async (behavior = "success", network = "instagram") =>
    (await first(
      pool(),
      "INSERT INTO social_accounts(workspace_id,brand_id,network,remote_id,name,behavior) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      [workspaceId, brandId, network, randomUUID(), network + " " + behavior, behavior],
    ))!.id as string;
  async function dispose() {
    await transaction(async (db) => {
      await db.query("DELETE FROM posts WHERE workspace_id=$1", [workspaceId]);
      await db.query("DELETE FROM workspaces WHERE id=$1", [workspaceId]);
      await db.query("DELETE FROM users WHERE id=$1", [userId]);
    });
  }
  return { actor, brandId, workspaceId, addAccount, dispose, token: credentials.token };
}
