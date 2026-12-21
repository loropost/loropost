import { origin, scopes } from "@loro/core/security";
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({
    resource: origin() + "/mcp",
    authorization_servers: [origin()],
    bearer_methods_supported: ["header"],
    scopes_supported: scopes,
  });
}
