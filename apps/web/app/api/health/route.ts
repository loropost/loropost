import { configurationIssues } from "@loro/core/runtime";
import { pool } from "@loro/db/index";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    if (configurationIssues("web").length) throw new Error("Invalid configuration");
    await pool().query("SELECT 1 FROM installation LIMIT 1");
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
