import { z } from "zod";
import { discardBody } from "../core/http-body";
import { excerpt } from "../core/text";
import type { Network } from "./contract";
import { bearer, form, graph, payload, ProviderError, query, remote, request, youtube } from "./http";

export type CommentAccount = { network: Network; remoteId: string };
export type RemoteComment = {
  id: string;
  parentId: string | null;
  author: string | null;
  text: string;
  createdAt: string;
  likes: number | null;
  hidden: boolean | null;
  own: boolean;
  remoteId: string;
  post: string | null;
  url: string | null;
};
export const commentNetworks: readonly Network[] = ["instagram", "facebook", "youtube"];
const id = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
// YouTube joins a thread and its reply with a dot.
const threadId = z.string().regex(/^[A-Za-z0-9_-]{1,200}(\.[A-Za-z0-9_-]{1,200})?$/);
const count = z.coerce.number().int().nonnegative().nullish();
const text = z.string().nullish();
const instant = (value: string | null | undefined) => {
  const time = Date.parse(value ?? "");
  if (Number.isNaN(time)) throw new ProviderError("invalid_response");
  return new Date(time).toISOString();
};
const link = (value: string | null | undefined, host: RegExp) =>
  value &&
  URL.canParse(value) &&
  new URL(value).protocol === "https:" &&
  host.test(new URL(value).hostname)
    ? value
    : null;
const list = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item) }).nullish();

const igReply = z.object({
  id,
  text,
  username: text,
  timestamp: text,
  like_count: count,
  hidden: z.boolean().nullish(),
});
const igMedia = z.object({
  username: text,
  media: list(
    z.object({
      id,
      caption: text,
      permalink: text,
      comments: list(igReply.extend({ replies: list(igReply) })),
    }),
  ),
});
async function instagram(account: CommentAccount, token: string): Promise<RemoteComment[]> {
  const fields = "id,text,username,timestamp,like_count,hidden";
  const found = await request(
    igMedia,
    query(graph("instagram", id.parse(account.remoteId)), {
      fields: `username,media.limit(12){id,caption,permalink,comments.limit(25){${fields},replies.limit(10){${fields}}}}`,
    }),
    { headers: bearer(token) },
  );
  return (found.media?.data ?? []).flatMap((media) => {
    const read = (item: z.infer<typeof igReply>, parentId: string | null): RemoteComment => ({
      id: item.id,
      parentId,
      author: item.username ?? null,
      text: item.text ?? "",
      createdAt: instant(item.timestamp),
      likes: item.like_count ?? null,
      hidden: item.hidden ?? null,
      own: !!item.username && item.username === found.username,
      remoteId: media.id,
      post: media.caption ?? null,
      url: link(media.permalink, /(^|\.)instagram\.com$/),
    });
    return (media.comments?.data ?? []).flatMap((item) => [
      read(item, null),
      ...(item.replies?.data ?? []).map((reply) => read(reply, item.id)),
    ]);
  });
}
const fbComment = z.object({
  id,
  message: text,
  created_time: text,
  from: z.object({ id: z.string(), name: text }).nullish(),
  like_count: count,
  parent: z.object({ id }).nullish(),
});
async function facebook(account: CommentAccount, token: string): Promise<RemoteComment[]> {
  const found = await request(
    z.object({
      data: z.array(z.object({ id, message: text, permalink_url: text, comments: list(fbComment) })),
    }),
    query(graph("facebook", id.parse(account.remoteId) + "/posts"), {
      limit: "15",
      fields:
        "id,message,permalink_url,comments.filter(stream).limit(40){id,message,created_time,from,like_count,parent}",
    }),
    { headers: bearer(token) },
  );
  return found.data.flatMap((post) =>
    (post.comments?.data ?? []).map((item) => ({
      id: item.id,
      parentId: item.parent?.id ?? null,
      author: item.from?.name ?? null,
      text: item.message ?? "",
      createdAt: instant(item.created_time),
      likes: item.like_count ?? null,
      // Meta does not document a readable hidden state for Page comments.
      hidden: null,
      own: item.from?.id === account.remoteId,
      remoteId: post.id,
      post: post.message ?? null,
      url: link(post.permalink_url, /(^|\.)facebook\.com$/),
    })),
  );
}
const ytComment = z.object({
  id: threadId,
  snippet: z.object({
    textOriginal: text,
    textDisplay: text,
    authorDisplayName: text,
    authorChannelId: z.object({ value: z.string() }).nullish(),
    likeCount: count,
    publishedAt: text,
  }),
});
async function youtubeThreads(account: CommentAccount, token: string): Promise<RemoteComment[]> {
  const found = await request(
    z.object({
      items: z.array(
        z.object({
          snippet: z.object({ videoId: id, topLevelComment: ytComment }),
          replies: z.object({ comments: z.array(ytComment) }).nullish(),
        }),
      ),
    }),
    query(youtube("commentThreads"), {
      part: "snippet,replies",
      allThreadsRelatedToChannelId: id.parse(account.remoteId),
      maxResults: "60",
      order: "time",
      textFormat: "plainText",
    }),
    { headers: bearer(token) },
  );
  return found.items.flatMap(({ snippet, replies }) => {
    const top = snippet.topLevelComment;
    const read = (item: z.infer<typeof ytComment>, parentId: string | null): RemoteComment => ({
      id: item.id,
      parentId,
      author: item.snippet.authorDisplayName ?? null,
      text: item.snippet.textOriginal ?? item.snippet.textDisplay ?? "",
      createdAt: instant(item.snippet.publishedAt),
      likes: item.snippet.likeCount ?? null,
      hidden: false,
      own: item.snippet.authorChannelId?.value === account.remoteId,
      remoteId: snippet.videoId,
      post: null,
      url: `https://www.youtube.com/watch?v=${snippet.videoId}&lc=${encodeURIComponent(item.id)}`,
    });
    return [read(top, null), ...(replies?.comments ?? []).map((item) => read(item, top.id))];
  });
}
export async function readComments(account: CommentAccount, token: string) {
  const found = await (account.network === "instagram"
    ? instagram(account, token)
    : account.network === "facebook"
      ? facebook(account, token)
      : youtubeThreads(account, token));
  return found
    .map((item) => ({
      ...item,
      text: excerpt(item.text, 10000),
      post: item.post ? excerpt(item.post, 160) : null,
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function answerComment(
  account: CommentAccount,
  token: string,
  commentId: string,
  message: string,
) {
  if (account.network === "youtube")
    return request(
      z.object({ id: threadId }),
      query(youtube("comments"), { part: "snippet" }),
      payload({ snippet: { parentId: threadId.parse(commentId), textOriginal: message } }, token),
    );
  const edge = account.network === "instagram" ? "/replies" : "/comments";
  return request(
    z.object({ id }),
    graph(account.network as "instagram" | "facebook", id.parse(commentId) + edge),
    form({ message }, token),
  );
}
export async function hideComment(
  account: CommentAccount,
  token: string,
  commentId: string,
  hidden: boolean,
) {
  if (account.network !== "youtube") {
    const field = account.network === "instagram" ? "hide" : "is_hidden";
    await request(
      z.object({ success: z.literal(true) }),
      graph(account.network as "instagram" | "facebook", id.parse(commentId)),
      form({ [field]: String(hidden) }, token),
    );
    return;
  }
  // Holding a comment for review can be undone. Rejecting it cannot.
  const response = await remote(
    query(youtube("comments/setModerationStatus"), {
      id: threadId.parse(commentId),
      moderationStatus: hidden ? "heldForReview" : "published",
    }),
    { method: "POST", headers: { ...bearer(token), "Content-Length": "0" } },
  );
  await discardBody(response);
  if (response.ok) return;
  throw new ProviderError(
    response.status === 401
      ? "reconnect"
      : response.status === 403
        ? "permission_denied"
        : response.status >= 500
          ? "network_error"
          : "provider_rejected",
  );
}
