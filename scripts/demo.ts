import { randomUUID } from "node:crypto";
import { pool, closeDb, first } from "../packages/db/index";
import { grant, authenticate, demoEnabled, liveNetworks, scopes } from "../packages/core/security";
import { execute } from "../packages/core/operations";

const name = "Palm Atlas";
const url = new URL(process.env.DATABASE_URL || "");
if (
  !demoEnabled() ||
  liveNetworks().length ||
  ![url, new URL(process.env.S3_ENDPOINT || "")].every((service) =>
    ["localhost", "127.0.0.1"].includes(service.hostname),
  ) ||
  !/^\/loropost(_test_[a-f0-9]{16})?$/.test(url.pathname) ||
  url.port !== "55438" ||
  url.search
)
  throw new Error("Local demo services required");
try {
  const owner = await first<{ userId: string; workspaceId: string }>(
    pool(),
    `SELECT i.owner_id AS "userId", m.workspace_id AS "workspaceId" FROM installation i JOIN memberships m ON m.user_id=i.owner_id AND m.role='owner' LIMIT 1`,
  );
  if (!owner) throw new Error("Create the local owner before adding the sample brand");
  const existing = await first(pool(), "SELECT id FROM brands WHERE workspace_id=$1 AND name=$2", [
    owner.workspaceId,
    name,
  ]);
  if (!existing) {
    const login = await grant(pool(), owner, {
      kind: "session",
      label: "Local demo installer",
      audience: "web",
      scopes: [...scopes, "admin"],
      seconds: 90,
    });
    try {
      const actor = await authenticate(login.token, "web");
      await execute(actor, "create_brand", {
        requestId: randomUUID(),
        name,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        simulated: true,
        examples: true,
      });
      console.info("Sample brand created. Select Palm Atlas in the dashboard.");
    } finally {
      await pool().query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [login.id]);
    }
  } else console.info("Palm Atlas already exists. The existing brand was left unchanged.");
} finally {
  await closeDb();
}
