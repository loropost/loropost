import type { Actor } from "./security";
import { first, type Db } from "../db/index";

// Community installations predate this flag. A misspelling must never expose
// installation controls in a managed deployment.
export const deploymentMode = () => process.env.DEPLOYMENT_MODE ?? "self-hosted";
export const selfHosted = () => deploymentMode() === "self-hosted";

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
