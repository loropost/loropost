import type { Brand, Input } from "../contracts/index";
import { first, transaction, type Db } from "../db/index";
import { cloud } from "./deployment";
import { deliveryWindowMs } from "./runtime";
import { ProviderError } from "../providers/http";
import {
  answerComment,
  commentNetworks,
  hideComment,
  readComments,
  type RemoteComment,
} from "../providers/inbox";
import { accountPermissions, type PermissionSource } from "../providers/permissions";
import { accessToken } from "../providers/tokens";
import {
  AppError,
  checkAccounts,
  ensure,
  limit,
  lockGrant,
  missingPermission,
  type Actor,
} from "./security";

type Context = { db: Db; actor: Actor; brand: Brand };
type Account = PermissionSource & {
  id: string;
  name: string;
  grantId: string;
  remoteId: string;
  authorizationVersion: number;
};
import { Deferred } from "./checked-transaction";
async function open({ db, actor, brand }: Context, accountId: string) {
  checkAccounts(actor, [accountId]);
  const account = await first<Account>(
    db,
    `SELECT a.id,a.name,a.network,a.state,a.remote_id AS "remoteId",a.grant_id AS "grantId",a.authorization_version AS "authorizationVersion",g.scopes,g.scopes_verified AS verified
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
      missingPermission(account.network, "comment"),
      403,
    );
    // Every call reads the network live and spends a daily quota shared with metrics and
    // delivery checks. A client counts apart, so it can neither use it up nor block the owner.
    const client = actor.kind === "session" ? "" : "/" + actor.grantId;
    await limit("comments:" + account.id + client, 30, 60, db);
    if (client) await limit("comments-day:" + account.id + client, 300, 86400, db);
  }
  const token = () =>
    accessToken({
      grantId: account.grantId,
      authorizationVersion: account.authorizationVersion,
      remoteId: account.remoteId,
      brandId: brand.id,
      workspaceId: actor.workspaceId,
      accountId: account.id,
      network: account.network,
    });
  return { account, token };
}
function allowWrites(context: Context) {
  if (cloud() && !context.brand.simulated)
    ensure(deliveryWindowMs() !== null, "delivery_disabled", 409);
}

// Looking up a comment can take several provider requests. Never keep locks
// open for them, and revalidate the session and destination before the write.
async function recheck({ actor, brand }: Context, account: Account, writing: boolean) {
  await transaction(async (db) => {
    await lockGrant(db, actor, brand.id);
    const current = await first(
      db,
      `SELECT 1 FROM social_accounts a JOIN workspaces w ON w.id=a.workspace_id
      JOIN oauth_grants g ON g.id=a.grant_id AND g.revoked_at IS NULL
      WHERE a.id=$1 AND a.workspace_id=$2 AND a.brand_id=$3 AND a.grant_id=$4 AND a.remote_id=$5 AND a.state='active'
      AND (NOT $6::boolean OR NOT w.paused) AND a.authorization_version=$7`,
      [
        account.id,
        actor.workspaceId,
        brand.id,
        account.grantId,
        account.remoteId,
        writing && cloud(),
        account.authorizationVersion,
      ],
    );
    ensure(current, "account_unavailable", 409);
  });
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
function explain(error: unknown): never {
  if (!(error instanceof ProviderError)) throw error;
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
  // A comment waits for an answer while the thread has nothing from the account itself.
  const present = (items: RemoteComment[]) => {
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
  };
  if (brand.simulated)
    return present(
      posts.slice(0, 3).flatMap((post, index) =>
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
      ),
    );
  return new Deferred(async () => {
    try {
      const items = await readComments(account, await token());
      await recheck(context, account, false);
      return present(items);
    } catch (error) {
      explain(error);
    }
  });
}
export async function replyToComment(context: Context, input: Input<"reply_to_comment">) {
  const { account, token } = await open(context, input.accountId);
  allowWrites(context);
  const longest = { instagram: 2200, facebook: 8000, youtube: 10000 }[account.network as "youtube"];
  ensure(input.text.length <= longest, "comment_too_long", 422);
  if (context.brand.simulated) return { commentId: input.commentId, replyId: "sample-reply" };
  return new Deferred(async () => {
    const access = await token().catch(explain);
    await received(account, access, input.commentId).catch(explain);
    await recheck(context, account, true);
    allowWrites(context);
    try {
      const { id } = await answerComment(account, access, input.commentId, input.text);
      return { commentId: input.commentId, replyId: id };
    } catch (error) {
      // Only a clear refusal can be tried again. The reply may exist when its answer was lost.
      if (
        !(error instanceof ProviderError) ||
        ["network_error", "invalid_response"].includes(error.kind)
      )
        throw new AppError("reply_unconfirmed", 502);
      explain(error);
    }
  });
}
export async function setCommentHidden(context: Context, input: Input<"hide_comment">) {
  const { account, token } = await open(context, input.accountId);
  allowWrites(context);
  const done = { commentId: input.commentId, hidden: input.hidden };
  if (context.brand.simulated) return done;
  return new Deferred(async () => {
    try {
      const access = await token();
      await received(account, access, input.commentId);
      await recheck(context, account, true);
      allowWrites(context);
      await hideComment(account, access, input.commentId, input.hidden);
      return done;
    } catch (error) {
      explain(error);
    }
  });
}
