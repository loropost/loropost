import type { Actor } from "./security";
import { first, type Db } from "../db/index";

// Community installations predate this flag. A misspelling must never expose
// installation controls in a managed deployment.
export const deploymentMode = () => process.env.DEPLOYMENT_MODE ?? "self-hosted";
export const cloud = () => deploymentMode() === "cloud";
export const selfHosted = () => deploymentMode() === "self-hosted";

// Never run a Cloud worker against a personal installation, or boot an
// installation wizard against a database that has hosted Cloud customers.
export async function deploymentMatches(db: Db) {
  if (!cloud() && !selfHosted()) return false;
  const result = await first<{ compatible: boolean }>(
    db,
    `SELECT CASE WHEN $1::boolean
 THEN NOT EXISTS(SELECT 1 FROM installation)
 ELSE NOT EXISTS(SELECT 1 FROM cloud_installation) AND NOT EXISTS(SELECT 1 FROM cloud_workspaces) AND NOT EXISTS(SELECT 1 FROM cloud_identities)
 END AS compatible`,
    [cloud()],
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
