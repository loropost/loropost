import { first, type Db } from "../../db/index";
import { liveNetworks } from "../security";
import { cloud } from "../deployment";

// Internal users may connect a review app without permission to automate
// posting. Enforce the separate LinkedIn decision on every delivery path.
export const publishingNetworks = () =>
  liveNetworks().filter(
    (network) =>
      !cloud() || network !== "linkedin" || process.env.CLOUD_LINKEDIN_SCHEDULING_APPROVED === "true",
  );

// Being configured for review never implies public availability.
export function approvedNetworks() {
  const reviewed = (process.env.CLOUD_PUBLIC_PROVIDERS ?? "").split(",").map((value) => value.trim());
  return publishingNetworks().filter(
    (network) =>
      reviewed.includes(network) &&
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

// The application and workers may roll out separately. The application
// decides whether a new post is allowed. Only a recent worker heartbeat
// can confirm that a queued post has a dispatcher for this workspace.
export function workspacePublishing(status?: string | null) {
  if (!cloud()) return publishingNetworks();
  if (!status) return [];
  return ["review", "internal"].includes(status) ? publishingNetworks() : approvedNetworks();
}

// Shared by the calendar, overview and monitoring. A self-hosted workspace
// has no cloud_workspaces row. Only managed customers need public coverage.
export const workerNetworks = `CASE WHEN coverage.status NOT IN ('internal','review')
  THEN worker.public_networks ELSE worker.live_networks END`;
