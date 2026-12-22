import { disconnect, accessToken } from "../providers/tokens";
import { creatorInfo } from "../providers/tiktok";
import { directMode } from "../providers/accounts";
import { randomUUID } from "node:crypto";
import { pool, transaction, first, type Db } from "../db/index";
import { schemas, permissions, type Operation, type Input, type Brand } from "../contracts/index";
import {
  type Actor,
  requireScope,
  lockGrant,
  grant,
  ensure,
  audit,
  digest,
  publicError,
  demoEnabled,
  liveNetworks,
  limit,
} from "./security";
import { beginUpload, completeUpload, deleteMedia, listMedia, uploadUrl } from "./storage";
import { accountList, calendar, overview, postDetail } from "./queries";
import {
  saveDraft,
  deleteDraft,
  duplicate,
  cancel,
  batch,
  schedule,
  preview,
  retry,
  resolve,
  capabilities,
} from "./posts";
import { accountPermissions, type PermissionSource } from "../providers/permissions";
import { monitor } from "./monitor";
import { analytics, dashboard } from "./analytics";

type Context = { db: Db; actor: Actor; brand: Brand };
type Handlers = { [K in Operation]: (context: Context, input: Input<K>) => Promise<unknown> };
async function account(db: Db, actor: Actor, brandId: string, id: string) {
  const row = await first(
    db,
    "SELECT * FROM social_accounts WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 FOR UPDATE",
    [actor.workspaceId, brandId, id],
  );
  ensure(row);
  return row;
}
const handlers: Handlers = {
  async list_brands({ db, actor }) {
    const items = (
      await db.query(
        "SELECT id,name,timezone,simulated FROM brands WHERE workspace_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at,id",
        [actor.workspaceId, actor.brandId],
      )
    ).rows;
    return { items, demoEnabled: demoEnabled(), liveNetworks: liveNetworks() };
  },
  async list_accounts({ db, actor, brand }) {
    return { items: await accountList(db, actor, brand.id) };
  },
  async get_capabilities({ db, actor, brand }, input) {
    const accounts = await db.query<PermissionSource & { id: string }>(
      `SELECT a.id,a.network,a.state,g.scopes,g.scopes_verified AS verified
       FROM social_accounts a LEFT JOIN oauth_grants g ON g.id=a.grant_id AND g.revoked_at IS NULL
       WHERE a.workspace_id=$1 AND a.brand_id=$2 AND ($3::uuid[] IS NULL OR a.id=ANY($3)) AND ($4::uuid IS NULL OR a.id=$4)
       ORDER BY a.created_at,a.id`,
      [actor.workspaceId, brand.id, actor.accountIds, input.accountId],
    );
    return {
      items: accounts.rows.map((a) => ({
        accountId: a.id,
        state: a.state,
        ...capabilities(a.network, brand.simulated),
        ...accountPermissions(a, brand.simulated),
      })),
    };
  },
  async get_calendar({ db, actor }, input) {
    return calendar(db, actor, input);
  },
  async get_overview({ db, actor, brand }) {
    return overview(db, actor, brand.id);
  },
  async get_post({ db, actor, brand }, input) {
    return postDetail(db, actor, brand.id, input.postId);
  },
  async get_post_results({ db, actor, brand }, input) {
    return postDetail(db, actor, brand.id, input.postId);
  },
  async create_upload({ db, actor }, input) {
    return beginUpload(db, actor, input);
  },
  async complete_upload({ db, actor }, input) {
    return completeUpload(db, actor, input);
  },
  async list_media({ db, actor }, input) {
    return listMedia(db, actor, input);
  },
  async preview_import(context, input) {
    const { importDrafts } = await import("./import");
    return importDrafts(context, input, false);
  },
  async import_drafts(context, input) {
    const { importDrafts } = await import("./import");
    return importDrafts(context, input, true);
  },
  delete_draft(context, input) {
    return deleteDraft(context, input);
  },
  async delete_media({ db, actor }, input) {
    return deleteMedia(db, actor, input);
  },
  async create_draft(context, input) {
    return saveDraft(context, input.content);
  },
  async update_draft(context, input) {
    return saveDraft(context, input.content, input);
  },
  async duplicate_post(context, input) {
    return duplicate(context, input.postId);
  },
  async preview_post(context, input) {
    return preview(context, input);
  },
  async validate_post(context, input) {
    return preview(context, input);
  },
  async publish_now(context, input) {
    return schedule(
      context,
      { ...input, at: new Date().toISOString(), timezone: context.brand.timezone },
      false,
      true,
    );
  },
  async schedule_post(context, input) {
    return schedule(context, input);
  },
  async reschedule_post(context, input) {
    return schedule(context, input, true);
  },
  async preview_bulk(context, input) {
    return batch(context, input.rows, false);
  },
  async bulk_schedule(context, input) {
    return batch(context, input.rows, true);
  },
  async cancel_schedule(context, input) {
    return cancel(context, input);
  },
  async retry_failed_targets(context, input) {
    return retry(context, input);
  },
  async resolve_target(context, input) {
    return resolve(context, input);
  },
  async get_analytics({ db, actor }, input) {
    return analytics(db, actor, input, "get_analytics");
  },
  async get_timeseries({ db, actor }, input) {
    return analytics(db, actor, input, "get_timeseries");
  },
  async get_top_posts({ db, actor }, input) {
    return analytics(db, actor, input, "get_top_posts");
  },
  async export_analytics({ db, actor }, input) {
    return analytics(db, actor, input, "export_analytics");
  },
  async get_analytics_dashboard({ db, actor }, input) {
    return dashboard(db, actor, input, false);
  },
  async export_analytics_dashboard({ db, actor }, input) {
    return dashboard(db, actor, input, true);
  },
  async get_sync_status({ db, actor, brand }) {
    return { items: await accountList(db, actor, brand.id) };
  },
  async create_brand({ db, actor }, input) {
    if (input.simulated) ensure(demoEnabled(), "simulation_disabled", 403);
    ensure(!input.examples || input.simulated, "sampleOnly", 422);
    const created = await first<Brand>(
      db,
      "INSERT INTO brands(workspace_id,name,timezone,simulated) VALUES ($1,$2,$3,$4) RETURNING id,name,timezone,simulated",
      [actor.workspaceId, input.name, input.timezone, input.simulated],
    );
    ensure(created);
    if (input.examples) {
      const { fillExample } = await import("./demo");
      await fillExample(db, actor, created);
    }
    return created;
  },
  async update_brand({ db, actor, brand }, input) {
    return first(
      db,
      "UPDATE brands SET name=$3,timezone=$4 WHERE workspace_id=$1 AND id=$2 RETURNING id,name,timezone,simulated",
      [actor.workspaceId, brand.id, input.name, input.timezone],
    );
  },
  async add_simulated_account({ db, actor, brand }, input) {
    ensure(brand.simulated && demoEnabled(), "simulation_disabled", 403);
    return first(
      db,
      "INSERT INTO social_accounts(workspace_id,brand_id,network,remote_id,name,behavior) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,name,network,state,behavior",
      [actor.workspaceId, brand.id, input.network, randomUUID(), input.name, input.behavior],
    );
  },
  async pause_workspace({ db, actor }, input) {
    return first(db, "UPDATE workspaces SET paused=$2 WHERE id=$1 RETURNING paused", [
      actor.workspaceId,
      input.paused,
    ]);
  },
  async pause_account({ db, actor, brand }, input) {
    const row = await account(db, actor, brand.id, input.accountId);
    ensure(["active", "paused"].includes(row.state), "reconnect", 409);
    return first(
      db,
      "UPDATE social_accounts SET state=$2,sync_lease_id=NULL,sync_lease_until=NULL,next_sync_at=coalesce(next_sync_at,now()) WHERE id=$1 RETURNING id,state",
      [row.id, input.paused ? "paused" : "active"],
    );
  },
  async sync_account({ db, actor, brand }, input) {
    const row = await account(db, actor, brand.id, input.accountId);
    ensure(row.state === "active", "account_unavailable", 409);
    if (!brand.simulated) {
      await limit("metrics:" + row.id, 4, 300, db);
      ensure(
        row.sync_error !== "rate_limited" || !row.next_sync_at || row.next_sync_at <= new Date(),
        "rate_limited",
        429,
      );
    }
    await db.query("UPDATE social_accounts SET next_sync_at=now() WHERE id=$1", [row.id]);
    return { id: row.id, status: "queued" };
  },
  async disconnect_account({ db, actor, brand }, input) {
    const row = await account(db, actor, brand.id, input.accountId);
    return disconnect(db, row.id);
  },
  async get_creator_info({ db, actor, brand }, input) {
    const row = await account(db, actor, brand.id, input.accountId);
    ensure(
      !brand.simulated && row.network === "tiktok" && row.state === "active",
      "account_unavailable",
      409,
    );
    if (!directMode()) return { mode: "inbox" };
    const token = await accessToken(
      {
        grantId: row.grant_id,
        brandId: brand.id,
        workspaceId: actor.workspaceId,
        accountId: row.id,
        network: "tiktok",
      },
      undefined,
      db,
    );
    return creatorInfo(token);
  },
  async list_access({ db, actor }, { limit, offset }) {
    const rows = await db.query(
      `SELECT g.id,g.label,g.kind,g.scopes,g.brand_id AS "brandId",g.audience,
    coalesce(g.refresh_until,g.expires_at) AS "expiresAt",g.created_at AS "createdAt",coalesce(g.refresh_until,g.expires_at)<=now() AS expired,
    CASE WHEN g.account_ids IS NOT NULL THEN ARRAY(
      SELECT a.network||' · '||a.name FROM social_accounts a
      WHERE a.workspace_id=g.workspace_id AND a.brand_id=g.brand_id AND a.id=ANY(g.account_ids) ORDER BY a.created_at,a.id
    ) END AS accounts,approved.pending
    FROM access_grants g CROSS JOIN LATERAL (
     SELECT count(*)::int AS pending FROM (
       SELECT ok.post_id FROM approvals ok
       WHERE ok.grant_id=g.id AND ok.invalidated_at IS NULL AND EXISTS (
         SELECT 1 FROM post_targets t WHERE t.post_id=ok.post_id AND t.revision=ok.revision
         AND t.state IN ('queued','sending','processing'))
       UNION
       SELECT t.post_id FROM post_targets t WHERE t.retry_grant_id=g.id AND t.state IN ('queued','sending','processing')
     ) work
    ) approved
    WHERE g.workspace_id=$1 AND g.user_id=$2 AND g.kind<>'session' AND g.revoked_at IS NULL
    AND (coalesce(g.refresh_until,g.expires_at)>now() OR approved.pending>0)
    ORDER BY g.created_at DESC,g.id LIMIT $3 OFFSET $4`,
      [actor.workspaceId, actor.userId, limit + 1, offset],
    );
    const connected = await db.query(
      `SELECT DISTINCT brand_id AS "brandId", mcp_client AS client FROM access_grants
       WHERE workspace_id=$1 AND user_id=$2 AND revoked_at IS NULL AND refresh_until>now() AND mcp_client IS NOT NULL`,
      [actor.workspaceId, actor.userId],
    );
    return {
      items: rows.rows.slice(0, limit),
      hasMore: rows.rows.length > limit,
      connected: connected.rows,
    };
  },
  async list_sessions({ db, actor }, { limit, offset }) {
    const rows = await db.query(
      `SELECT id,id=$3 AS current,expires_at AS "expiresAt",created_at AS "createdAt"
      FROM access_grants WHERE workspace_id=$1 AND user_id=$2 AND kind='session' AND revoked_at IS NULL AND expires_at>now()
      ORDER BY (id=$3) DESC,created_at DESC,id LIMIT $4 OFFSET $5`,
      [actor.workspaceId, actor.userId, actor.grantId, limit + 1, offset],
    );
    return { items: rows.rows.slice(0, limit), hasMore: rows.rows.length > limit };
  },
  async end_session({ db, actor }, input) {
    ensure(actor.grantId !== input.grantId, "invalid_input", 422);
    const row = await first(
      db,
      `UPDATE access_grants SET revoked_at=now() WHERE id=$1 AND workspace_id=$2 AND user_id=$3 AND kind='session' AND revoked_at IS NULL RETURNING id`,
      [input.grantId, actor.workspaceId, actor.userId],
    );
    ensure(row);
    return { id: row.id, revoked: true };
  },
  async create_access({ db, actor, brand }, input) {
    if (input.accountIds) {
      const available = await accountList(db, actor, brand.id);
      ensure(
        input.accountIds.every((id) => available.some((a) => a.id === id)),
        "invalid_destination",
        422,
      );
    }
    return grant(db, actor, {
      kind: "token",
      brandId: brand.id,
      label: input.label,
      audience: input.audience,
      accountIds: input.accountIds,
      scopes: input.scopes,
      seconds: input.days * 86400,
    });
  },
  async revoke_access({ db, actor }, input) {
    const row = await first(
      db,
      `UPDATE access_grants SET revoked_at=now() WHERE id=$1 AND workspace_id=$2 AND user_id=$3 AND kind<>'session' RETURNING id`,
      [input.grantId, actor.workspaceId, actor.userId],
    );
    ensure(row);
    // Lock posts before targets to match the editor and batch scheduler. Never
    // rewrite provider work already in progress or awaiting reconciliation.
    const posts = await db.query(
      `SELECT p.id FROM approvals ok JOIN posts p ON p.id=ok.post_id AND p.revision=ok.revision
      WHERE ok.invalidated_at IS NULL AND p.status='scheduled'
      AND (ok.grant_id=$1 OR p.id IN (SELECT post_id FROM post_targets WHERE retry_grant_id=$1 AND state='queued'))
      AND EXISTS(SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.revision=p.revision AND t.state='queued'
      AND (ok.grant_id=$1 OR t.retry_grant_id=$1))
      ORDER BY p.id FOR UPDATE OF p`,
      [row.id],
    );
    if (posts.rows.length) {
      const ids = posts.rows.map((post) => post.id);
      await db.query(
        `UPDATE post_targets t SET state='cancelled',error_code='approval_revoked',run_at=NULL,native_at=NULL
        FROM approvals ok WHERE ok.post_id=ANY($1) AND (ok.grant_id=$2 OR t.retry_grant_id=$2) AND ok.invalidated_at IS NULL
        AND ok.post_id=t.post_id AND ok.revision=t.revision AND t.state='queued' AND t.checkpoint IS NULL`,
        [ids, row.id],
      );
      await db.query(
        `UPDATE posts p SET updated_at=clock_timestamp(),status=CASE WHEN NOT EXISTS(
        SELECT 1 FROM post_targets t WHERE t.post_id=p.id AND t.revision=p.revision AND t.state<>'cancelled'
      ) THEN 'cancelled' ELSE p.status END WHERE p.id=ANY($1)`,
        [ids],
      );
      await db.query(
        `UPDATE approvals SET invalidated_at=now() WHERE post_id=ANY($1) AND invalidated_at IS NULL
          AND (grant_id=$2 OR EXISTS (SELECT 1 FROM posts p WHERE p.id=approvals.post_id AND p.status='cancelled'))`,
        [ids, row.id],
      );
    }
    return { id: row.id, revoked: true };
  },
  get_operations({ db, actor, brand }) {
    return monitor(db, actor, brand);
  },
  async get_audit({ db, actor }, input) {
    const rows = await db.query(
      `SELECT e.id,e.action,e.subject_id AS "subjectId",e.outcome,e.created_at AS "createdAt",g.label FROM audit_events e LEFT JOIN access_grants g ON g.id=e.grant_id WHERE e.workspace_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT $2 OFFSET $3`,
      [actor.workspaceId, input.limit + 1, input.offset],
    );
    return { items: rows.rows.slice(0, input.limit), hasMore: rows.rows.length > input.limit };
  },
};
export async function execute<K extends Operation>(actor: Actor, operation: K, raw: unknown) {
  try {
    requireScope(actor, permissions[operation]);
    const input = schemas[operation].parse(raw) as Input<K>;
    const data = input as {
      brandId?: string;
      requestId?: string;
      postId?: string;
      accountId?: string;
      mediaId?: string;
      grantId?: string;
    };
    const result = await transaction(async (db) => {
      const brand = await lockGrant(db, actor, data.brandId);
      const key = data.requestId;
      if (key) {
        const fingerprint = digest(JSON.stringify([operation, input]));
        const inserted = await db.query(
          "INSERT INTO request_keys(grant_id,request_key,digest) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
          [actor.grantId, key, fingerprint],
        );
        if (!inserted.rowCount) {
          const existing = await first(
            db,
            "SELECT digest,result FROM request_keys WHERE grant_id=$1 AND request_key=$2",
            [actor.grantId, key],
          );
          ensure(existing?.digest === fingerprint, "idempotency_conflict", 409);
          return existing.result;
        }
      }
      const response = await handlers[operation]({ db, actor, brand: brand! }, input);
      if (key)
        await db.query("UPDATE request_keys SET result=$3 WHERE grant_id=$1 AND request_key=$2", [
          actor.grantId,
          key,
          response,
        ]);
      if (
        key ||
        operation === "create_access" ||
        operation === "export_analytics" ||
        operation === "export_analytics_dashboard"
      )
        await audit(
          db,
          actor,
          operation,
          data.postId || data.accountId || data.mediaId || data.grantId || data.brandId,
        );
      return response;
    });
    // Signed URLs and freshly issued credentials must not be stored in the replay table.
    if (operation === "create_upload") return uploadUrl(pool(), actor, data.brandId!, result.mediaId);
    return result;
  } catch (error) {
    const mapped = publicError(error);
    await audit(pool(), actor, operation, undefined, mapped.code).catch(() => {});
    throw mapped;
  }
}
