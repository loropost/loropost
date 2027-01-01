import { cloud } from "./deployment";
import type { Brand, Content, Input } from "../contracts/index";
import { first, pool, transaction, type Db } from "../db/index";
import { external, externalUrl, type Transport } from "./outgoing";
import { approver, enqueue, lockCalendar, lockInventory, notice } from "./planning";
import { saveDraft } from "./posts";
import {
  AppError,
  checkAccounts,
  digest,
  ensure,
  publicError,
  requireScope,
  type Actor,
} from "./security";
import { cut } from "./text";

type Context = { db: Db; actor: Actor; brand: Brand };
export type Entry = { key: string; title: string; link: string; summary: string };

const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (match, name: string) => {
    if (name[0] !== "#") return named[name.toLowerCase()] ?? match;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    // Half of a surrogate pair is not a character, and PostgreSQL rejects it.
    const valid = code > 31 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : " ";
  });
// ASCII only. A full Unicode conversion can change the length and shift every offset.
const lowercase = (text: string) => text.replace(/[A-Z]+/g, (part) => part.toLowerCase());
// Linear scans over a bounded document. No entities are expanded and no markup is kept.
// The caller passes the lowercase copy, so repeated searches do not convert the text again.
function find(xml: string, lower: string, tag: string, from = 0) {
  let start = from - 1;
  do {
    start = lower.indexOf("<" + tag, start + 1);
  } while (start >= 0 && !/[\s>/]/.test(lower[start + tag.length + 1] ?? ""));
  if (start < 0) return;
  const open = lower.indexOf(">", start);
  if (open < 0) return;
  const attributes = xml.slice(start + tag.length + 1, open);
  if (attributes.endsWith("/")) return { attributes, text: "", next: open + 1 };
  const end = lower.indexOf("</" + tag, open);
  return end < 0 ? undefined : { attributes, text: xml.slice(open + 1, end), next: end + 1 };
}
function plain(value = "") {
  const text = value.replaceAll("<![CDATA[", "").replaceAll("]]>", "");
  // Feeds often escape their HTML once more inside the element.
  return decode(decode(text).replace(/<[^<>]{0,2000}>/g, " "))
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function linkOf(item: string, lower: string) {
  let found = find(item, lower, "link");
  // An entry has a handful of links. The limit keeps a hostile document from holding the worker.
  for (let count = 0; found && count < 20; count++) {
    const href = /\bhref\s*=\s*["']([^"']{1,2000})["']/i.exec(found.attributes)?.[1];
    const relation = /\brel\s*=\s*["']([^"']{1,40})["']/i.exec(found.attributes)?.[1];
    const link = decode((href ?? plain(found.text)).trim());
    if ((!relation || relation === "alternate") && /^https?:\/\//i.test(link) && URL.canParse(link))
      return new URL(link).href;
    found = find(item, lower, "link", found.next);
  }
  return "";
}
export function parseFeed(xml: string): Entry[] {
  ensure(/<(rss|feed|rdf:rdf)[\s>]/i.test(xml.slice(0, 4000)), "invalid_feed", 422);
  const tag = /<item[\s>]/i.test(xml) ? "item" : "entry";
  // Keyed by identity. A feed may list several versions of one entry, with the newest first.
  const entries = new Map<string, Entry>();
  for (const part of xml.split(new RegExp(`<${tag}(?=[\\s>])`, "i"), 2001).slice(1)) {
    const all = lowercase(part);
    const end = all.indexOf(`</${tag}`);
    const item = end < 0 ? part : part.slice(0, end),
      lower = end < 0 ? all : all.slice(0, end);
    const text = (...tags: string[]) => {
      for (const name of tags) {
        const found = find(item, lower, name);
        if (found) return plain(found.text);
      }
      return "";
    };
    const title = text("title");
    const link = linkOf(item, lower);
    const identity = text("guid", "id") || link || title;
    if (!identity || !(title || link)) continue;
    const key = digest(identity);
    if (!entries.has(key))
      entries.set(key, { key, title, link, summary: text("description", "summary") });
  }
  return [...entries.values()];
}
export const fill = (template: string, entry: Entry) =>
  cut(
    template
      .replace(/\{(title|link|summary)\}/g, (_match, name: "title" | "link" | "summary") => {
        const value = entry[name];
        return name === "summary" && value.length > 600 ? cut(value, 600).trimEnd() + "…" : value;
      })
      .trim(),
    10000,
  );

export async function listFeeds({ db, actor, brand }: Context) {
  const { rows } = await db.query(
    `SELECT id,name,url,template,account_ids AS "accountIds",queue_id AS "queueId",state,
      checked_at AS "checkedAt",last_error AS "lastError",
      (SELECT count(*)::int FROM rss_items i WHERE i.feed_id=f.id AND i.post_id IS NOT NULL) AS posts
     FROM rss_feeds f WHERE workspace_id=$1 AND brand_id=$2 AND ($3::uuid[] IS NULL OR account_ids<@$3)
     ORDER BY created_at,id`,
    [actor.workspaceId, brand.id, actor.accountIds],
  );
  // A private feed keeps its password in the address. Only who can edit the feed needs it whole.
  const draft = actor.scopes.includes("draft");
  const schedule = actor.scopes.includes("schedule");
  return {
    items: rows.map((row) =>
      draft && (!row.queueId || schedule) ? row : { ...row, url: new URL(row.url).origin + "/" },
    ),
  };
}
export async function saveFeed({ db, actor, brand }: Context, input: Input<"save_feed">) {
  const url = externalUrl(input.url).href;
  const accountIds = [...new Set(input.accountIds)];
  checkAccounts(actor, accountIds);
  // Sending new entries to a queue approves their publication.
  if (input.queueId) requireScope(actor, "schedule");
  const known = await first<{ count: number }>(
    db,
    `SELECT count(*)::int AS count FROM social_accounts
     WHERE workspace_id=$1 AND brand_id=$2 AND id=ANY($3) AND state<>'disconnected'`,
    [actor.workspaceId, brand.id, accountIds],
  );
  ensure(known?.count === accountIds.length, "invalid_destination", 422);
  if (input.queueId)
    ensure(
      await first(db, "SELECT 1 FROM posting_queues WHERE workspace_id=$1 AND brand_id=$2 AND id=$3", [
        actor.workspaceId,
        brand.id,
        input.queueId,
      ]),
    );
  const values = [
    actor.workspaceId,
    brand.id,
    actor.grantId,
    input.name,
    url,
    input.template,
    accountIds,
    input.queueId ?? null,
  ];
  if (input.feedId) {
    const previous = await ownFeed({ db, actor, brand }, input.feedId);
    // A different address starts over, so its backlog is not turned into posts.
    if (previous.url !== url) await db.query("DELETE FROM rss_items WHERE feed_id=$1", [input.feedId]);
    // A paused feed stays paused. Only resuming it approves new publications.
    await db.query(
      `UPDATE rss_feeds SET grant_id=$3,name=$4,url=$5,template=$6,account_ids=$7,queue_id=$8,
        next_at=now(),lease_until=NULL,last_error=NULL,etag=NULL,modified=NULL,checked_at=CASE WHEN url=$5 THEN checked_at END
       WHERE workspace_id=$1 AND brand_id=$2 AND id=$9`,
      [...values, input.feedId],
    );
    return { id: input.feedId };
  }
  await lockInventory(db, brand.id);
  const row = await first(
    db,
    `INSERT INTO rss_feeds(workspace_id,brand_id,grant_id,name,url,template,account_ids,queue_id)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8 WHERE (SELECT count(*) FROM rss_feeds WHERE brand_id=$2)<30 RETURNING id`,
    values,
  );
  ensure(row, "limit_reached", 409);
  return { id: row.id };
}
async function ownFeed({ db, actor, brand }: Context, id: string) {
  const row = await first<{
    id: string;
    url: string;
    accountIds: string[];
    queueId: string | null;
    state: string;
  }>(
    db,
    `SELECT id,url,account_ids AS "accountIds",queue_id AS "queueId",state FROM rss_feeds
     WHERE workspace_id=$1 AND brand_id=$2 AND id=$3 FOR UPDATE`,
    [actor.workspaceId, brand.id, id],
  );
  ensure(row);
  checkAccounts(actor, row.accountIds);
  // A feed with a queue publishes on its own. Changing or stopping it is a scheduling decision.
  if (row.queueId) requireScope(actor, "schedule");
  return row;
}
export async function pauseFeed(context: Context, input: Input<"pause_feed">) {
  const row = await ownFeed(context, input.feedId);
  const state = input.paused ? "paused" : "active";
  // What appeared during the pause is never published on its own, like a missed repeating date.
  const skip = !input.paused && row.state === "paused" && !!row.queueId;
  await context.db.query(
    `UPDATE rss_feeds SET state=$2,grant_id=$3,next_at=now(),lease_until=NULL,last_error=NULL,
      checked_at=CASE WHEN $4 THEN NULL ELSE checked_at END,etag=CASE WHEN $4 THEN NULL ELSE etag END,
      modified=CASE WHEN $4 THEN NULL ELSE modified END WHERE id=$1`,
    [row.id, state, context.actor.grantId, skip],
  );
  return { id: row.id, state };
}
export async function deleteFeed(context: Context, input: Input<"delete_feed">) {
  const row = await ownFeed(context, input.feedId);
  await context.db.query("DELETE FROM rss_feeds WHERE id=$1", [row.id]);
  return { id: row.id, deleted: true };
}

type Feed = {
  id: string;
  version: string;
  workspaceId: string;
  brandId: string;
  grantId: string;
  url: string;
  template: string;
  accountIds: string[];
  queueId: string | null;
  etag: string | null;
  modified: string | null;
  fresh: boolean;
  recent: boolean | null;
};
async function download(feed: Feed, transport: Transport) {
  let url = externalUrl(feed.url);
  for (let hop = 0; hop < 4; hop++) {
    const reply = await transport(url, {
      maxBytes: 3 * 1048576,
      headers: {
        Accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
        ...(feed.etag && { "If-None-Match": feed.etag }),
        ...(feed.modified && { "If-Modified-Since": feed.modified }),
      },
    });
    if ([301, 302, 303, 307, 308].includes(reply.status) && reply.headers.location) {
      // Each hop is validated again before connecting.
      url = externalUrl(new URL(reply.headers.location, url).href);
      continue;
    }
    if (reply.status === 304) return;
    ensure(reply.status === 200, "feed_unavailable", 502);
    return reply;
  }
  throw new AppError("feed_unavailable", 502);
}
const perCheck = 5;
// Returns undefined, and changes nothing, when the feed was edited or paused during the download.
async function importEntries(feed: Feed, entries: Entry[]) {
  return transaction(async (db) => {
    await lockCalendar(db, feed.brandId);
    // Lock the approval before the feed, in the same order as a revocation.
    const actor = await approver(db, feed.grantId);
    const current = await first(
      db,
      `SELECT 1 FROM rss_feeds f JOIN workspaces w ON w.id=f.workspace_id
        WHERE f.id=$1 AND f.xmin::text=$2 AND f.state='active' AND NOT w.paused
        AND workspace_available(w.id,${cloud()}) FOR UPDATE OF f`,
      [feed.id, feed.version],
    );
    if (!current) return;
    if (!actor) {
      await db.query(
        "UPDATE rss_feeds SET state='paused',lease_until=NULL,last_error='approval_revoked' WHERE id=$1",
        [feed.id],
      );
      await notice(db, feed, "automation.failed", "approval_revoked");
      return;
    }
    const known = new Set(
      (
        await db.query<{ digest: string }>(
          "SELECT digest FROM rss_items WHERE feed_id=$1 AND digest=ANY($2)",
          [feed.id, entries.map((entry) => entry.key)],
        )
      ).rows.map((row) => row.digest),
    );
    // The first check only records what the feed already contains. So does one where nothing is
    // known anymore. The site probably changed its identifiers, and its archive is not new. A feed
    // that only creates drafts can still catch up after a long time without checks.
    const replaced =
      !feed.fresh &&
      (!!feed.queueId || !!feed.recent) &&
      entries.length > 1 &&
      !known.size &&
      !!(await first(db, "SELECT 1 FROM rss_items WHERE feed_id=$1 LIMIT 1", [feed.id]));
    const pending = feed.fresh || replaced ? [] : entries.filter((entry) => !known.has(entry.key));
    // Oldest first, so the queue keeps the order of publication. The rest wait for the next check.
    const selected = pending.reverse().slice(0, perCheck);
    const remember = (keys: string[], postId: string | null) =>
      db.query(
        "INSERT INTO rss_items(feed_id,digest,post_id) SELECT $1,unnest($2::text[]),$3 ON CONFLICT DO NOTHING",
        [feed.id, keys, postId],
      );
    if (feed.fresh || replaced)
      await remember(
        entries.map((entry) => entry.key),
        null,
      );
    if (replaced) {
      // Some sites invent new identifiers on every request. Stop instead of repeating the alert.
      await db.query(
        "UPDATE rss_feeds SET state='paused',lease_until=NULL,last_error='feed_replaced' WHERE id=$1",
        [feed.id],
      );
      await notice(db, feed, "automation.failed", "feed_replaced");
    }
    if (!selected.length) return { more: false };
    const brand = await first<Brand>(db, "SELECT id,name,timezone,simulated FROM brands WHERE id=$1", [
      feed.brandId,
    ]);
    const context = { db, actor, brand: brand! };
    for (const entry of selected) {
      const content: Content = {
        title: cut(entry.title, 200),
        text: fill(feed.template, entry),
        mediaIds: [],
        targets: feed.accountIds.map((accountId) => ({ accountId })),
      };
      const draft = await saveDraft(context, content);
      await remember([entry.key], draft.postId);
      if (!feed.queueId) continue;
      await db.query("SAVEPOINT queued_entry");
      try {
        await enqueue(context, feed.queueId, [{ postId: draft.postId, revision: draft.revision }]);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        // Keep the draft for review when it cannot be published as it is.
        await db.query("ROLLBACK TO SAVEPOINT queued_entry");
        await notice(db, feed, "automation.failed", error.code, draft.postId);
      }
    }
    return { more: pending.length > selected.length };
  });
}
export async function readFeed(transport: Transport = external, now = new Date()) {
  const feed = await first<Feed>(
    pool(),
    `UPDATE rss_feeds SET lease_until=$1::timestamptz+interval '3 minutes',next_at=$1::timestamptz+interval '30 minutes'
     WHERE id=(SELECT f.id FROM rss_feeds f JOIN workspaces w ON w.id=f.workspace_id
       WHERE f.state='active' AND NOT w.paused AND workspace_available(w.id,${cloud()}) AND f.next_at<=$1 AND (f.lease_until IS NULL OR f.lease_until<$1)
       ORDER BY f.next_at,f.id FOR UPDATE OF f SKIP LOCKED LIMIT 1)
     RETURNING id,xmin::text AS version,workspace_id AS "workspaceId",brand_id AS "brandId",grant_id AS "grantId",url,template,
      account_ids AS "accountIds",queue_id AS "queueId",etag,modified,checked_at IS NULL AS fresh,
      checked_at>$1::timestamptz-interval '1 day' AS recent`,
    [now],
  );
  if (!feed) return false;
  // The UPDATE's row version identifies this claim. Edits, pauses and a new
  // worker invalidate it, even if the URL and all options look identical.
  let error: string | null = null,
    more = false;
  let reply;
  try {
    reply = await download(feed, transport).catch((cause) => {
      throw cause instanceof AppError ? cause : new AppError("feed_unavailable", 502);
    });
    if (reply) {
      const result = await importEntries(feed, parseFeed(reply.body));
      // The next check starts over with the current settings.
      if (!result) {
        await pool().query("UPDATE rss_feeds SET lease_until=NULL WHERE id=$1 AND xmin::text=$2", [
          feed.id,
          feed.version,
        ]);
        return true;
      }
      more = result.more;
    }
  } catch (cause) {
    // Anything unexpected is logged without its details, like in the API.
    error = publicError(cause).code;
  }
  await pool().query(
    `UPDATE rss_feeds SET lease_until=NULL,last_error=$2,
      checked_at=CASE WHEN $2::text IS NULL THEN $3::timestamptz ELSE checked_at END,
      etag=CASE WHEN $4 THEN $5 ELSE etag END,modified=CASE WHEN $4 THEN $6 ELSE modified END
     WHERE id=$1 AND xmin::text=$7`,
    [
      feed.id,
      error,
      now,
      // Do not accept a validator while entries are still waiting for the next check.
      !!reply && !error && !more,
      reply?.headers.etag?.slice(0, 300) ?? null,
      reply?.headers["last-modified"]?.slice(0, 100) ?? null,
      feed.version,
    ],
  );
  return true;
}
