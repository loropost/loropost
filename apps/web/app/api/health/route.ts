import { configurationIssues } from "@loro/core/runtime";
import { deploymentMatches } from "@loro/core/deployment";
import { pool } from "@loro/db/index";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    if (configurationIssues("web").length) throw new Error("Invalid configuration");
    if (!(await deploymentMatches(pool()))) throw new Error("Incompatible deployment");
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
