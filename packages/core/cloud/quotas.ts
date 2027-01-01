import { plans, limitsFor, gigabyte, type Plan } from "../../contracts/cloud";
import { allMedia, effectiveContent, type Content } from "../../contracts/index";
import { first, type Db } from "../../db/index";
import { ensure, requireSubscription, limit, origin } from "../security";
import { mailEnabled, enqueue } from "./mail";
import { cloud } from "../deployment";
import { reserveProviderSlots, type Destination } from "./provider-capacity";

// Count commercial usage separately from storage bills. A retry or a preview
// has no independent cost to the customer. UTC months are common to all brands.
export const monthOf = (date: Date) => date.toISOString().slice(0, 7) + "-01";

async function capacity(db: Db, id: string) {
  const row = await first<{ plan: Plan; status: string }>(
    db,
    "SELECT plan,status FROM cloud_workspaces WHERE workspace_id=$1 FOR UPDATE",
    [id],
  );
  ensure(row, "subscription_required", 402);
  await requireSubscription(db, id);
  return limitsFor(row.plan, row.status);
}
export async function machineLimit(db: Db, id: string) {
  const row = await first<{ plan: Plan }>(
    db,
    "SELECT plan FROM cloud_workspaces WHERE workspace_id=$1",
    [id],
  );
  ensure(row, "subscription_required", 402);
  await limit("workspace-api:" + id, plans[row.plan].requests, 60, db);
}
const counts = {
  brands: "(SELECT count(*)::int FROM brands WHERE workspace_id=$1) brands",
  accounts:
    "(SELECT count(*)::int FROM social_accounts WHERE workspace_id=$1 AND state<>'disconnected') accounts",
  members:
    "(SELECT count(*)::int FROM memberships WHERE workspace_id=$1 AND removed_at IS NULL) + (SELECT count(*)::int FROM cloud_invitations WHERE workspace_id=$1 AND expires_at>now()) members",
  storage:
    "(SELECT coalesce(sum(size_bytes),0)::float8 FROM media_assets WHERE workspace_id=$1 AND status<>'deleted') storage",
};
type Resource = keyof typeof counts;
async function countResources<R extends Resource>(db: Db, id: string, keys: R[]) {
  const row = await first<Record<R, number>>(db, "SELECT " + keys.map((key) => counts[key]).join(","), [
    id,
  ]);
  return row!;
}
export const inventory = (db: Db, id: string) =>
  countResources(db, id, ["brands", "accounts", "members", "storage"]);
// The caller holds identity and account locks. Serialize with the same
// workspace lock as other inventory writers until the inserts commit.
export async function checkAccountCapacity(db: Db, id: string, additions: number) {
  if (!cloud()) return;
  const limits = await capacity(db, id);
  const usage = await countResources(db, id, ["accounts"]);
  const available = limits.accounts - usage.accounts;
  ensure(additions <= available, "accounts_quota", 409, { available: Math.max(0, available) });
}
export async function enforceInventory(db: Db, id: string, resource: Resource, ...also: Resource[]) {
  if (!cloud()) return;
  const limits = await capacity(db, id);
  const keys = [resource, ...also];
  const usage = await countResources(db, id, keys);
  for (const key of keys)
    ensure(usage[key] <= limits[key] * (key === "storage" ? gigabyte : 1), key + "_quota", 409);
}
type Usage = { sends: number; transfer: number };
// A trial shares its delivery allowance across months. Transfer always
// belongs to a single UTC month, including for a trial crossing month end.
const usageSql = `SELECT count(*) FILTER(WHERE kind='delivery')::int AS sends,
  coalesce(sum(bytes) FILTER(WHERE month=$2),0)::float8 AS transfer
  FROM cloud_usage WHERE workspace_id=$1 AND ($3::boolean OR month=$2)`;

export async function usageFor(db: Db, id: string, month: string, trial = false) {
  return (await first<Usage>(db, usageSql, [id, month, trial]))!;
}

export async function overviewUsage(db: Db, id: string, month: string, trial: boolean) {
  return (await first<Usage & { accounts: number; storage: number }>(
    db,
    `SELECT ${counts.accounts},${counts.storage},u.* FROM (${usageSql}) u`,
    [id, month, trial],
  ))!;
}
// Publish at most one warning per resource and threshold each UTC month.
async function warnUsage(
  db: Db,
  id: string,
  month: string,
  resource: "storage" | "transfer" | "sends",
  value: number,
  maximum: number,
) {
  if (!mailEnabled() || value < maximum * 0.8) return;
  const level = value >= maximum * 0.95 ? 95 : 80;
  const dedupe = ["quota", id, resource, month, level].join(":");
  const owner = await first(
    db,
    `SELECT u.email,c.locale,w.name FROM cloud_workspaces c JOIN workspaces w ON w.id=c.workspace_id
 JOIN memberships m ON m.workspace_id=c.workspace_id AND m.role='owner' AND m.removed_at IS NULL
 JOIN users u ON u.id=m.user_id WHERE c.workspace_id=$1 AND c.status IN ('active','trialing')
 AND NOT EXISTS(SELECT 1 FROM cloud_mail WHERE dedupe=$2)`,
    [id, dedupe],
  );
  if (!owner) return;
  const es = owner.locale === "es";
  const label = es
    ? { storage: "biblioteca", transfer: "uso mensual", sends: "envíos mensuales" }
    : { storage: "media library", transfer: "monthly usage", sends: "monthly deliveries" };
  const link = origin() + "/?cloud=billing";
  const period = resource === "storage" ? "" : " · " + month.slice(0, 7) + " UTC";
  await enqueue(
    db,
    "usage",
    {
      to: owner.email,
      subject: es ? "Revisa los límites de LoroPost" : "Review your LoroPost limits",
      text: es
        ? `Tu espacio «${owner.name}» ha alcanzado el ${level} % del límite de ${label[resource]}${period}. Se incluyen las reservas. Revisa el consumo en ${link}`
        : `Your workspace “${owner.name}” reached ${level}% of its ${label[resource]} allowance${period}, including reservations. Review usage at ${link}`,
    },
    { dedupe, workspaceId: id },
  );
}
export function deliveredBytes(
  variant: { mediaIds: string[]; coverId?: string },
  size: (id: string) => number | undefined,
) {
  const assets = new Set(variant.mediaIds);
  if (variant.coverId) assets.add(variant.coverId);
  let bytes = 0;
  for (const id of assets) {
    const length = size(id);
    ensure(length, "media_not_ready", 409);
    bytes += length;
  }
  return bytes;
}
async function checkMonth(db: Db, id: string, month: string, limits: ReturnType<typeof limitsFor>) {
  const usage = await usageFor(db, id, month, limits.trial);
  ensure(usage.sends <= limits.sends, limits.trial ? "trial_send_quota" : "send_quota", 409);
  ensure(usage.transfer <= limits.transfer * gigabyte, "transfer_quota", 409);
  if (!limits.trial) await warnUsage(db, id, month, "sends", usage.sends, limits.sends);
  await warnUsage(db, id, month, "transfer", usage.transfer, limits.transfer * gigabyte);
}
export async function reserveUpload(db: Db, id: string, mediaId: string, size: number) {
  if (!cloud()) return;
  const limits = await capacity(db, id);
  const month = monthOf(new Date());
  const { storage } = await countResources(db, id, ["storage"]);
  ensure(storage <= limits.storage * gigabyte, "storage_quota", 413);
  await warnUsage(db, id, month, "storage", storage, limits.storage * gigabyte);
  await db.query(
    "INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes) VALUES($1,$2,$3,'upload',$4)",
    [id, mediaId, month, size],
  );
  await checkMonth(db, id, month, limits);
}

export async function reserveDeliveries(
  db: Db,
  id: string,
  postId: string,
  revision: number,
  at: Date,
  content: Content,
  bookings?: Destination[],
  only?: string[],
) {
  if (!cloud()) return;
  const limits = await capacity(db, id);
  const month = monthOf(at);
  const rows = await db.query<Destination>(
    `
 SELECT t.id,t.account_id AS "accountId",a.network,t.workspace_id AS "workspaceId",t.brand_id AS "brandId",
 a.remote_id AS "remoteId",a.grant_id AS "grantId",a.authorization_version AS "authorizationVersion",b.simulated,t.run_at AS "runAt"
 FROM post_targets t JOIN social_accounts a ON t.account_id=a.id JOIN brands b ON b.id=t.brand_id
 WHERE t.workspace_id=$1 AND t.post_id=$2 AND t.revision=$3 AND t.state='queued' AND ($4::uuid[] IS NULL OR t.account_id=ANY($4))`,
    [id, postId, revision, only],
  );
  const assets = new Map(
    allMedia(content).length
      ? (
          await db.query<{ id: string; size_bytes: string; mime: string }>(
            `
 SELECT m.id,m.size_bytes,m.mime FROM post_media pm JOIN media_assets m ON pm.media_id=m.id
 WHERE pm.workspace_id=$1 AND pm.post_id=$2 AND pm.revision=$3`,
            [id, postId, revision],
          )
        ).rows.map((m) => [m.id, m] as const)
      : [],
  );
  ensure(rows.rowCount === (only ?? content.targets).length, "invalid_destination", 409);
  const slots: Destination[] = [];
  const reserved = rows.rows.map((row) => {
    const target = content.targets.find((t) => t.accountId === row.accountId);
    ensure(target, "invalid_destination", 409);
    const variant = effectiveContent(content, target, row.network);
    if (row.network !== "facebook" || assets.get(variant.mediaIds[0])?.mime === "video/mp4")
      slots.push(row);
    return {
      id: row.id,
      bytes: deliveredBytes(variant, (key) => Number(assets.get(key)?.size_bytes)),
    };
  });
  await db.query(
    `INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes)
 SELECT $1,id,$2,'delivery',bytes FROM jsonb_to_recordset($3::jsonb) AS t(id uuid,bytes bigint)
 ON CONFLICT(item_id) DO NOTHING`,
    [id, month, JSON.stringify(reserved)],
  );
  await checkMonth(db, id, month, limits);
  if (bookings) bookings.push(...slots);
  else await reserveProviderSlots(db, slots);
}
