import { z } from "zod";
import { type Db, first, transaction } from "../../db/index";
import {
  audit,
  ensure,
  grant,
  limit,
  lockGrant,
  origin,
  requireSubscription,
  scopes,
  type Actor,
  type Scope,
} from "../security";
import { cloud } from "../deployment";
import { endOtherBrowsers } from "../grants";
import { roles, type Locale, type Plan, type Cadence } from "../../contracts/cloud";
import { enforceInventory, monthOf, overviewUsage } from "./quotas";
import { enqueue, mailEnabled } from "./mail";
import { validAddress } from "./email";

export function requireOwner(actor: Actor) {
  ensure(
    cloud() &&
      actor.kind === "session" &&
      actor.role === "owner" &&
      !actor.brandId &&
      !actor.accountIds &&
      actor.scopes.includes("admin"),
    "forbidden",
    403,
  );
}
export function addresses(name: string) {
  return (process.env[name] ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
}
export const operator = (email: string) => cloud() && addresses("CLOUD_OPERATORS").includes(email);
// First enrollment for an internal tester, without global operator access.
// Never bypass an active checkout or widen access on a live installation.
export const pilot = (email: string) =>
  cloud() &&
  process.env.CLOUD_REGISTRATION === "closed" &&
  process.env.CLOUD_BILLING_MODE === "off" &&
  process.env.DISABLE_DELIVERIES === "true" &&
  addresses("CLOUD_PILOTS").includes(email);
export const reviewUntil = (email: string) => {
  const expires = new Date(process.env.CLOUD_REVIEW_UNTIL ?? "");
  if (addresses("CLOUD_REVIEWERS").includes(email) && expires.getTime() > Date.now()) return expires;
};
// A provider review is a temporary, named exception to the paywall and
// network allowlist. It must not be delegated to other accounts.
async function memberAllowed(db: Db, id: string, email: string) {
  const row = await first(db, "SELECT status FROM cloud_workspaces WHERE workspace_id=$1", [id]);
  ensure(row && (row.status !== "review" || reviewUntil(email) || operator(email)), "forbidden", 403);
}
export async function makeWorkspace(
  db: Db,
  userId: string,
  name: string,
  locale: Locale,
  initial?: { email: string },
) {
  const paused = !!initial && pilot(initial.email);
  const internal = paused || (initial && operator(initial.email));
  const until = !internal && initial ? reviewUntil(initial.email) : undefined;
  // A later restart with the global stop removed must not drain a test calendar.
  const row = await first<{ id: string }>(
    db,
    "INSERT INTO workspaces(name,paused) VALUES($1,$2) RETURNING id",
    [name, paused],
  );
  await db.query("INSERT INTO memberships(workspace_id,user_id,role) VALUES($1,$2,'owner')", [
    row!.id,
    userId,
  ]);
  await db.query(
    "INSERT INTO cloud_workspaces(workspace_id,status,plan,locale,paid_until) VALUES($1,$2,$3,$4,$5)",
    [
      row!.id,
      internal ? "internal" : until ? "review" : "pending",
      internal ? "agency" : "creator",
      locale,
      until ?? null,
    ],
  );
  return row!.id;
}
export async function openWorkspace(db: Db, userId: string, workspaceId: string) {
  const membership = await first<{ role: string; brand_id: string | null }>(
    db,
    `
 SELECT m.role,m.brand_id FROM memberships m JOIN cloud_workspaces c USING(workspace_id)
 WHERE user_id=$1 AND workspace_id=$2 AND m.removed_at IS NULL AND c.closing_at IS NULL
 FOR SHARE OF c,m`,
    [userId, workspaceId],
  );
  ensure(membership, "workspace_unavailable", 403);
  const rights: Scope[] =
    membership.role === "viewer"
      ? ["read", "analytics"]
      : membership.role === "editor"
        ? [...scopes]
        : [...scopes, "admin"];
  return grant(
    db,
    { userId, workspaceId },
    {
      kind: "session",
      label: "Web",
      scopes: rights,
      brandId: membership.brand_id ?? undefined,
      audience: "web",
      seconds: 43200,
    },
  );
}

type Summary = {
  workspaceId: string;
  name: string;
  role: string;
  plan: Plan;
  cadence: Cadence;
  status: string;
  enabled: boolean;
  until: Date | null;
  cancelAtEnd: boolean;
  hasCustomer: boolean;
  contractId: string | null;
  suspended: boolean;
};
export async function accountOverview(actor: Actor) {
  ensure(cloud() && actor.kind === "session", "forbidden", 403);
  return transaction(async (db) => {
    await lockGrant(db, actor, undefined, "account");
    const spaces = (
      await db.query<Summary>(
        `
 SELECT w.id AS "workspaceId",w.name,m.role,c.plan,c.cadence,c.status,workspace_available(w.id,true) AS enabled,
 c.paid_until AS until,c.cancel_at_end AS "cancelAtEnd",c.customer_id IS NOT NULL AS "hasCustomer",CASE WHEN m.role='owner' THEN c.contract_id END AS "contractId",c.suspended_at IS NOT NULL AS suspended
 FROM memberships m JOIN workspaces w ON w.id=m.workspace_id JOIN cloud_workspaces c ON c.workspace_id=w.id
 WHERE m.user_id=$1 AND m.removed_at IS NULL AND c.closing_at IS NULL ORDER BY w.created_at,w.id`,
        [actor.userId],
      )
    ).rows;
    const current = spaces.find((item) => item.workspaceId === actor.workspaceId);
    ensure(current, "workspace_unavailable", 403);
    const invitations = (
      await db.query<{ id: string; name: string; role: string; brand: string | null }>(
        `
 SELECT i.id,w.name,i.role,b.name AS brand FROM cloud_invitations i JOIN workspaces w ON w.id=i.workspace_id
 LEFT JOIN brands b ON b.id=i.brand_id WHERE i.email=$1 AND i.expires_at>now() AND workspace_available(i.workspace_id,true)`,
        [actor.email],
      )
    ).rows;
    const owner = actor.role === "owner";
    const id = actor.workspaceId;
    const members = owner
      ? (
          await db.query<{
            id: string;
            email: string;
            role: string;
            brand: string | null;
            pending: boolean;
          }>(
            `
 SELECT m.user_id AS id,u.email,m.role,b.name AS brand,false AS pending FROM memberships m JOIN users u ON u.id=m.user_id
 LEFT JOIN brands b ON b.id=m.brand_id WHERE m.workspace_id=$1 AND m.removed_at IS NULL
 UNION ALL SELECT i.id,i.email,i.role,b.name,true FROM cloud_invitations i LEFT JOIN brands b ON b.id=i.brand_id WHERE i.workspace_id=$1 AND i.expires_at>now()
 ORDER BY pending,email`,
            [id],
          )
        ).rows
      : [];
    const brands = owner
      ? (
          await db.query<{ id: string; name: string }>(
            "SELECT id,name FROM brands WHERE workspace_id=$1 ORDER BY name",
            [id],
          )
        ).rows
      : [];
    const usage = owner
      ? {
          brands: brands.length,
          members: members.length,
          ...(await overviewUsage(db, id, monthOf(new Date()), current.status === "trialing")),
        }
      : undefined;
    return {
      current,
      usage,
      members,
      brands,
      spaces: spaces.map(({ workspaceId, name, role }) => ({ workspaceId, name, role })),
      invitations,
      operator: current.status === "internal" && owner && operator(actor.email),
    };
  });
}
export type AccountOverview = Awaited<ReturnType<typeof accountOverview>>;
const name = z
  .string()
  .trim()
  .min(1)
  .max(70)
  .regex(/^[^\p{Cc}<>]+$/u);
const commands = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("end_other_sessions") }),
  z.strictObject({ action: z.literal("switch"), id: z.uuid() }),
  z.strictObject({ action: z.literal("create"), name, locale: z.enum(["en", "es"]) }),
  z.strictObject({ action: z.literal("rename"), name }),
  z.strictObject({
    action: z.literal("invite"),
    email: z.string(),
    role: z.enum(roles),
    brandId: z.uuid().optional(),
    locale: z.enum(["en", "es"]),
  }),
  z.strictObject({ action: z.literal("revoke_invite"), id: z.uuid() }),
  z.strictObject({ action: z.literal("accept"), id: z.uuid() }),
  z.strictObject({ action: z.literal("decline"), id: z.uuid() }),
  z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
]);
export async function withdraw(db: Db, id: string, userId: string) {
  const member = await first(
    db,
    "UPDATE memberships SET removed_at=now() WHERE workspace_id=$1 AND user_id=$2 AND removed_at IS NULL AND role<>'owner' RETURNING user_id,role",
    [id, userId],
  );
  ensure(member);
  await db.query("DELETE FROM auth_flows WHERE workspace_id=$1 AND user_id=$2", [id, userId]);
  await db.query(
    `UPDATE access_grants SET revoked_at=coalesce(revoked_at,now()),withdrawn_at=now()
 WHERE workspace_id=$1 AND user_id=$2 AND withdrawn_at IS NULL`,
    [id, userId],
  );
  if (member.role === "admin") {
    // Older endpoints have no approver. On an admin's removal they also
    // require explicit re-approval before receiving any more events.
    await db.query(
      `WITH paused AS (
      UPDATE webhooks SET active=false,last_error='approval_revoked'
      WHERE workspace_id=$1 AND active AND (approved_by=$2 OR approved_by IS NULL) RETURNING id
    ) UPDATE webhook_deliveries SET next_at=NULL WHERE next_at IS NOT NULL AND webhook_id IN (SELECT id FROM paused)`,
      [id, userId],
    );
  }
  for (const table of ["recurrences", "rss_feeds"])
    await db.query(
      `UPDATE ${table} SET state='paused',${table === "recurrences" ? "next_at=NULL," : "lease_until=NULL,"}last_error='approval_revoked'
 WHERE workspace_id=$1 AND state='active' AND grant_id IN (SELECT id FROM access_grants WHERE workspace_id=$1 AND user_id=$2)`,
      [id, userId],
    );
  await db.query(
    `UPDATE post_targets t SET state='action_required',error_code='approval_revoked',run_at=NULL
 FROM approvals ok WHERE t.workspace_id=$1 AND t.post_id=ok.post_id AND t.revision=ok.revision
 AND t.state='queued' AND ok.invalidated_at IS NULL AND EXISTS (SELECT 1 FROM access_grants g WHERE g.workspace_id=$1 AND g.user_id=$2 AND g.id IN (ok.grant_id,t.retry_grant_id))`,
    [id, userId],
  );
}
async function cancelInviteMail(db: Db, id: string) {
  await db.query("DELETE FROM cloud_mail WHERE dedupe=$1 AND sent_at IS NULL", ["invitation:" + id]);
}
export async function team(actor: Actor, raw: unknown): Promise<{ token?: string; ended?: number }> {
  ensure(cloud() && actor.kind === "session", "forbidden", 403);
  const input = commands.parse(raw);
  await limit("team:" + actor.userId, 30);
  if (input.action === "invite") await limit("invite:" + actor.workspaceId, 20, 3600);
  return transaction(async (db) => {
    const id = actor.workspaceId;
    await db.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [actor.userId]);
    await lockGrant(db, actor, undefined, "account");
    if (input.action === "end_other_sessions") {
      const result = await endOtherBrowsers(db, actor);
      await audit(db, actor, input.action, actor.userId);
      return result;
    }
    const change = async (next: string) => {
      const session = await openWorkspace(db, actor.userId, next);
      await db.query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [actor.grantId]);
      // The old team must not learn which other workspace the user joined.
      await audit(db, actor, "workspace_" + input.action);
      return { token: session.token };
    };
    if (input.action === "switch") return change(input.id);
    if (input.action === "create") {
      const count = await first(
        db,
        "SELECT count(*)::int AS n FROM memberships WHERE user_id=$1 AND role='owner' AND removed_at IS NULL",
        [actor.userId],
      );
      ensure(count!.n < 25, "workspace_limit", 409);
      return change(await makeWorkspace(db, actor.userId, input.name, input.locale));
    }
    if (input.action === "accept" || input.action === "decline") {
      // Lock in the same order as replacement and closure. Then recheck
      // the exact invitation and address in a fresh statement.
      const current = await first(
        db,
        `SELECT 1 FROM cloud_workspaces c JOIN cloud_invitations i USING(workspace_id)
        WHERE i.id=$1 AND i.email=$2 AND c.closing_at IS NULL FOR UPDATE OF c`,
        [input.id, actor.email],
      );
      ensure(current);
      const invite = await first(
        db,
        `DELETE FROM cloud_invitations WHERE id=$1 AND email=$2 AND expires_at>clock_timestamp() RETURNING workspace_id,role,brand_id`,
        [input.id, actor.email],
      );
      ensure(invite);
      await cancelInviteMail(db, input.id);
      if (input.action === "decline") return {};
      await memberAllowed(db, invite.workspace_id, actor.email);
      const inserted = await db.query(
        `INSERT INTO memberships(workspace_id,user_id,role,brand_id) VALUES($1,$2,$3,$4)
   ON CONFLICT(workspace_id,user_id) DO UPDATE SET role=excluded.role,brand_id=excluded.brand_id,removed_at=NULL,assigned_at=now() WHERE memberships.removed_at IS NOT NULL`,
        [invite.workspace_id, actor.userId, invite.role, invite.brand_id],
      );
      ensure(inserted.rowCount, "already_member", 409);
      await enforceInventory(db, invite.workspace_id, "members");
      await db.query(
        "INSERT INTO audit_events(workspace_id,action,subject_id,outcome) VALUES ($1,'invitation_accepted',$2,'success')",
        [invite.workspace_id, actor.userId],
      );
      return change(invite.workspace_id);
    }
    requireOwner(actor);
    if (input.action === "invite") {
      await db.query("SELECT 1 FROM cloud_workspaces WHERE workspace_id=$1 FOR UPDATE", [id]);
      await requireSubscription(db, id);
      ensure(mailEnabled(), "email_unavailable", 503);
      const email = validAddress(input.email);
      await memberAllowed(db, id, email);
      ensure(input.role !== "admin" || !input.brandId, "invalid_input", 400);
      if (input.brandId)
        ensure(
          await first(db, "SELECT 1 FROM brands WHERE workspace_id=$1 AND id=$2", [id, input.brandId]),
        );
      ensure(
        !(await first(
          db,
          `SELECT 1 FROM memberships m JOIN users u ON m.user_id=u.id WHERE m.workspace_id=$1 AND m.removed_at IS NULL AND u.email=$2`,
          [id, email],
        )),
        "already_member",
        409,
      );
      const previous = await first(
        db,
        "DELETE FROM cloud_invitations WHERE workspace_id=$1 AND email=$2 RETURNING id",
        [id, email],
      );
      if (previous) await cancelInviteMail(db, previous.id);
      const invite = await first(
        db,
        `INSERT INTO cloud_invitations(workspace_id,invited_by,email,role,brand_id,expires_at)
   VALUES($1,$2,$3,$4,$5,now()+interval '72 hours') RETURNING id`,
        [id, actor.userId, email, input.role, input.brandId],
      );
      await enforceInventory(db, id, "members");
      const es = input.locale === "es";
      await enqueue(
        db,
        "invitation",
        {
          to: email,
          subject: es ? "Invitación a LoroPost" : "Invitation to LoroPost",
          text: es
            ? `Tienes una invitación a un espacio de LoroPost. Entra con esta dirección y revisa la invitación en las próximas 72 horas. ${origin()}/?cloud=team`
            : `You have an invitation to a LoroPost workspace. Sign in with this address to review it within 72 hours. ${origin()}/?cloud=team`,
        },
        { workspaceId: id, dedupe: "invitation:" + invite!.id },
      );
      await audit(db, actor, "invite_member", invite!.id);
    } else if (input.action === "remove") {
      await withdraw(db, id, input.id);
      await audit(db, actor, "remove_member", input.id);
    } else if (input.action === "revoke_invite") {
      ensure(
        (
          await db.query("DELETE FROM cloud_invitations WHERE workspace_id=$1 AND id=$2", [
            id,
            input.id,
          ])
        ).rowCount,
      );
      await cancelInviteMail(db, input.id);
      await audit(db, actor, "revoke_invite", input.id);
    } else {
      await db.query("UPDATE workspaces SET name=$2 WHERE id=$1", [id, input.name]);
      await audit(db, actor, "rename_workspace", id);
    }
    return {};
  });
}
