import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { TOTP, Secret } from "otpauth";
import assert from "node:assert/strict";
import { fixture, localOnly } from "./fixture";
import { first, closeDb, pool, transaction } from "../../packages/db/index";
import { setupAvailable, deploymentMatches } from "../../packages/core/deployment";
import { provisionRuntimeRoles } from "../../packages/db/runtime-roles";
import { operations } from "../../packages/core/cloud/operations";
import { execute } from "../../packages/core/operations";
import { nonce } from "../../packages/core/security";

localOnly();
Object.assign(process.env, { DEPLOYMENT_MODE: "cloud", CLOUD_REGISTRATION: "closed" });
after(closeDb);

test("only an internal operator can act with a single-use second factor and status reveals no customer data", async (t) => {
  const internal = await fixture(true),
    customer = await fixture(true);
  t.after(internal.dispose);
  t.after(customer.dispose);
  const { actor } = internal;
  const { workspaceId } = customer;
  process.env.CLOUD_OPERATORS = actor.email;
  await pool().query(
    "UPDATE cloud_workspaces SET status='active',paid_until=now()+interval '1 day' WHERE workspace_id=$1",
    [workspaceId],
  );
  await assert.rejects(operations(customer.actor, { action: "status" }), /forbidden/);
  await pool().query(
    `INSERT INTO cloud_checkouts(id,workspace_id,owner_id,price,offer,expires_at,requested_at)
      VALUES (gen_random_uuid(),$1,$2,'test','trial',now()-interval '20 minutes',now()-interval '80 minutes')`,
    [workspaceId, customer.actor.userId],
  );
  const status = await operations(actor, { action: "status" });
  assert(status.status && !status.status.open && status.status.summary.active >= 1);
  assert.equal(status.status.summary.unresolvedCheckouts, 1);
  assert(status.status.capacity.some((row) => row.network === "youtube" && row.max >= 1));
  assert(
    status.status.capacity.every((row) => Object.keys(row).sort().join(",") === "max,network,used"),
  );
  assert(!JSON.stringify(status).includes(customer.actor.email));
  assert(!JSON.stringify(status).includes(workspaceId));
  await assert.rejects(
    operations(actor, { action: "suspend", workspaceId, code: "123456" }),
    /operator_factor_required/,
  );
  const secret = new Secret({ size: 20 });
  process.env.CLOUD_OPERATOR_TOTP = secret.base32;
  const otp = new TOTP({ issuer: "LoroPost", label: "Operations", secret });
  const code = otp.generate({ timestamp: Date.now() - 30000 });
  await operations(actor, { action: "suspend", workspaceId, code });
  await assert.rejects(execute(customer.actor, "list_brands", {}), /subscription_required/);
  await assert.rejects(operations(actor, { action: "restore", workspaceId, code }), /invalid_factor/);
  await operations(actor, { action: "restore", workspaceId, code: otp.generate() });
  await execute(customer.actor, "list_brands", {});
  assert.equal(
    (await pool().query("SELECT 1 FROM cloud_operator_log WHERE workspace_id=$1", [workspaceId]))
      .rowCount,
    2,
  );
});
test("an empty Cloud database stays reserved even if the deploy flag disappears", async () => {
  const marker = randomUUID();
  const previous = process.env.DEPLOYMENT_MODE;
  try {
    await assert.rejects(
      transaction(async (db) => {
        assert(!(await deploymentMatches(db)), "an empty unassigned database cannot run Cloud");
        await db.query("INSERT INTO cloud_installation(singleton) VALUES(true)");
        assert(await deploymentMatches(db));
        await db.query("SAVEPOINT old_schema");
        await db.query("DELETE FROM migrations WHERE name='036_worker_coverage.sql'");
        assert(!(await deploymentMatches(db)), "an incomplete upgrade cannot respond healthy");
        await db.query("ROLLBACK TO SAVEPOINT old_schema");
        assert(!(await setupAvailable(db)));
        delete process.env.DEPLOYMENT_MODE;
        assert(!(await deploymentMatches(db)));
        assert(!(await setupAvailable(db)));
        throw new Error(marker);
      }),
      new RegExp(marker),
    );
  } finally {
    process.env.DEPLOYMENT_MODE = previous;
  }
});
test("Cloud runtime logins can read migrations and use their database without DDL, superuser or inherited roles", async () => {
  const marker = randomUUID();
  const credentials = { CLOUD_WEB_DB_PASSWORD: nonce(), CLOUD_WORKER_DB_PASSWORD: nonce() };
  Object.assign(process.env, credentials);
  try {
    await assert.rejects(
      transaction(async (db) => {
        await db.query("CREATE TABLE unrelated_fixture(id integer)");
        await db.query("INSERT INTO cloud_installation(singleton) VALUES(true)");
        await provisionRuntimeRoles(db);
        // Older deploys granted privileges on every public table and sequence.
        await db.query("CREATE SEQUENCE legacy_import_seq");
        await db.query(
          "GRANT SELECT, INSERT, UPDATE, DELETE ON unrelated_fixture TO loro_web,loro_worker",
        );
        await db.query("GRANT USAGE, SELECT ON legacy_import_seq TO loro_web,loro_worker");
        await provisionRuntimeRoles(db);
        for (const role of ["loro_web", "loro_worker"]) {
          await db.query("SET LOCAL ROLE " + role);
          assert(await deploymentMatches(db));
          const row = await first(
            db,
            `SELECT has_table_privilege('migrations','select') AS read,
       has_table_privilege('migrations','update') AS modify,has_schema_privilege('public','create') AS ddl,
       has_table_privilege('cloud_operator_log','delete') AS tamper,has_table_privilege('cloud_workspaces','update') AS runtime`,
          );
          const web = role === "loro_web";
          if (web) {
            const row = await first(db, "INSERT INTO workspaces(name) VALUES ('Test') RETURNING id");
            await db.query(
              "INSERT INTO audit_events(workspace_id,action,outcome) VALUES($1,'login','success')",
              [row!.id],
            );
          }
          assert.deepEqual(row, { read: true, modify: false, ddl: false, tamper: false, runtime: web });
          const permissions = await first(
            db,
            `SELECT has_table_privilege('cloud_installation','delete') AS unseal,
      has_column_privilege('cloud_workspaces','status','update') AS billing,
      has_column_privilege('memberships','role','update') AS roles,
      has_column_privilege('cloud_challenges','payload','select') AS challenges,
      has_column_privilege('cloud_workspaces','last_claim_at','update') AS dispatch`,
          );
          assert.deepEqual(permissions, {
            unseal: false,
            billing: web,
            roles: web,
            challenges: web,
            dispatch: true,
          });
          const isolation = await first(
            db,
            `SELECT
          has_table_privilege('unrelated_fixture','select') AS unrelated,
          has_sequence_privilege('legacy_import_seq','usage') AS unrelated_sequence,
          has_column_privilege('users','email','update') AS rename,
          has_table_privilege('access_grants','insert') AS issue,
          has_column_privilege('access_grants','scopes','update') AS promote,
          has_column_privilege('auth_flows','data','select') AS flows,
          has_table_privilege('creator_reviews','insert') AS approve,
          has_table_privilege('mcp_refresh_tokens','insert') AS refresh,
          has_table_privilege('worker_heartbeats','insert') AS heartbeat`,
          );
          assert.deepEqual(isolation, {
            unrelated: false,
            unrelated_sequence: false,
            rename: web,
            issue: web,
            promote: web,
            flows: web,
            approve: web,
            refresh: web,
            heartbeat: !web,
          });
          await db.query("SELECT user_id FROM memberships WHERE false FOR SHARE");
          await db.query("SELECT id FROM users WHERE false FOR UPDATE");
          await db.query("SELECT id FROM access_grants WHERE false FOR SHARE");
          await db.query("DELETE FROM auth_flows WHERE false AND expires_at<now()");
          await db.query(
            "DELETE FROM mcp_refresh_tokens t USING access_grants g WHERE t.grant_id=g.id AND false",
          );
          await db.query(
            "SELECT workspace_id FROM cloud_workspaces WHERE false FOR UPDATE SKIP LOCKED",
          );
          await db.query("DELETE FROM cloud_challenges WHERE expires_at<now()");

          await db.query("RESET ROLE");
        }
        throw new Error(marker);
      }),
      new RegExp(marker),
    );
  } finally {
    delete process.env.CLOUD_WEB_DB_PASSWORD;
    delete process.env.CLOUD_WORKER_DB_PASSWORD;
  }
});
