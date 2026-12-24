import type { Brand, Input } from "../contracts/index";
import { first, pool, type Db } from "../db/index";
import { ProviderError } from "../providers/http";
import { answerComment, commentNetworks, hideComment, readComments } from "../providers/inbox";
import { accountPermissions, type PermissionSource } from "../providers/permissions";
import { accessToken } from "../providers/tokens";
import { AppError, checkAccounts, ensure, limit, type Actor } from "./security";

type Context = { db: Db; actor: Actor; brand: Brand };
type Account = PermissionSource & { id: string; name: string; grantId: string; remoteId: string };
async function open({ db, actor, brand }: Context, accountId: string) {
  checkAccounts(actor, [accountId]);
  const account = await first<Account>(
    db,
    `SELECT a.id,a.name,a.network,a.state,a.remote_id AS "remoteId",a.grant_id AS "grantId",g.scopes,g.scopes_verified AS verified
     FROM social_accounts a LEFT JOIN oauth_grants g ON g.id=a.grant_id AND g.revoked_at IS NULL
     WHERE a.workspace_id=$1 AND a.brand_id=$2 AND a.id=$3`,
    [actor.workspaceId, brand.id, accountId],
  );
  ensure(account);
  ensure(commentNetworks.includes(account.network), "comments_unavailable", 422);
  ensure(account.state === "active", "account_unavailable", 409);
  if (!brand.simulated) {
    ensure(
      accountPermissions(account, false).commentPermission !== "missing",
      "comment_permission",
      403,
    );
    await limit("comments:" + account.id, 30, 60, db);
  }
  // Outside this transaction, so a slow answer never holds the credentials the worker needs.
  const token = () =>
    accessToken({
      grantId: account.grantId,
      brandId: brand.id,
      workspaceId: actor.workspaceId,
      accountId: account.id,
      network: account.network,
    });
  return { account, token };
}
// Some networks let an account comment anywhere. Only comments received on its own posts are in reach.
async function received(account: Account, token: string, commentId: string) {
  const items = await readComments(account, token);
  ensure(
    items.some((item) => item.id === commentId),
    "not_found",
    404,
  );
}
// The reply may exist even though its confirmation was lost.
const unconfirmed = (error: ProviderError) =>
  ["network_error", "invalid_response"].includes(error.kind);
function explain(error: unknown, writing: boolean): never {
  if (!(error instanceof ProviderError)) throw error;
  if (writing && unconfirmed(error)) throw new AppError("reply_unconfirmed", 502);
  if (error.kind === "permission_denied") throw new AppError("comment_permission", 403);
  if (error.kind === "rate_limited") throw new AppError("rate_limited", 429, undefined, error.delay);
  throw new AppError(error.kind, error.kind === "reconnect" ? 409 : 502);
}
const samples: [string, string][] = [
  ["@coast.notes", "Where was this taken? It looks amazing."],
  ["@luna.travels", "¿Tenéis la guía en español?"],
];
// Comments are read live and never stored. Only the text of the matching local post is looked up.
export async function listComments(context: Context, input: Input<"list_comments">) {
  const { db, actor, brand } = context;
  const { account, token } = await open(context, input.accountId);
  const { rows: posts } = await db.query<{ remoteId: string; postId: string; title: string }>(
    `SELECT t.remote_id AS "remoteId",t.post_id AS "postId",left(COALESCE(NULLIF(r.content->>'title',''),r.content->>'text'),160) AS title
     FROM post_targets t JOIN post_revisions r ON r.post_id=t.post_id AND r.revision=t.revision
     WHERE t.workspace_id=$1 AND t.account_id=$2 AND t.state='published' AND t.remote_id IS NOT NULL
      AND ($3::uuid[] IS NULL OR NOT EXISTS(SELECT 1 FROM post_targets h WHERE h.post_id=t.post_id AND h.revision=t.revision AND NOT (h.account_id=ANY($3))))
     ORDER BY t.published_at DESC LIMIT 100`,
    [actor.workspaceId, account.id, actor.accountIds],
  );
  const local = new Map(posts.map((post) => [post.remoteId, post]));
  let items;
  if (brand.simulated)
    items = posts.slice(0, 3).flatMap((post, index) =>
      samples.slice(0, 2 - (index % 2)).map(([author, text], position) => ({
        id: `sample-${index}-${position}`,
        parentId: null,
        author,
        text,
        createdAt: new Date(Date.now() - (index * 5 + position + 1) * 3600000).toISOString(),
        likes: position,
        hidden: false,
        own: false,
        remoteId: post.remoteId,
        post: post.title,
        url: null,
      })),
    );
  else
    try {
      items = await readComments(account, await token());
    } catch (error) {
      explain(error, false);
    }
  // A comment waits for an answer while the thread has nothing from the account itself.
  const answered = new Set(items.filter((item) => item.own).map((item) => item.parentId));
  return {
    accountId: account.id,
    items: items.slice(0, 300).map((item) => ({
      ...item,
      post: local.get(item.remoteId)?.title ?? item.post,
      postId: local.get(item.remoteId)?.postId ?? null,
      answered: item.own || answered.has(item.parentId ?? item.id),
    })),
  };
}
export async function replyToComment(context: Context, input: Input<"reply_to_comment">) {
  const { account, token } = await open(context, input.accountId);
  const longest = { instagram: 2200, facebook: 8000, youtube: 10000 }[account.network as "youtube"];
  ensure(input.text.length <= longest, "comment_too_long", 422);
  if (context.brand.simulated) return { commentId: input.commentId, replyId: "sample-reply" };
  const access = await token().catch((error) => explain(error, false));
  await received(account, access, input.commentId).catch((error) => explain(error, false));
  // Written before the request and outside this transaction, whose own record disappears when it
  // fails. A repeated request then reports the doubt instead of replying again.
  const attempt = [context.actor.grantId, "reply/" + input.requestId];
  const started = await pool().query(
    "INSERT INTO request_keys(grant_id,request_key,digest) VALUES ($1,$2,'started') ON CONFLICT DO NOTHING",
    attempt,
  );
  ensure(started.rowCount, "reply_unconfirmed", 502);
  const finish = (db: Db) =>
    db.query("DELETE FROM request_keys WHERE grant_id=$1 AND request_key=$2", attempt);
  let reply;
  try {
    reply = await answerComment(account, access, input.commentId, input.text);
  } catch (error) {
    // Only a clear refusal can be tried again.
    if (error instanceof ProviderError && !unconfirmed(error)) await finish(pool());
    explain(error, true);
  }
  await finish(context.db);
  return { commentId: input.commentId, replyId: reply.id };
}
export async function setCommentHidden(context: Context, input: Input<"hide_comment">) {
  const { account, token } = await open(context, input.accountId);
  if (!context.brand.simulated)
    try {
      const access = await token();
      await received(account, access, input.commentId);
      await hideComment(account, access, input.commentId, input.hidden);
    } catch (error) {
      // Hiding twice has no further effect, so this is safe to repeat.
      explain(error, false);
    }
  return { commentId: input.commentId, hidden: input.hidden };
}
