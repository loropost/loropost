import type { Actor } from "./security";
import { first, type Db } from "../db/index";

// Community installations predate this flag. A misspelling must never expose
// installation controls in a managed deployment.
export const deploymentMode = () => process.env.DEPLOYMENT_MODE ?? "self-hosted";
export const cloud = () => deploymentMode() === "cloud";
export const selfHosted = () => deploymentMode() === "self-hosted";

// Never run a Cloud worker against a personal installation, or boot an
// installation wizard against a database that has hosted Cloud customers.
export const requiredMigration = "036_worker_coverage.sql";
export const cloudDatabase = `EXISTS(SELECT FROM cloud_installation) AND NOT EXISTS(SELECT FROM installation)`;
export async function deploymentMatches(db: Db) {
  if (!cloud() && !selfHosted()) return false;
  // Migrations commit in order, in one transaction. Refuse to report
  // healthy until the schema used by this Web and Worker build exists.
  // The restricted Cloud worker never needs to inspect login identities.
  const boundary = cloud()
    ? cloudDatabase
    : "NOT EXISTS(SELECT FROM cloud_installation) AND NOT EXISTS(SELECT FROM cloud_workspaces) AND NOT EXISTS(SELECT FROM cloud_identities)";
  const result = await first<{ compatible: boolean }>(
    db,
    `SELECT EXISTS(SELECT FROM migrations WHERE name=$1) AND ${boundary} AS compatible`,
    [requiredMigration],
  );
  return !!result?.compatible;
}

export async function setupAvailable(db: Db) {
  if (!selfHosted()) return false;
  return !!(await first(
    db,
    `SELECT 1 WHERE NOT EXISTS(SELECT FROM installation)
 AND NOT EXISTS(SELECT FROM cloud_installation) AND NOT EXISTS(SELECT FROM cloud_workspaces)
 AND NOT EXISTS(SELECT FROM cloud_identities)`,
  ));
}

export async function canConfigureProviders(db: Db, actor: Actor) {
  if (
    !selfHosted() ||
    actor.kind !== "session" ||
    actor.role !== "owner" ||
    !actor.scopes.includes("admin") ||
    actor.brandId ||
    actor.accountIds
  )
    return false;
  return !!(await first(db, "SELECT 1 FROM installation WHERE singleton AND owner_id=$1", [
    actor.userId,
  ]));
}
