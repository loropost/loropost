import { localOnly } from "./integration/fixture";
import { closeDb } from "../packages/db/index";
import { drain } from "../apps/worker/queue";
localOnly();
const workspaceId = process.argv[2];
if (!workspaceId) throw new Error("Missing workspace");
try {
  const handled = await drain(4, { workspaceId });
  console.info(String(handled));
} finally {
  await closeDb();
}
