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
import { analytics } from "./analytics";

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
  async list_access({ db, actor }) {
    const rows = await db.query(
      `SELECT id,label,kind,scopes,brand_id AS "brandId",account_ids AS "accountIds",audience,expires_at AS "expiresAt",created_at AS "createdAt"
 FROM access_grants WHERE workspace_id=$1 AND user_id=$2 AND kind<>'session' AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC LIMIT 100`,
      [actor.workspaceId, actor.userId],
    );
    return { items: rows.rows };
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
    return { id: row.id, revoked: true };
  },
  get_operations({ db, actor, brand }) {
    return monitor(db, actor, brand);
  },
  async get_audit({ db, actor }, input) {
    const rows = await db.query(
      `SELECT e.id,e.action,e.subject_id AS "subjectId",e.outcome,e.created_at AS "createdAt",g.label FROM audit_events e LEFT JOIN access_grants g ON g.id=e.grant_id WHERE e.workspace_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT $2 OFFSET $3`,
      [actor.workspaceId, input.limit, input.offset],
    );
    return { items: rows.rows };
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
      if (key || operation === "create_access" || operation === "export_analytics")
        await audit(
          db,
          actor,
          operation,
          data.postId || data.accountId || data.mediaId || data.brandId,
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
