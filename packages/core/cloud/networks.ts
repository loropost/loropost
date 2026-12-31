import { first, type Db } from "../../db/index";
import { liveNetworks } from "../security";
import { cloud } from "../deployment";

// Being configured for review never implies public availability.
export function approvedNetworks() {
  const reviewed = (process.env.CLOUD_PUBLIC_PROVIDERS ?? "").split(",").map((value) => value.trim());
  return liveNetworks().filter(
    (network) =>
      reviewed.includes(network) &&
      (network !== "linkedin" || process.env.CLOUD_LINKEDIN_SCHEDULING_APPROVED === "true") &&
      (network !== "tiktok" ||
        process.env.TIKTOK_MODE !== "direct" ||
        process.env.TIKTOK_AUDITED === "true"),
  );
}
export async function workspaceNetworks(db: Db, id: string) {
  if (!cloud()) return liveNetworks();
  const enabled = await first(
    db,
    "SELECT status FROM cloud_workspaces WHERE workspace_id=$1 AND workspace_available(workspace_id,true)",
    [id],
  );
  return enabled
    ? ["review", "internal"].includes(enabled.status)
      ? liveNetworks()
      : approvedNetworks()
    : [];
}
