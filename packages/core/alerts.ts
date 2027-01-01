import { cloud } from "./deployment";
import { createHmac } from "node:crypto";
import type { Brand, Input, Network } from "../contracts/index";
import { first, pool, transaction, type Db } from "../db/index";
import { external, externalUrl, type Transport } from "./outgoing";
import { lockInventory } from "./planning";
import { ensure, nonce, seal, unseal, type Actor } from "./security";

type Context = { db: Db; actor: Actor; brand: Brand };
const visible = `($3::uuid[] IS NULL OR (a.account_id=ANY($3) AND NOT EXISTS(
 SELECT 1 FROM post_targets hidden JOIN posts p ON p.id=hidden.post_id AND p.revision=hidden.revision
 WHERE hidden.post_id=a.post_id AND NOT (hidden.account_id=ANY($3)))))`;
export async function listAlerts({ db, actor, brand }: Context, input: Input<"list_alerts">) {
  const { rows } = await db.query(
    `SELECT a.id,a.event,a.code,a.account_id AS "accountId",s.network,s.name AS account,a.post_id AS "postId",
      left(COALESCE(NULLIF(r.content->>'title',''),r.content->>'text'),120) AS post,
      a.created_at AS "createdAt",a.seen_at IS NOT NULL AS seen
     FROM alerts a LEFT JOIN social_accounts s ON s.id=a.account_id
     LEFT JOIN posts p ON p.id=a.post_id LEFT JOIN post_revisions r ON r.post_id=p.id AND r.revision=p.revision
     WHERE a.workspace_id=$1 AND a.brand_id=$2 AND ${visible} AND a.event<>'webhook.test'
      AND ($4 OR a.event<>'delivery.published' OR a.code IS NOT NULL) AND ($5 OR a.seen_at IS NULL)
     ORDER BY a.created_at DESC,a.id LIMIT $6 OFFSET $7`,
    [
      actor.workspaceId,
      brand.id,
      actor.accountIds,
      input.published,
      input.seen,
      input.limit + 1,
      input.offset,
    ],
  );
  return { items: rows.slice(0, input.limit), hasMore: rows.length > input.limit };
}
export async function dismissAlerts({ db, actor, brand }: Context, input: Input<"dismiss_alerts">) {
  const { rowCount } = await db.query(
    `UPDATE alerts SET seen_at=now() WHERE workspace_id=$1 AND brand_id=$2 AND seen_at IS NULL
     AND ($3::uuid[] IS NULL OR id=ANY($3))`,
    [actor.workspaceId, brand.id, input.alertIds],
  );
  return { dismissed: rowCount ?? 0 };
}
// Warn a week ahead, and again on the last day. Google test access only lasts seven days.
export async function warnExpiring() {
  await pool().query(
    `INSERT INTO alerts(workspace_id,brand_id,event,account_id,dedupe)
     SELECT a.workspace_id,a.brand_id,'account.expiring',a.id,
      'renew:'||a.id||':'||extract(epoch from g.renew_by)::bigint||CASE WHEN g.renew_by<now()+interval '1 day' THEN ':last' ELSE '' END
     FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id AND g.revoked_at IS NULL
     WHERE a.state='active' AND g.renew_by>now()
      AND g.renew_by<now()+CASE WHEN a.network='youtube' THEN interval '2 days' ELSE interval '7 days' END
     ON CONFLICT(dedupe) DO NOTHING`,
  );
  await pool().query("DELETE FROM alerts WHERE created_at<now()-interval '90 days'");
  return false;
}

export async function listWebhooks({ db, actor, brand }: Context) {
  const { rows } = await db.query(
    `SELECT id,name,format,language,host,events,active,last_sent_at AS "lastSentAt",last_error AS "lastError",
      (SELECT count(*)::int FROM webhook_deliveries d WHERE d.webhook_id=w.id AND d.next_at IS NOT NULL) AS pending
     FROM webhooks w WHERE workspace_id=$1 AND brand_id=$2 ORDER BY created_at,id`,
    [actor.workspaceId, brand.id],
  );
  return { items: rows };
}
type Endpoint = { url: string; secret: string };
export async function createWebhook({ db, actor, brand }: Context, input: Input<"create_webhook">) {
  const url = externalUrl(input.url);
  // Serialize the per-brand count and insert without blocking other brands.
  await lockInventory(db, brand.id);
  const secret = "whsec_" + nonce();
  const row = await first<{ id: string }>(
    db,
    `INSERT INTO webhooks(workspace_id,brand_id,name,format,language,host,endpoint,events,approved_by)
     SELECT $1,$2,$3,$4,$5,$6,'',$7,$8 WHERE (SELECT count(*) FROM webhooks WHERE brand_id=$2)<10 RETURNING id`,
    [
      actor.workspaceId,
      brand.id,
      input.name,
      input.format,
      input.language,
      url.hostname,
      [...new Set(input.events)],
      actor.userId,
    ],
  );
  ensure(row, "limit_reached", 409);
  const endpoint: Endpoint = { url: url.href, secret };
  await db.query("UPDATE webhooks SET endpoint=$2 WHERE id=$1", [
    row.id,
    seal(endpoint, "webhook:" + row.id),
  ]);
  // Shown once. Only the JSON format is signed, because chat services ignore extra headers.
  return { id: row.id, ...(input.format === "json" ? { secret } : {}) };
}
export async function updateWebhook({ db, actor, brand }: Context, input: Input<"update_webhook">) {
  const row = await first(
    db,
    `UPDATE webhooks SET active=$4,events=COALESCE($5,events),last_error=NULL,approved_by=CASE WHEN $4 AND NOT active THEN $6 ELSE approved_by END
     WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 RETURNING id,active`,
    [actor.workspaceId, brand.id, input.webhookId, input.active, input.events, actor.userId],
  );
  ensure(row);
  if (!input.active || input.events)
    await db.query(
      `UPDATE webhook_deliveries d SET next_at=NULL FROM alerts a
      WHERE d.webhook_id=$1 AND d.alert_id=a.id AND d.next_at IS NOT NULL
      AND (NOT $2::boolean OR (a.event<>'webhook.test' AND NOT a.event=ANY($3::text[])))`,
      [row.id, input.active, input.events],
    );
  return row;
}
export async function deleteWebhook({ db, actor, brand }: Context, input: Input<"delete_webhook">) {
  const row = await first(
    db,
    "DELETE FROM webhooks WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 RETURNING id",
    [actor.workspaceId, brand.id, input.webhookId],
  );
  ensure(row);
  return { id: row.id, deleted: true };
}
export async function testWebhook({ db, actor, brand }: Context, input: Input<"test_webhook">) {
  const hook = await first(
    db,
    "SELECT id FROM webhooks WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 AND active FOR SHARE",
    [actor.workspaceId, brand.id, input.webhookId],
  );
  ensure(hook);
  await db.query(
    `WITH test AS (INSERT INTO alerts(workspace_id,brand_id,event,seen_at) VALUES ($1,$2,'webhook.test',now()) RETURNING id)
     INSERT INTO webhook_deliveries(webhook_id,alert_id) SELECT $3,id FROM test`,
    [actor.workspaceId, brand.id, hook.id],
  );
  return { id: hook.id, status: "queued" };
}

type Alert = {
  id: string;
  event: string;
  code: string | null;
  createdAt: Date;
  brandId: string;
  brand: string;
  accountId: string | null;
  network: Network | null;
  account: string | null;
  postId: string | null;
  post: string | null;
  url: string | null;
  renewBy: Date | null;
};
const summaries: Record<string, [string, string]> = {
  "delivery.published": ["Published", "Publicado"],
  "delivery.failed": ["Could not publish", "No se pudo publicar"],
  "delivery.action_required": ["Needs your attention", "Necesita que intervengas"],
  "delivery.uncertain": ["Check whether it was published", "Comprueba si llegó a publicarse"],
  "account.reconnect": [
    "Reconnect this account to keep publishing",
    "Vuelve a conectar esta cuenta para seguir publicando",
  ],
  "account.expiring": ["Access ends soon. Reconnect it", "El acceso caduca pronto. Reconéctala"],
  "automation.failed": [
    "An automation stopped or skipped a post",
    "Una automatización se detuvo o saltó una publicación",
  ],
  "webhook.test": ["Test alert from LoroPost", "Aviso de prueba de LoroPost"],
};
export function summary(alert: Alert, language: "en" | "es") {
  const [en, es] = summaries[alert.event] ?? [alert.event, alert.event];
  const target = [alert.network, alert.account].filter(Boolean).join(" · ");
  return [
    `[${alert.brand}] ${language === "es" ? es : en}`,
    target,
    alert.post && `“${alert.post}”`,
    alert.renewBy && alert.renewBy.toISOString().slice(0, 10),
    alert.code,
    alert.url,
  ]
    .filter(Boolean)
    .join(" — ");
}
function message(alert: Alert, format: string, language: "en" | "es") {
  const text = summary(alert, language).slice(0, 1900).toWellFormed();
  // Post copy must never ping people in the channel. Slack reads <!channel> as a mention.
  if (format === "slack")
    return { text: text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") };
  if (format === "discord") return { content: text, allowed_mentions: { parse: [] } };
  return {
    id: alert.id,
    event: alert.event,
    createdAt: alert.createdAt,
    text,
    code: alert.code,
    brand: { id: alert.brandId, name: alert.brand },
    account: alert.accountId && {
      id: alert.accountId,
      network: alert.network,
      name: alert.account,
      renewBy: alert.renewBy,
    },
    post: alert.postId && { id: alert.postId, title: alert.post, url: alert.url },
  };
}
export function signature(secret: string, body: string, seconds: number) {
  return `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex")}`;
}
const retries = [60, 300, 1800, 7200, 28800];
type Claimed = Alert & {
  webhookId: string;
  endpoint: string;
  format: string;
  language: "en" | "es";
  attempts: number;
};
// Alerts are at-least-once. Receivers can discard repeats by their id.
export async function sendAlert(transport: Transport = external, now = new Date()) {
  const claimed = await transaction(async (db) => {
    const row = await first<Claimed>(
      db,
      `SELECT d.webhook_id AS "webhookId",d.attempts,w.endpoint,w.format,w.language,a.id,a.event,a.code,
        a.created_at AS "createdAt",b.id AS "brandId",b.name AS brand,a.account_id AS "accountId",s.network,s.name AS account,
        a.post_id AS "postId",left(COALESCE(NULLIF(r.content->>'title',''),r.content->>'text'),120) AS post,
        t.remote_url AS url,CASE WHEN a.event='account.expiring' THEN g.renew_by END AS "renewBy"
       FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id JOIN alerts a ON a.id=d.alert_id
       JOIN brands b ON b.id=a.brand_id LEFT JOIN social_accounts s ON s.id=a.account_id
       LEFT JOIN oauth_grants g ON g.id=s.grant_id LEFT JOIN post_targets t ON t.id=a.target_id
       LEFT JOIN posts p ON p.id=a.post_id
       LEFT JOIN post_revisions r ON r.post_id=p.id AND r.revision=COALESCE(t.revision,p.revision)
       WHERE d.next_at<=$1 AND w.active AND (a.event='webhook.test' OR a.event=ANY(w.events))
       AND workspace_available(a.workspace_id,${cloud()}) ORDER BY d.next_at,d.alert_id FOR SHARE OF w SKIP LOCKED FOR UPDATE OF d SKIP LOCKED LIMIT 1`,
      [now],
    );
    if (!row) return;
    const wait = retries[row.attempts];
    // Book the following attempt first, so a crash can delay an alert but never lose it.
    const ticket = await first<{ version: string }>(
      db,
      "UPDATE webhook_deliveries SET attempts=attempts+1,next_at=$3 WHERE webhook_id=$1 AND alert_id=$2 RETURNING xmin::text AS version",
      [row.webhookId, row.id, wait ? new Date(now.getTime() + wait * 1000) : null],
    );
    return ticket && { ...row, version: ticket.version };
  });
  if (!claimed) return false;
  let error: string | null = null;
  try {
    const { url, secret } = unseal<Endpoint>(claimed.endpoint, "webhook:" + claimed.webhookId);
    const body = JSON.stringify(message(claimed, claimed.format, claimed.language));
    const seconds = Math.floor(now.getTime() / 1000);
    const reply = await transport(externalUrl(url), {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(Buffer.byteLength(body)),
        ...(claimed.format === "json"
          ? {
              "LoroPost-Event": claimed.event,
              "LoroPost-Alert": claimed.id,
              "LoroPost-Signature": signature(secret, body, seconds),
            }
          : {}),
      },
    });
    if (reply.status < 200 || reply.status > 299) error = "http_" + reply.status;
  } catch {
    // Never store the address or an upstream message.
    error = "network_error";
  }
  await pool().query(
    // Always lock the endpoint before its deliveries, like a settings change.
    // The row version protects both results from cancellation or a newer retry.
    `WITH active_hook AS (
       SELECT id FROM webhooks WHERE id=$1 AND active FOR NO KEY UPDATE
     ), done AS (
       UPDATE webhook_deliveries d SET sent_at=CASE WHEN $3::text IS NULL THEN now() END,
          next_at=CASE WHEN $3 IS NOT NULL THEN d.next_at END
       FROM active_hook w WHERE d.webhook_id=w.id AND d.alert_id=$2 AND d.xmin::text=$4 AND d.sent_at IS NULL
       RETURNING d.webhook_id
     ) UPDATE webhooks w SET last_error=$3,last_sent_at=CASE WHEN $3 IS NULL THEN now() ELSE w.last_sent_at END
       FROM done WHERE w.id=done.webhook_id`,
    [claimed.webhookId, claimed.id, error, claimed.version],
  );
  return true;
}
