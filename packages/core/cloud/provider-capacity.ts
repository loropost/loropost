import { Temporal } from "@js-temporal/polyfill";
import type { Network } from "../../contracts/index";
import { first, transaction, type Db } from "../../db/index";
import type { Delivery } from "../../providers/delivery";
import { instagramCapacity } from "../../providers/instagram-capacity";
import { ProviderError } from "../../providers/http";
import { accessToken } from "../../providers/tokens";
import { cloud } from "../deployment";
import { AppError, digest, ensure } from "../security";

type Reading = Awaited<ReturnType<typeof instagramCapacity>>;
type Booking = { id: string; network: Network; remoteId: string; runAt: Date };
export type Destination = Booking & {
  workspaceId: string;
  brandId: string;
  accountId: string;
  grantId: string | null;
  authorizationVersion?: number;
  simulated: boolean;
};

const day = 86400000;
function ceiling(key: string, fallback: number) {
  const value = Number(process.env[key] ?? fallback);
  ensure(Number.isSafeInteger(value) && value > 0, "invalid_configuration", 503);
  return value;
}

async function remoteUsage(remoteId: string, token: string, at: Date) {
  try {
    return await instagramCapacity(remoteId, token, at);
  } catch (error) {
    if (error instanceof ProviderError && ["reconnect", "permission_denied"].includes(error.kind))
      throw error;
    throw new AppError("instagram_capacity_unavailable", 503);
  }
}

// Include later bookings when inserting into an earlier gap. Every window
// that changes must contain the candidate. A point exactly one period away
// is outside the window. Rows with equal timestamps all count.
type Point = { at: number; count: number };
function checkWindows(points: Point[], at: number, span: number, limit: number, code: string) {
  let total = 0,
    start = 0;
  points.sort((a, b) => a.at - b.at);
  for (const point of points) {
    while (point.at - points[start].at >= span) total -= points[start++].count;
    total += point.count;
    if (point.at >= at) ensure(total <= limit, code, 409);
  }
}

async function calendarUsage(db: Db, network: "youtube" | "linkedin", subject: string, at: Date) {
  const youtube = network === "youtube";
  const start = Temporal.Instant.fromEpochMilliseconds(at.getTime())
    .toZonedDateTimeISO(youtube ? "America/Los_Angeles" : "UTC")
    .startOfDay();
  // A Pacific calendar day can last 23 or 25 hours.
  const row = await first<{ total: number; personal: number }>(
    db,
    `SELECT count(*)::int AS total,count(*) FILTER(WHERE subject=$2)::int AS personal
     FROM cloud_provider_slots WHERE network=$1 AND slot_at>=$3 AND slot_at<$4`,
    [
      network,
      subject,
      new Date(start.epochMilliseconds),
      new Date(start.add({ days: 1 }).epochMilliseconds),
    ],
  );
  return {
    used: row!.total,
    personal: row!.personal,
    max: youtube
      ? ceiling("CLOUD_YOUTUBE_DAILY_UPLOADS", 100)
      : ceiling("CLOUD_LINKEDIN_APP_POSTS", 100000),
  };
}

async function calendarDay(db: Db, network: "youtube" | "linkedin", subject: string, at: Date) {
  const usage = await calendarUsage(db, network, subject, at);
  ensure(usage.used < usage.max, network + "_capacity", 409);
  if (network === "linkedin")
    ensure(usage.personal < ceiling("CLOUD_LINKEDIN_MEMBER_POSTS", 150), "linkedin_capacity", 409);
}

function creatorCap() {
  const cap = ceiling("CLOUD_TIKTOK_CREATOR_LIMIT", 5);
  return process.env.TIKTOK_AUDITED === "true" ? cap : Math.min(cap, 5);
}

async function creatorWindow(db: Db, subject: string, at: number) {
  // A new creator is active throughout [at, at + 24 h). Exclude its other
  // posts. For everyone else the last earlier post and the first later post
  // suffice. Overlapping intervals for the same creator count just once.
  // Compute the peak in PostgreSQL so only a boolean crosses the network.
  const row = await first<{ available: boolean }>(
    db,
    `WITH creators AS (
    SELECT max(slot_at) FILTER(WHERE slot_at<=$1) + interval '24 hours' AS leaves,
           min(slot_at) FILTER(WHERE slot_at>$1) AS enters
    FROM cloud_provider_slots
    WHERE network='tiktok' AND subject<>$2 AND slot_at>$3 AND slot_at<$4
    GROUP BY subject
  ), summary AS (
    SELECT count(leaves) AS active, count(*) AS total FROM creators
  ), changes AS (
    SELECT sum(change) OVER(ORDER BY moment RANGE UNBOUNDED PRECEDING) AS delta
    FROM creators CROSS JOIN LATERAL (VALUES (leaves,-1),(enters,1)) event(moment,change)
    WHERE moment IS NOT NULL AND (leaves IS NULL OR enters IS NULL OR leaves<enters)
  )
  SELECT CASE WHEN total<$5 THEN true WHEN active>=$5 THEN false
    ELSE active + (SELECT greatest(0,max(delta)) FROM changes)<$5 END AS available
  FROM summary`,
    [new Date(at), subject, new Date(at - day), new Date(at + day), creatorCap()],
  );
  ensure(row?.available, "tiktok_creator_capacity", 409);
}

async function rolling(db: Db, network: Network, subject: string, at: number, ig?: Reading) {
  const span = ig ? ig.duration * 1000 : day;
  const direct = process.env.TIKTOK_MODE === "direct";
  const limit =
    ig?.max ?? (network === "facebook" ? 30 : direct ? ceiling("CLOUD_TIKTOK_POSTS", 15) : 5);
  const history = await db.query<{ slot_at: Date; confirmed: boolean }>(
    `SELECT slot_at,confirmed FROM cloud_provider_slots
     WHERE network=$1 AND subject=$2 AND slot_at>$3 AND slot_at<$4`,
    [network, subject, new Date(at - span), new Date(at + span)],
  );
  const points = [{ at, count: 1 }];
  let confirmed = 0;
  for (const row of history.rows) {
    const timestamp = row.slot_at.getTime();
    if (ig && row.confirmed && timestamp >= ig.since && timestamp < ig.observed) confirmed++;
    points.push({ at: timestamp, count: 1 });
  }
  // The provider includes our acknowledged writes. Leave unknown attempts
  // charged locally and assume any other historical posts happened recently.
  if (ig && ig.usage > confirmed && ig.observed > at - span)
    points.push({ at: Math.min(at, ig.observed), count: ig.usage - confirmed });
  checkWindows(points, at, span, limit, network + "_capacity");
  if (network === "tiktok" && direct) await creatorWindow(db, subject, at);
}

async function admit(db: Db, slot: Booking, spent: boolean, ig?: Reading) {
  const { network, id, remoteId } = slot;
  ensure(network !== "instagram" || ig, "instagram_capacity_unavailable", 503);
  const subject = digest(network + ":" + remoteId);
  // Shared app budgets span all workspaces. Meta budgets are per profile.
  const key =
    "provider-capacity:" + (network === "instagram" || network === "facebook" ? subject : network);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
  const at = spent ? new Date() : slot.runAt;
  if (spent) await db.query("DELETE FROM cloud_provider_slots WHERE target_id=$1 AND NOT spent", [id]);
  if (network === "youtube" || network === "linkedin") await calendarDay(db, network, subject, at);
  else await rolling(db, network, subject, at.getTime(), ig);
  await db.query(
    `INSERT INTO cloud_provider_slots(target_id,network,subject,slot_at,spent) VALUES($1,$2,$3,$4,$5)`,
    [id, network, subject, at, spent],
  );
}

import type { ReadOutside } from "../checked-transaction";

// Book the entire batch in a fixed order even when two calendars list the
// same destinations in reverse. IDs generated by a rolled-back draft are
// deliberately excluded from the identity of a read.
function profileKey(row: Destination, now: number) {
  const at = row.runAt.getTime();
  // Meta reports seconds and caps the supported period at two days.
  const window = at <= now ? "now" : at >= now + 2 * day ? "future" : Math.floor(at / 1000);
  return JSON.stringify([
    row.workspaceId,
    row.brandId,
    row.accountId,
    row.remoteId,
    row.grantId,
    row.authorizationVersion,
    window,
  ]);
}
async function readProfiles(profiles: Map<string, Destination>) {
  const entries = Array.from(profiles);
  const readings = new Map<string, Reading>();
  for (let i = 0; i < entries.length; i += 4) {
    // Share credential reads only within the concurrent group. Recheck
    // the profile before starting the next group after network I/O.
    const tokens = new Map<string, Promise<string>>();
    const results = await Promise.allSettled(
      entries.slice(i, i + 4).map(async ([key, row]) => {
        // Persist rotated credentials in their own transaction even if a quota
        // or a competing calendar change later rejects the schedule.
        const grant = JSON.stringify([row.accountId, row.grantId, row.authorizationVersion]);
        let token = tokens.get(grant);
        if (!token) {
          token = accessToken(row, undefined, "publish");
          tokens.set(grant, token);
        }
        readings.set(key, await remoteUsage(row.remoteId, await token, row.runAt));
      }),
    );
    for (const result of results)
      if (result.status === "rejected") {
        const error: unknown = result.reason;
        if (error instanceof ProviderError)
          throw new AppError(
            error.kind === "reconnect" || error.kind === "permission_denied"
              ? error.kind
              : "instagram_capacity_unavailable",
            409,
          );
        throw error;
      }
  }
  return readings;
}
export async function reserveProviderSlots(db: Db, destinations: Destination[], outside?: ReadOutside) {
  if (!cloud()) return;
  const real = destinations
    .filter((row) => !row.simulated)
    .sort(
      (a, b) =>
        a.network.localeCompare(b.network) ||
        a.remoteId.localeCompare(b.remoteId) ||
        a.runAt.getTime() - b.runAt.getTime(),
    );
  const now = Date.now();
  const profiles = new Map<string, Destination>();
  for (const row of real) if (row.network === "instagram") profiles.set(profileKey(row, now), row);
  let readings: Map<string, Reading> | undefined;
  if (profiles.size) {
    ensure(outside, "instagram_capacity_unavailable", 503);
    readings = outside(JSON.stringify(Array.from(profiles.keys()).sort()), () =>
      readProfiles(profiles),
    );
    for (const reading of readings.values())
      ensure(now - reading.observed < 60000, "instagram_capacity_unavailable", 503);
  }
  for (const slot of real) await admit(db, slot, false, readings?.get(profileKey(slot, now)));
}

// Call only at the billable provider write, never on a poll, a comment,
// a chunk of an existing upload or a read-only reconciliation.
export async function spendProviderSlot(task: Delivery, token: string) {
  if (!cloud() || task.simulated) return;
  await task.check();
  const ig =
    task.network === "instagram" ? await remoteUsage(task.remoteId, token, new Date()) : undefined;
  await transaction(async (db) => {
    const current = await first(
      db,
      `SELECT 1 FROM post_targets t JOIN social_accounts a ON a.id=t.account_id
       WHERE t.id=$1 AND t.lease_id=$2 AND t.lease_until>clock_timestamp() AND t.state='sending'
       AND a.id=$3 AND a.remote_id=$4 AND a.grant_id=$5 AND a.network=$6 AND a.state='active'
       AND t.workspace_id=$7 AND t.brand_id=$8 AND ($9::int IS NULL OR a.authorization_version=$9)
       AND workspace_available(t.workspace_id,true) FOR UPDATE OF t`,
      [
        task.id,
        task.lease,
        task.accountId,
        task.remoteId,
        task.grantId,
        task.network,
        task.workspaceId,
        task.brandId,
        task.authorizationVersion,
      ],
    );
    ensure(current, "lease_lost", 409);
    await admit(db, task, true, ig);
  });
}

// Aggregate only. No account IDs, dates of other customers' posts or content.
export async function capacityOverview(db: Db) {
  const now = new Date();
  const totals: { network: Network; used: number; max: number }[] = [];
  for (const network of ["youtube", "linkedin"] as const) {
    const { used, max } = await calendarUsage(db, network, "", now);
    totals.push({ network, used, max });
  }
  if (process.env.TIKTOK_MODE === "direct") {
    const row = await first<{ creators: number }>(
      db,
      "SELECT count(DISTINCT subject)::int AS creators FROM cloud_provider_slots WHERE network='tiktok' AND slot_at>$1 AND slot_at<=$2",
      [new Date(now.getTime() - day), now],
    );
    totals.push({ network: "tiktok", used: row!.creators, max: creatorCap() });
  }
  return totals;
}
