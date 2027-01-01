import { endOtherBrowsers, revokeMachineGrant } from "./grants";
import { disconnect, revokeQueued, accessToken } from "../providers/tokens";
import { creatorInfo } from "../providers/tiktok";
import { directMode } from "../providers/accounts";
import { randomUUID } from "node:crypto";
import { pool, transaction, first, type Db } from "../db/index";
import { schemas, permissions, type Operation, type Input, type Brand } from "../contracts/index";
import {
  AppError,
  type Actor,
  requireScope,
  checkAccounts,
  lockGrant,
  lockIssuance,
  grant,
  ensure,
  audit,
  digest,
  publicError,
  demoEnabled,
  limit,
} from "./security";
import { beginUpload, completeUpload, deleteMedia, listMedia, uploadUrl } from "./storage";
import { accountList, calendar, overview, postDetail } from "./queries";
import {
  checkLead,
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
import {
  createWebhook,
  deleteWebhook,
  dismissAlerts,
  listAlerts,
  listWebhooks,
  testWebhook,
  updateWebhook,
} from "./alerts";
import { listComments, replyToComment, setCommentHidden } from "./comments";
import { deleteFeed, listFeeds, pauseFeed, saveFeed } from "./feeds";
import {
  deleteLabel,
  deleteQueue,
  deleteRecurrence,
  enqueue,
  labelPost,
  listLabels,
  listQueues,
  listRecurrences,
  lockCalendar,
  pauseRecurrence,
  saveLabel,
  saveQueue,
  saveRecurrence,
} from "./planning";

import { checkedTransaction, Deferred, type ReadOutside } from "./checked-transaction";
import { reserveProviderSlots, type Destination } from "./cloud/provider-capacity";
type Context = {
  db: Db;
  actor: Actor;
  brand: Brand;
  bookings: Destination[];
  outside: ReadOutside;
  delays?: Map<string, number>;
};
type Handlers = { [K in Operation]: (context: Context, input: Input<K>) => Promise<unknown> };
async function account(db: Db, actor: Actor, brandId: string, id: string) {
  checkAccounts(actor, [id]);
  const row = await first(
    db,
    "SELECT id,state,network,sync_error,next_sync_at,grant_id,remote_id,authorization_version FROM social_accounts WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 FOR UPDATE",
    [actor.workspaceId, brandId, id],
  );
  ensure(row);
  return row;
}
import { enforceInventory, machineLimit } from "./cloud/quotas";
import { cloud } from "./deployment";
import { workspaceNetworks, workspacePublishing } from "./cloud/networks";
import { reviewCreators } from "./creator-review";
const handlers: Handlers = {
  async list_brands({ db, actor }) {
    const items = (
      await db.query(
        "SELECT id,name,timezone,simulated FROM brands WHERE workspace_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY created_at,id",
        [actor.workspaceId, actor.brandId],
      )
    ).rows;
    return {
      items,
      demoEnabled: demoEnabled(),
      liveNetworks: await workspaceNetworks(db, actor.workspaceId),
    };
  },
  async list_accounts({ db, actor, brand }) {
    return { items: await accountList(db, actor, brand.id) };
  },
  async get_capabilities({ db, actor, brand }, input) {
    const accounts = await db.query<PermissionSource & { id: string; coverage: string | null }>(
      `SELECT a.id,a.network,a.state,c.status AS coverage,a.remote_id AS "remoteId",g.scopes,g.scopes_verified AS verified
       FROM social_accounts a LEFT JOIN oauth_grants g ON g.id=a.grant_id AND g.revoked_at IS NULL
       LEFT JOIN cloud_workspaces c ON c.workspace_id=a.workspace_id
       WHERE a.workspace_id=$1 AND a.brand_id=$2 AND ($3::uuid[] IS NULL OR a.id=ANY($3)) AND ($4::uuid IS NULL OR a.id=$4)
       ORDER BY a.created_at,a.id`,
      [actor.workspaceId, brand.id, actor.accountIds, input.accountId],
    );
    const allowed = workspacePublishing(accounts.rows[0]?.coverage);
    return {
      items: accounts.rows.map((a) => ({
        accountId: a.id,
        state: a.state,
        ...capabilities(a.network, brand.simulated, allowed),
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
  async complete_upload({ db, actor, outside }, input) {
    return completeUpload(db, actor, input, outside);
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
    const result = await preview(context, input);
    if (cloud() && context.actor.kind === "session" && result.creatorMode === "direct" && result.valid)
      return reviewCreators(
        context.db,
        context.outside,
        context.actor,
        input.brandId,
        result,
        !!input.retryAccountId,
      );
    return result;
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
    checkLead(context.actor, input);
    return schedule(context, input);
  },
  async reschedule_post(context, input) {
    checkLead(context.actor, input);
    return schedule(context, input, true);
  },
  async preview_bulk(context, input) {
    return batch(context, input.rows, false);
  },
  async bulk_schedule(context, input) {
    return batch(context, input.rows, true, input);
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
    const state = input.paused ? "paused" : "active";
    if (row.state === state) return { id: row.id, state };
    return first(
      db,
      "UPDATE social_accounts SET state=$2,sync_lease_id=NULL,sync_lease_until=NULL,next_sync_at=coalesce(next_sync_at,now()) WHERE id=$1 RETURNING id,state",
      [row.id, state],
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
    const { immediate, ...result } = await disconnect(db, input.accountId, false, {
      workspaceId: actor.workspaceId,
      brandId: brand.id,
    });
    if (!immediate) return result;
    return new Deferred(async () => {
      // A failure leaves the committed result and durable retry in place.
      const outcome = await revokeQueued(immediate).catch(() => "pending");
      return outcome === "revoked" ? { ...result, revocationPending: false } : result;
    }, result);
  },
  async get_creator_info({ db, actor, brand, outside }, input) {
    const row = await account(db, actor, brand.id, input.accountId);
    ensure(
      !brand.simulated && row.network === "tiktok" && row.state === "active",
      "account_unavailable",
      409,
    );
    if (!directMode()) return { mode: "inbox" };
    return outside(
      JSON.stringify([row.id, row.remote_id, row.grant_id, row.authorization_version]),
      async () =>
        creatorInfo(
          await accessToken({
            grantId: row.grant_id,
            remoteId: row.remote_id,
            authorizationVersion: row.authorization_version,
            brandId: brand.id,
            workspaceId: actor.workspaceId,
            accountId: row.id,
            network: "tiktok",
          }),
        ),
    );
  },
  async list_access({ db, actor }, { limit, offset }) {
    const rows = await db.query(
      `SELECT g.id,g.label,g.kind,g.scopes,g.brand_id AS "brandId",g.audience,
    coalesce(g.refresh_until,g.expires_at) AS "expiresAt",g.created_at AS "createdAt",coalesce(g.refresh_until,g.expires_at)<=now() AS expired,
    CASE WHEN g.account_ids IS NOT NULL THEN ARRAY(
      SELECT a.network||' · '||a.name FROM social_accounts a
      WHERE a.workspace_id=g.workspace_id AND a.brand_id=g.brand_id AND a.id=ANY(g.account_ids) ORDER BY a.created_at,a.id
    ) END AS accounts,approved.pending,automated.count AS automations
    FROM access_grants g CROSS JOIN LATERAL (
     SELECT count(*)::int AS pending FROM (
       SELECT ok.post_id FROM approvals ok
       WHERE ok.grant_id=g.id AND ok.invalidated_at IS NULL AND EXISTS (
         SELECT 1 FROM post_targets t WHERE t.post_id=ok.post_id AND t.revision=ok.revision
         AND t.state IN ('queued','sending','processing'))
       UNION
       SELECT t.post_id FROM post_targets t WHERE t.retry_grant_id=g.id AND t.state IN ('queued','sending','processing')
     ) work
    ) approved CROSS JOIN LATERAL (
     -- Expired access keeps what it approved, so it stays listed while it can still publish.
     SELECT (SELECT count(*) FROM recurrences r WHERE r.grant_id=g.id AND r.state='active')::int
      +(SELECT count(*) FROM rss_feeds f WHERE f.grant_id=g.id AND f.state='active')::int AS count
    ) automated
    WHERE g.workspace_id=$1 AND g.user_id=$2 AND g.kind<>'session' AND g.revoked_at IS NULL
    AND (coalesce(g.refresh_until,g.expires_at)>now() OR approved.pending>0 OR automated.count>0)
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
      FROM access_grants WHERE ($1::uuid IS NULL OR workspace_id=$1) AND user_id=$2 AND kind='session' AND revoked_at IS NULL AND expires_at>now()
      ORDER BY (id=$3) DESC,created_at DESC,id LIMIT $4 OFFSET $5`,
      [cloud() ? null : actor.workspaceId, actor.userId, actor.grantId, limit + 1, offset],
    );
    return { items: rows.rows.slice(0, limit), hasMore: rows.rows.length > limit };
  },
  async end_session({ db, actor }, input) {
    ensure(actor.grantId !== input.grantId, "invalid_input", 422);
    const row = await first(
      db,
      `UPDATE access_grants SET revoked_at=now() WHERE id=$1 AND ($2::uuid IS NULL OR workspace_id=$2) AND user_id=$3 AND kind='session' AND revoked_at IS NULL RETURNING id`,
      [input.grantId, cloud() ? null : actor.workspaceId, actor.userId],
    );
    ensure(row);
    return { id: row.id, revoked: true };
  },
  async end_other_sessions({ db, actor }) {
    return endOtherBrowsers(db, actor);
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
  revoke_access({ db, actor }, input) {
    return revokeMachineGrant(db, actor, input.grantId);
  },
  get_operations({ db, actor, brand }) {
    return monitor(db, actor, brand);
  },
  async get_audit({ db, actor }, input) {
    const rows = await db.query(
      `SELECT e.id,e.action,
      CASE WHEN e.action NOT IN ('workspace_switch','workspace_create','workspace_accept') THEN e.subject_id END AS "subjectId",
      e.outcome,e.created_at AS "createdAt",g.label FROM audit_events e LEFT JOIN access_grants g ON g.id=e.grant_id AND g.workspace_id=e.workspace_id WHERE e.workspace_id=$1
      AND ($4::text IS NULL OR ($4='success')=(e.outcome='success'))
      AND ($5::text IS NULL OR g.kind=$5 OR ($5='session' AND e.action='sign_in_failed'))
      ORDER BY e.created_at DESC,e.id DESC LIMIT $2 OFFSET $3`,
      [actor.workspaceId, input.limit + 1, input.offset, input.outcome, input.kind],
    );
    return { items: rows.rows.slice(0, input.limit), hasMore: rows.rows.length > input.limit };
  },
  list_labels: listLabels,
  save_label: saveLabel,
  delete_label: deleteLabel,
  set_post_labels: labelPost,
  list_queues: listQueues,
  save_queue: saveQueue,
  delete_queue: deleteQueue,
  add_to_queue: (context, input) => enqueue(context, input.queueId, input.rows),
  list_recurrences: listRecurrences,
  save_recurrence: saveRecurrence,
  pause_recurrence: pauseRecurrence,
  delete_recurrence: deleteRecurrence,
  list_feeds: listFeeds,
  save_feed: saveFeed,
  pause_feed: pauseFeed,
  delete_feed: deleteFeed,
  list_comments: listComments,
  reply_to_comment: replyToComment,
  hide_comment: setCommentHidden,
  list_alerts: listAlerts,
  dismiss_alerts: dismissAlerts,
  list_webhooks: listWebhooks,
  create_webhook: createWebhook,
  update_webhook: updateWebhook,
  delete_webhook: deleteWebhook,
  test_webhook: testWebhook,
};
// Finish an operation whose request to a network started after its transaction. The key was
// saved first, so a request with an unknown outcome is never sent again.
async function settle(
  work: Deferred,
  actor: Actor,
  operation: Operation,
  data: { requestId?: string; accountId?: string; postId?: string },
) {
  const key = [actor.grantId, data.requestId];
  const response = await work.run().catch(async (error) => {
    if (
      data.requestId &&
      !work.persist &&
      !(error instanceof AppError && error.code === "reply_unconfirmed")
    )
      await pool().query(
        "DELETE FROM request_keys WHERE grant_id=$1 AND request_key=$2 AND result IS NULL",
        key,
      );
    throw error;
  });
  if (data.requestId && response !== work.committed)
    await transaction(async (db) => {
      await work.persist?.(db);
      await db.query("UPDATE request_keys SET result=$3 WHERE grant_id=$1 AND request_key=$2", [
        ...key,
        response,
      ]);
      if (!work.committed) await audit(db, actor, operation, data.postId || data.accountId);
    });
  return response;
}
export async function execute<K extends Operation>(actor: Actor, operation: K, raw: unknown) {
  try {
    // The rich dashboard is session-only. Scoped team members can read the
    // selected brand without obtaining any installation or machine privileges.
    const reporting =
      actor.kind === "session" &&
      ["get_analytics_dashboard", "export_analytics_dashboard"].includes(operation);
    requireScope(
      actor,
      reporting
        ? "analytics"
        : actor.kind === "session" && operation === "get_creator_info"
          ? "draft"
          : permissions[operation],
    );
    const input = schemas[operation].parse(raw) as Input<K>;
    const data = input as {
      brandId?: string;
      requestId?: string;
      postId?: string;
      accountId?: string;
      mediaId?: string;
      grantId?: string;
    };
    const delays = operation === "add_to_queue" ? new Map<string, number>() : undefined;
    const result = await checkedTransaction(async (db, outside) => {
      // Serialize competing browser sign-outs before taking a shared lock on the caller.
      // Password changes, logins and factor changes lock the same user first.
      if (operation === "end_session" || operation === "end_other_sessions")
        await db.query("SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE", [actor.userId]);
      if (operation === "create_access") await lockIssuance(db, actor.workspaceId);
      const brand = await lockGrant(db, actor, data.brandId);
      if (cloud() && actor.kind !== "session") await machineLimit(db, actor.workspaceId);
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
          // Without a result, the reply is still being sent or its outcome was lost.
          ensure(operation !== "reply_to_comment" || existing.result, "reply_unconfirmed", 502);
          if (operation === "create_upload")
            return uploadUrl(db, actor, data.brandId!, existing.result.mediaId);
          // Hiding is idempotent. A native cancellation checks the booking and acquires a
          // unique target lease again before making any change.
          if (!["hide_comment", "cancel_schedule"].includes(operation) || existing.result)
            return existing.result;
        }
      }
      // Serialize the final availability check and reservation within this brand.
      // Older scheduling clients also participate, even when they allow overlaps.
      if (
        [
          "schedule_post",
          "reschedule_post",
          "bulk_schedule",
          "add_to_queue",
          "save_queue",
          "delete_queue",
        ].includes(operation)
      )
        await lockCalendar(db, brand!.id);
      const bookings: Destination[] = [];
      const response = await handlers[operation](
        { db, actor, brand: brand!, bookings, outside, delays },
        input,
      );
      if (bookings.length) await reserveProviderSlots(db, bookings, outside);
      if (response instanceof Deferred && !response.committed) return response;
      if (operation === "create_brand") {
        await enforceInventory(db, actor.workspaceId, "brands", "accounts");
      }
      if (operation === "add_simulated_account")
        await enforceInventory(db, actor.workspaceId, "accounts");
      if (key)
        await db.query("UPDATE request_keys SET result=$3 WHERE grant_id=$1 AND request_key=$2", [
          actor.grantId,
          key,
          response instanceof Deferred ? response.committed : response,
        ]);
      if (
        key ||
        operation === "create_access" ||
        operation === "create_webhook" ||
        operation === "export_analytics" ||
        operation === "export_analytics_dashboard"
      )
        await audit(
          db,
          actor,
          operation.startsWith("pause_") && "paused" in input && !input.paused
            ? operation.replace("pause_", "resume_")
            : operation,
          data.postId || data.accountId || data.mediaId || data.grantId || data.brandId,
        );
      // Sign locally under the grant lock, after persisting only the media ID.
      if (operation === "create_upload")
        return uploadUrl(db, actor, data.brandId!, (response as { mediaId: string }).mediaId);
      return response;
    });
    if (result instanceof Deferred) return await settle(result, actor, operation, data);
    return result;
  } catch (error) {
    const mapped = publicError(error);
    await audit(pool(), actor, operation, undefined, mapped.code).catch(() => {});
    throw mapped;
  }
}
