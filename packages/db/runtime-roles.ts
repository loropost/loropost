import type { Db } from "./index";

// Keep an explicit list. Installing an extension or a temporary import table
// in the same schema must never give a runtime access to its data.
const tables = [
  "migrations",
  "access_grants",
  "alerts",
  "approvals",
  "audit_events",
  "auth_flows",
  "authenticators",
  "brands",
  "cloud_billing_leases",
  "cloud_challenges",
  "cloud_checkouts",
  "cloud_closure_challenges",
  "cloud_erased",
  "cloud_events",
  "cloud_identities",
  "cloud_installation",
  "cloud_invitations",
  "cloud_mail",
  "cloud_offers",
  "cloud_operator_factors",
  "cloud_operator_log",
  "cloud_provider_slots",
  "cloud_usage",
  "cloud_withdrawals",
  "cloud_workspaces",
  "creator_reviews",
  "delivery_attempts",
  "erased_posts",
  "installation",
  "labels",
  "mcp_refresh_tokens",
  "media_assets",
  "media_staging",
  "memberships",
  "metric_samples",
  "oauth_grants",
  "pending_revocations",
  "policy_acceptances",
  "post_labels",
  "post_media",
  "post_revisions",
  "post_targets",
  "posting_queues",
  "posts",
  "provider_guide_progress",
  "rate_limits",
  "recurrences",
  "remote_posts",
  "request_keys",
  "rss_feeds",
  "rss_items",
  "simulation_receipts",
  "social_accounts",
  "users",
  "webhook_deliveries",
  "webhook_events",
  "webhooks",
  "worker_heartbeats",
  "workspaces",
]
  .map((name) => "public." + name)
  .join(",");

// Optional on an isolated PostgreSQL cluster. Only the short-lived migration
// process gets owner credentials. Never write SQL containing a password to logs.
export async function provisionRuntimeRoles(db: Db) {
  const roles = [
    ["loro_web", process.env.CLOUD_WEB_DB_PASSWORD],
    ["loro_worker", process.env.CLOUD_WORKER_DB_PASSWORD],
  ] as const;
  if (!roles.some(([, password]) => password)) return;
  if (
    process.env.DEPLOYMENT_MODE !== "cloud" ||
    roles.some(([, password]) => !password || !/^[a-zA-Z0-9_-]{43,128}$/.test(password)) ||
    roles[0][1] === roles[1][1]
  )
    throw new Error("Invalid Cloud database settings");
  const dbName = (await db.query("SELECT quote_ident(current_database()) AS name")).rows[0]
    .name as string;
  if ((await db.query("SELECT 1 FROM installation LIMIT 1")).rowCount)
    throw new Error("Expected an isolated Cloud database");
  await db.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  for (const [role, password] of roles) {
    const found = (
      await db.query(
        `SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
    AND rolcanlogin AND NOT rolinherit AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
    AND shobj_description(r.oid,'pg_authid')=$2 AS compatible FROM pg_roles r WHERE rolname=$1`,
        [role, "LoroPost runtime " + dbName],
      )
    ).rows[0];
    if (found && !found.compatible) throw new Error("An existing role cannot be used for LoroPost");
    if (!found) {
      const statement = (
        await db.query(
          "SELECT format('CREATE ROLE %I LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', $1::text,$2::text) AS statement",
          [role, password],
        )
      ).rows[0].statement;
      try {
        await db.query(statement);
      } catch {
        throw new Error("Runtime role creation failed");
      }
      const comment = await db.query(
        "SELECT format('COMMENT ON ROLE %I IS %L',$1::text,$2::text) AS statement",
        [role, "LoroPost runtime " + dbName],
      );
      await db.query(comment.rows[0].statement);
    } else {
      // Upgrades from the original Cloud deploy can retain broad grants
      // even after we stop granting them. Reset only the two marked runtime
      // roles, inside the migration transaction, then apply the allowlist.
      await db.query("REVOKE SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public FROM " + role);
      await db.query("REVOKE USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public FROM " + role);
    }
    await db.query("GRANT CONNECT ON DATABASE " + dbName + " TO " + role);
    await db.query("GRANT USAGE ON SCHEMA public TO " + role);
    await db.query("GRANT SELECT, INSERT, UPDATE, DELETE ON " + tables + " TO " + role);
    await db.query("REVOKE ALL ON SEQUENCE public.audit_events_id_seq FROM " + role);
    await db.query(
      "REVOKE INSERT,UPDATE,DELETE ON migrations,cloud_installation,installation FROM " + role,
    );
    await db.query("REVOKE UPDATE,DELETE ON cloud_operator_log,cloud_erased FROM " + role);
    await db.query("REVOKE DELETE ON cloud_withdrawals FROM " + role);
    if (role === "loro_worker") {
      await db.query(
        "REVOKE ALL ON authenticators,cloud_identities,cloud_operator_factors,cloud_withdrawals,cloud_checkouts,cloud_offers,cloud_operator_log,cloud_billing_leases FROM loro_worker",
      );
      await db.query("GRANT DELETE, SELECT(expires_at) ON cloud_billing_leases TO loro_worker");
      await db.query(
        "REVOKE INSERT,UPDATE,DELETE ON cloud_workspaces,memberships,access_grants FROM loro_worker",
      );
      await db.query(
        "REVOKE INSERT,UPDATE,SELECT ON users,auth_flows,mcp_refresh_tokens FROM loro_worker",
      );
      await db.query(
        "REVOKE INSERT,UPDATE ON creator_reviews,request_keys,rate_limits,webhook_events,cloud_events,workspaces,policy_acceptances,audit_events FROM loro_worker",
      );
      // PostgreSQL row locks require at least one updatable column.
      await db.query("GRANT SELECT(id,email),UPDATE(created_at) ON users TO loro_worker");
      await db.query("GRANT UPDATE(label) ON access_grants TO loro_worker");
      await db.query(
        "GRANT SELECT(expires_at,workspace_id,purpose,related_accounts) ON auth_flows TO loro_worker",
      );
      await db.query("GRANT SELECT(grant_id) ON mcp_refresh_tokens TO loro_worker");
      await db.query("GRANT UPDATE(last_claim_at,purge_after) ON cloud_workspaces TO loro_worker");
      // SELECT FOR SHARE requires at least one column with UPDATE privilege.
      // The dispatcher may lock a membership, never change its permissions.
      await db.query("GRANT UPDATE(assigned_at) ON memberships TO loro_worker");
      for (const table of ["cloud_challenges", "cloud_closure_challenges", "cloud_invitations"]) {
        await db.query("REVOKE SELECT,INSERT,UPDATE ON " + table + " FROM loro_worker");
        await db.query("GRANT SELECT(expires_at) ON " + table + " TO loro_worker");
      }
    }
    if (role === "loro_web") {
      await db.query("REVOKE INSERT ON cloud_erased FROM loro_web");
      await db.query("REVOKE INSERT,UPDATE,DELETE ON worker_heartbeats FROM loro_web");
      await db.query("REVOKE UPDATE,DELETE ON audit_events,cloud_events FROM loro_web");
      await db.query("REVOKE DELETE ON users,workspaces,cloud_workspaces FROM loro_web");
    }
  }
}
