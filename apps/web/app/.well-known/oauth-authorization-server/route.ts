import { origin, scopes } from "@loro/core/security";
export const dynamic = "force-dynamic";
export function GET() {
  const issuer = origin();
  return Response.json({
    issuer,
    authorization_endpoint: issuer + "/oauth/authorize",
    token_endpoint: issuer + "/oauth/token",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    token_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: scopes,
  });
}
