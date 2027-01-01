import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { pool } from "../db/index";
import {
  beginning,
  type Collection,
  type Observation,
  type PublishedPost,
  type SyncAccount,
} from "../core/analytics";
import { excerpt } from "../core/text";
import { linkedinHeaders, linkedinOwner, linkedinUrl, postUrn } from "./linkedin";
import { organization } from "./linkedin-login";
import { accessToken } from "./tokens";
import {
  channelPhoto,
  channelSnippet,
  pagePicture,
  photoField,
  postCover,
  postUrl,
  profileHandle,
  thumbnail,
} from "./profile";
import { bearer, request, query, graph, tiktok, youtube, identifier, ProviderError } from "./http";
type Results = Collection;
type Entry = { id?: string; title?: string; format?: string };
type Listed = Omit<PublishedPost, "publishedAt"> & { publishedAt?: string | number };
// A full pass covers twice the longest report, so it can be compared with the period before.
// The page limit ends a listing that keeps returning empty pages with a new cursor.
const history = { posts: 300, days: 185, pages: 30 };
function collector(account: SyncAccount, token: string) {
  const output: Results = { samples: [], published: [] };
  const options = { headers: bearer(token) };
  function add(entry: Entry, values: Record<string, unknown>, attributes: Partial<Observation> = {}) {
    for (const [metric, raw] of Object.entries(values)) {
      if (typeof raw !== "number" && !(typeof raw === "string" && /^\d+(\.\d+)?$/.test(raw))) continue;
      const value = Number(raw);
      if (Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER)
        output.samples.push({
          metric,
          value,
          remoteId: entry.id,
          remoteTitle: entry.title && excerpt(entry.title, 200),
          format: entry.format,
          ...attributes,
        });
    }
  }
  async function optional<T>(work: () => Promise<T>) {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ProviderError && ["reconnect", "rate_limited"].includes(error.kind))
        throw error;
      output.warning =
        error instanceof ProviderError && error.kind === "permission_denied"
          ? "permission_denied"
          : "partial_metrics";
    }
  }
  function publish({ publishedAt, url, title, ...post }: Listed) {
    if (!publishedAt) return;
    const date = new Date(typeof publishedAt === "number" ? publishedAt * 1000 : publishedAt);
    if (Number.isNaN(date.getTime()) || date.getTime() > Date.now() + 86400000) return;
    output.published!.push({
      ...post,
      title: title?.trim() || undefined,
      publishedAt: date.toISOString(),
      url: postUrl(account.network, url),
    });
    return date.getTime();
  }
  // Absence from a complete listing can erase a local record. A missing
  // date or an invalid continuation must never count as proof of absence.
  async function listing(
    read: (cursor?: string) => Promise<{ dates: (number | undefined)[]; next?: string | null }>,
  ) {
    const seen = new Set<string>();
    let cursor: string | undefined,
      count = 0,
      oldest = Infinity,
      dated = true,
      ordered = true;
    for (;;) {
      let page;
      try {
        page = await read(cursor);
      } catch (error) {
        if (!cursor) throw error;
        output.warning ??= "partial_metrics";
        return;
      }
      count += page.dates.length;
      for (const date of page.dates) {
        if (date === undefined || !Number.isFinite(date) || date <= 0 || date > Date.now() + 86400000) {
          dated = false;
          continue;
        }
        if (date > oldest) ordered = false;
        oldest = Math.min(oldest, date);
      }
      if (page.next === undefined) return dated ? beginning : undefined;
      if (!page.next || seen.has(page.next)) {
        output.warning ??= "partial_metrics";
        return;
      }
      seen.add(page.next);
      if (!account.deep) return;
      if (
        count >= history.posts ||
        seen.size >= history.pages ||
        oldest < Date.now() - history.days * 86400000
      ) {
        // A tie can continue onto the unread page.
        if (dated && ordered && Number.isFinite(oldest)) return new Date(oldest + 1).toISOString();
        return;
      }
      cursor = page.next;
    }
  }
  return { add, optional, publish, listing, output, options };
}
const paging = z
  .object({ next: z.string().optional(), cursors: z.object({ after: z.string().max(2048) }).nullish() })
  .nullish()
  .catch({ next: "" });
// Never follow arbitrary paging links. Only their cursor is used.
const after = (page: z.infer<typeof paging>) =>
  page?.next === undefined ? undefined : (page.next && page.cursors?.after?.trim()) || null;
const instant = z.union([z.string(), z.number()]).optional().catch(undefined);
const count = z.union([z.number(), z.string()]).nullish();
const insights = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      values: z.array(z.object({ value: count })).optional(),
      total_value: z.object({ value: count }).optional(),
    }),
  ),
});
async function instagramStats(account: SyncAccount, token: string) {
  const { options, add, optional, publish, listing, output } = collector(account, token);
  const path = graph("instagram", identifier.parse(account.remoteId));
  const profile = await request(
    z.object({
      followers_count: count,
      media_count: count,
      profile_picture_url: photoField,
      username: z.string().optional(),
    }),
    query(path, { fields: "followers_count,media_count,username,profile_picture_url" }),
    options,
  );
  output.profileName = profileHandle(profile.username);
  output.profileImage = await thumbnail("instagram", profile.profile_picture_url);
  add({}, { followers: profile.followers_count, posts: profile.media_count });
  let expanded = true;
  output.listedFrom = await listing(async (cursor) => {
    const read = (fields: string) =>
      request(
        instagramMedia,
        query(path + "/media", { fields, limit: "25", ...(cursor ? { after: cursor } : {}) }),
        options,
      );
    // One request returns the insights of every item. Fall back to separate reads if refused.
    const media = expanded
      ? await read(instagramFields + ",insights.metric(" + instagramInsights + ")").catch((error) => {
          if (!refused(error)) throw error;
          expanded = false;
          return read(instagramFields);
        })
      : await read(instagramFields);
    const dates = [];
    for (const [index, item] of media.data.entries()) {
      const entry = {
        id: item.id,
        title: item.caption,
        format: item.media_type === "VIDEO" ? "video" : "image",
      };
      add(entry, { likes: item.like_count, comments: item.comments_count });
      dates.push(
        publish({
          ...entry,
          publishedAt: item.timestamp,
          url: item.permalink ?? undefined,
          image: item.thumbnail_url || item.media_url,
        }),
      );
      const record = (stats: z.infer<typeof insights>) => {
        for (const stat of stats.data)
          if (instagramInsights.split(",").includes(stat.name))
            add(entry, {
              [stat.name === "saved" ? "saves" : stat.name]:
                stat.total_value?.value ?? stat.values?.[0]?.value,
            });
      };
      if (item.insights) record(item.insights);
      else if (!expanded && !cursor && index < 10)
        await optional(async () =>
          record(
            await request(
              insights,
              query(graph("instagram", item.id + "/insights"), { metric: instagramInsights }),
              options,
            ),
          ),
        );
    }
    return { dates, next: after(media.paging) };
  });
  return output;
}
const instagramInsights = "views,reach,saved,shares";
const instagramFields =
  "id,caption,media_type,like_count,comments_count,timestamp,permalink,thumbnail_url,media_url";
const instagramMedia = z.object({
  data: z.array(
    z.object({
      id: identifier,
      caption: z.string().optional(),
      media_type: z.string(),
      like_count: count,
      comments_count: count,
      timestamp: instant,
      permalink: z.string().nullish(),
      thumbnail_url: photoField,
      media_url: photoField,
      insights: insights.nullish().catch(undefined),
    }),
  ),
  paging,
});
const refused = (error: unknown) =>
  error instanceof ProviderError &&
  ["permission_denied", "provider_rejected", "invalid_response"].includes(error.kind);
const facebookInsights = z.object({
  data: z.array(
    z.object({
      name: z.string(),
      values: z.array(z.object({ value: z.union([count, z.record(z.string(), count)]) })).optional(),
    }),
  ),
});
const pagePosts = z.object({
  data: z.array(
    z.object({
      id: identifier,
      message: z.string().optional(),
      shares: z.object({ count }).optional(),
      full_picture: photoField,
      created_time: instant,
      permalink_url: z.string().nullish(),
      insights: facebookInsights.nullish(),
    }),
  ),
  paging,
});
const pageReels = z.object({
  data: z.array(
    z.object({
      id: identifier,
      description: z.string().optional(),
      views: count,
      created_time: instant,
      permalink_url: z.string().nullish(),
      picture: photoField,
    }),
  ),
  paging,
});
const pagePostFields = "id,message,shares,full_picture,created_time,permalink_url";
const pagePostInsights =
  "insights.metric(post_media_view,post_activity_by_action_type,post_reactions_by_type_total)";

function facebookPostCounts(item: z.infer<typeof pagePosts>["data"][number]) {
  const metric = (name: string) =>
    item.insights?.data.find((stat) => stat.name === name)?.values?.[0]?.value;
  const actions = metric("post_activity_by_action_type");
  const totals = actions && typeof actions === "object" ? actions : undefined;
  const breakdown = metric("post_reactions_by_type_total");
  const values = breakdown && typeof breakdown === "object" ? Object.values(breakdown) : [];
  // Missing reactions must not turn into zero, and action types overlap with reactions.
  const reactions =
    values.length &&
    values.every((value) =>
      typeof value === "number"
        ? Number.isSafeInteger(value) && value >= 0
        : typeof value === "string" && /^\d+$/.test(value),
    )
      ? values.reduce<number>((sum, value) => sum + Number(value), 0)
      : undefined;
  return {
    views: metric("post_media_view"),
    // A breakdown that arrives without an action means nobody did it.
    reactions: reactions ?? (breakdown && !values.length ? 0 : undefined),
    comments: totals && (totals.comment ?? 0),
    shares: item.shares?.count ?? (totals && (totals.share ?? 0)),
  };
}

async function facebookStats(account: SyncAccount, token: string) {
  const { options, add, optional, publish, listing, output } = collector(account, token);
  const path = graph("facebook", identifier.parse(account.remoteId));
  const profile = await request(
    z.object({
      followers_count: count,
      picture: pagePicture,
      username: z.string().nullish(),
      name: z.string().optional(),
    }),
    query(path, { fields: "followers_count,name,username,picture.type(large)" }),
    options,
  );
  output.profileName = profile.name;
  output.profileHandle = profileHandle(profile.username);
  output.profileImage = await thumbnail(
    "facebook",
    profile.picture?.data.is_silhouette ? null : profile.picture?.data.url,
  );
  add({}, { followers: profile.followers_count });
  // Aggregate Insights avoid requesting individual users' comments or reactions.
  // Read every post's counters in one Graph request with field expansion.
  const items: z.infer<typeof pagePosts>["data"] = [];
  let expanded = true;
  const feedFrom = await optional(() =>
    listing(async (cursor) => {
      const read = (fields: string) =>
        request(
          pagePosts,
          query(path + "/published_posts", {
            fields,
            limit: "25",
            ...(cursor ? { after: cursor } : {}),
          }),
          options,
        );
      const feed = expanded
        ? await read(pagePostFields + "," + pagePostInsights).catch((error) => {
            if (!refused(error)) throw error;
            expanded = false;
            output.warning = "partial_metrics";
            return read(pagePostFields);
          })
        : await read(pagePostFields);
      if (feed.data.some((item) => !item.insights?.data.length)) output.warning = "partial_metrics";
      items.push(...feed.data);
      return {
        dates: feed.data.map((item) => Date.parse(String(item.created_time)) || undefined),
        next: after(feed.paging),
      };
    }),
  );
  const reels: z.infer<typeof pageReels>["data"] = [];
  const reelsFrom = await optional(() =>
    listing(async (cursor) => {
      const result = await request(
        pageReels,
        query(path + "/video_reels", {
          fields: "id,description,views,created_time,permalink_url,picture",
          limit: "25",
          ...(cursor ? { after: cursor } : {}),
        }),
        options,
      );
      reels.push(...result.data);
      return {
        dates: result.data.map((item) => Date.parse(String(item.created_time)) || undefined),
        next: after(result.paging),
      };
    }),
  );
  if (feedFrom && reelsFrom) output.listedFrom = feedFrom > reelsFrom ? feedFrom : reelsFrom;
  // A Reel is also a Page post with another identifier. Keep only the video one, which is
  // what publishing returns, so nothing is counted twice.
  const known = new Map(reels.map((reel) => [reel.id, reel]));
  const matches = new Map<string, string>();
  const distinct = [...new Map(items.map((item) => [item.id, item])).values()];
  for (const item of distinct) {
    const direct = /\/(?:reel|videos(?:\/[^/]+)*)\/(\d+)/.exec(item.permalink_url ?? "")?.[1];
    if (direct || known.has(item.id)) matches.set(item.id, direct ?? item.id);
  }
  // Prefer an explicit link. Only infer a pairing when unambiguous in
  // both directions. Reused captions alone are not unique identifiers.
  const unlinked = distinct.filter((item) => item.message && !matches.has(item.id));
  const linked = new Set(matches.values());
  const candidates = [...known.values()].filter((reel) => reel.description && !linked.has(reel.id));
  for (const item of unlinked) {
    const possible = candidates.filter((reel) => sameReel(reel, item));
    if (
      possible.length === 1 &&
      !unlinked.some((other) => other !== item && sameReel(possible[0], other))
    )
      matches.set(item.id, possible[0].id);
  }
  output.merged = [];
  for (const item of distinct) {
    const video = matches.get(item.id);
    const reel = video ? known.get(video) : undefined;
    if (video) {
      known.delete(video);
      if (item.id !== video) output.merged.push({ from: item.id, to: video });
    }
    const entry = {
      id: video ?? item.id,
      title: item.message ?? reel?.description,
      format: video ? "video" : item.full_picture ? "image" : "text",
    };
    const counts = facebookPostCounts(item);
    add(entry, { ...counts, views: counts.views ?? reel?.views });
    publish({
      ...entry,
      publishedAt: item.created_time,
      url: publicPage(item.permalink_url ?? reel?.permalink_url),
      image: item.full_picture || reel?.picture,
    });
  }
  for (const reel of known.values()) {
    const entry = { id: reel.id, title: reel.description, format: "video" };
    add(entry, { views: reel.views });
    publish({
      ...entry,
      publishedAt: reel.created_time,
      url: publicPage(reel.permalink_url),
      image: reel.picture,
    });
  }
  return output;
}
const publicPage = (path?: string | null) =>
  path?.startsWith("/") ? "https://www.facebook.com" + path : (path ?? undefined);
function sameReel(
  reel: z.infer<typeof pageReels>["data"][number],
  post: z.infer<typeof pagePosts>["data"][number],
) {
  const gap = Date.parse(String(reel.created_time)) - Date.parse(String(post.created_time));
  return !!reel.description && reel.description === post.message && Math.abs(gap) < 600000;
}
async function tiktokStats(account: SyncAccount, token: string) {
  const { options, add, optional, publish, listing, output } = collector(account, token);
  const profile = await request(
    z.object({
      data: z.object({
        user: z.object({
          open_id: identifier,
          display_name: z.string().optional(),
          avatar_url: photoField,
          avatar_url_100: photoField,
          follower_count: count,
          likes_count: count,
          video_count: count,
        }),
      }),
    }),
    query(tiktok("user/info"), {
      fields: "open_id,display_name,avatar_url,avatar_url_100,follower_count,likes_count,video_count",
    }),
    options,
  );
  const user = profile.data.user;
  if (user.open_id !== account.remoteId) throw new ProviderError("reconnect");
  output.profileName = user.display_name;
  output.profileImage = await thumbnail("tiktok", user.avatar_url, undefined, user.avatar_url_100);
  add({}, { followers: user.follower_count, likes: user.likes_count, videos: user.video_count });
  output.listedFrom = await optional(() =>
    listing(async (cursor) => {
      const { data } = await request(
        tiktokVideos,
        query(tiktok("video/list"), {
          fields:
            "id,title,video_description,create_time,share_url,cover_image_url,view_count,comment_count,like_count,share_count",
        }),
        {
          method: "POST",
          headers: { ...options.headers, "Content-Type": "application/json" },
          body: JSON.stringify({ max_count: 20, ...(cursor ? { cursor: Number(cursor) } : {}) }),
        },
      );
      const dates = data.videos.map((item) => {
        const entry = { id: item.id, title: item.title || item.video_description, format: "video" };
        add(entry, {
          views: item.view_count,
          likes: item.like_count,
          comments: item.comment_count,
          shares: item.share_count,
        });
        return publish({
          ...entry,
          publishedAt: item.create_time,
          url: item.share_url ?? undefined,
          image: item.cover_image_url,
        });
      });
      return {
        dates,
        next:
          data.has_more === false
            ? undefined
            : data.has_more && data.cursor
              ? String(data.cursor)
              : null,
      };
    }),
  );
  return output;
}
const tiktokVideos = z.object({
  data: z.object({
    videos: z.array(
      z.object({
        id: identifier,
        title: z.string().optional(),
        video_description: z.string().optional(),
        create_time: z.number().optional().catch(undefined),
        share_url: z.string().nullish(),
        cover_image_url: photoField,
        view_count: count,
        comment_count: count,
        like_count: count,
        share_count: count,
      }),
    ),
    has_more: z.boolean().optional(),
    cursor: z.number().int().positive().optional().catch(undefined),
  }),
});
const cover = z.object({ url: photoField }).nullish();
async function youtubeStats(account: SyncAccount, token: string, posts: string[]) {
  const { options, add, optional, publish, listing, output } = collector(account, token);
  const profile = await request(
    z.object({
      items: z.array(
        z.object({
          id: identifier,
          snippet: channelSnippet,
          statistics: z.object({
            subscriberCount: count,
            viewCount: count,
            videoCount: count,
            hiddenSubscriberCount: z.boolean().optional(),
          }),
          contentDetails: z.object({ relatedPlaylists: z.object({ uploads: identifier }) }),
        }),
      ),
    }),
    query(youtube("channels"), { mine: "true", part: "snippet,statistics,contentDetails" }),
    options,
  );
  const channel = profile.items.find((item) => item.id === account.remoteId);
  if (!channel) throw new ProviderError("reconnect");
  output.profileName = channel.snippet.title;
  if (channel.snippet.customUrl?.startsWith("@"))
    output.profileHandle = profileHandle(channel.snippet.customUrl);
  output.profileImage = await thumbnail("youtube", channelPhoto(channel.snippet));
  add(
    {},
    {
      subscribers: channel.statistics.hiddenSubscriberCount
        ? undefined
        : channel.statistics.subscriberCount,
      views: channel.statistics.viewCount,
      videos: channel.statistics.videoCount,
    },
  );
  const ids = new Set(posts.filter((id) => identifier.safeParse(id).success));
  output.listedFrom = await optional(() =>
    listing(async (cursor) => {
      const videos = await request(
        z.object({
          items: z.array(
            z.object({ contentDetails: z.object({ videoId: identifier, videoPublishedAt: instant }) }),
          ),
          nextPageToken: z.string().min(1).max(2048).optional().catch(""),
        }),
        query(youtube("playlistItems"), {
          playlistId: channel.contentDetails.relatedPlaylists.uploads,
          part: "contentDetails",
          maxResults: "50",
          ...(cursor ? { pageToken: cursor } : {}),
        }),
        options,
      );
      for (const item of videos.items) ids.add(item.contentDetails.videoId);
      return {
        dates: videos.items.map(
          (item) => Date.parse(String(item.contentDetails.videoPublishedAt)) || undefined,
        ),
        next: videos.nextPageToken,
      };
    }),
  );
  const requested = [...ids];
  for (let offset = 0; offset < requested.length; offset += 50)
    await optional(async () => {
      const group = requested.slice(offset, offset + 50);
      const videos = await request(
        z.object({
          items: z.array(
            z.object({
              id: identifier,
              snippet: z.object({
                channelId: identifier,
                title: z.string(),
                publishedAt: instant,
                thumbnails: z.object({ medium: cover, maxres: cover }).nullish().catch(undefined),
              }),
              statistics: z.object({ viewCount: count, likeCount: count, commentCount: count }),
            }),
          ),
        }),
        query(youtube("videos"), {
          id: group.join(","),
          part: "snippet,statistics",
        }),
        options,
      );
      const checked = (output.checkedVideos ??= { available: [], missing: [] });
      const found = new Set<string>();
      for (const video of videos.items) {
        if (video.snippet.channelId !== channel.id || !group.includes(video.id)) continue;
        found.add(video.id);
        const entry = { id: video.id, title: video.snippet.title, format: "video" };
        add(entry, {
          views: video.statistics.viewCount,
          likes: video.statistics.likeCount,
          comments: video.statistics.commentCount,
        });
        const { publishedAt, thumbnails } = video.snippet;
        publish({
          ...entry,
          publishedAt,
          url: "https://www.youtube.com/watch?v=" + video.id,
          image: thumbnails?.maxres?.url || thumbnails?.medium?.url,
        });
      }
      checked.available.push(...found);
      checked.missing.push(...group.filter((id) => !found.has(id)));
    });
  await optional(async () => {
    const today = Temporal.Now.plainDateISO("America/Los_Angeles");
    const day = (back: number) => today.subtract({ days: back }).toString();
    const metrics = ["views", "engagedViews", "estimatedMinutesWatched", "averageViewDuration"];
    const result = await request(
      z.object({
        columnHeaders: z.array(z.object({ name: z.string() })),
        rows: z.array(z.array(z.union([z.string(), z.number()]))).optional(),
      }),
      query("https://youtubeanalytics.googleapis.com/v2/reports", {
        ids: "channel==" + channel.id,
        startDate: day(90),
        endDate: day(1),
        dimensions: "day",
        metrics: metrics.join(","),
      }),
      options,
    );
    for (const row of result.rows ?? []) {
      const item = Object.fromEntries(
        result.columnHeaders.map((header, index) => [header.name, row[index]]),
      );
      const period = z.iso.date().parse(item.day);
      const context = { period, timezone: "America/Los_Angeles" };
      add({}, { daily_views: item.views, engaged_views: item.engagedViews }, context);
      add({}, { watch_minutes: item.estimatedMinutesWatched }, { ...context, unit: "minutes" });
      add({}, { average_duration: item.averageViewDuration }, { ...context, unit: "seconds" });
    }
  });
  return output;
}
// LinkedIn only reports measurements for Pages the member administers.
async function linkedinStats(account: SyncAccount, token: string, posts: string[]) {
  const { add, optional, output } = collector(account, token);
  // There is no listing to read. The posts delivered from here are the whole inventory.
  output.listedFrom = beginning;
  const id = /^organization-(\d{1,20})$/.exec(account.remoteId)?.[1];
  if (!id) return output;
  const options = { headers: { ...bearer(token), ...linkedinHeaders() } };
  const urn = encodeURIComponent(linkedinOwner(account.remoteId));
  const page = await organization(id, token);
  output.profileName = page.name;
  output.profileHandle = page.handle;
  await optional(async () => {
    const size = await request(
      z.object({ firstDegreeSize: count }),
      linkedinUrl(`networkSizes/${urn}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`),
      options,
    );
    add({}, { followers: size.firstDegreeSize });
  });
  const statistics = z.object({
    elements: z.array(
      z.object({
        share: z.string().optional(),
        ugcPost: z.string().optional(),
        totalShareStatistics: z.object({
          impressionCount: count,
          likeCount: count,
          commentCount: count,
          shareCount: count,
          clickCount: count,
        }),
      }),
    ),
  });
  for (const [parameter, prefix] of [
    ["shares", "urn:li:share:"],
    ["ugcPosts", "urn:li:ugcPost:"],
  ]) {
    const group = posts.filter((post) => post.startsWith(prefix) && postUrn.safeParse(post).success);
    if (!group.length) continue;
    await optional(async () => {
      // Rest.li lists keep their parentheses and commas. Only the identifiers are encoded.
      const list = group.map(encodeURIComponent).join(",");
      const result = await request(
        statistics,
        linkedinUrl(
          `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${urn}&${parameter}=List(${list})`,
        ),
        options,
      );
      for (const row of result.elements) {
        const remoteId = row.share ?? row.ugcPost;
        if (!remoteId || !group.includes(remoteId)) continue;
        const values = row.totalShareStatistics;
        add(
          { id: remoteId },
          {
            impressions: values.impressionCount,
            likes: values.likeCount,
            comments: values.commentCount,
            shares: values.shareCount,
            clicks: values.clickCount,
          },
        );
      }
    });
  }
  return output;
}
export async function collectNetwork(
  account: SyncAccount,
  token: string,
  posts: string[],
): Promise<Collection> {
  switch (account.network) {
    case "instagram":
      return instagramStats(account, token);
    case "facebook":
      return facebookStats(account, token);
    case "youtube":
      return youtubeStats(account, token, posts);
    case "tiktok":
      return tiktokStats(account, token);
    case "linkedin":
      return linkedinStats(account, token, posts);
  }
}
// Pictures rarely change. Each pass fetches a limited number of missing ones, newest first.
async function attachCovers(account: SyncAccount, report: Collection) {
  const pictures = new Map((report.published ?? []).map((post) => [post.id, post]));
  const candidates = [...pictures.values()].filter((post) => post.image);
  if (!candidates.length) return report;
  const known = await pool().query<{ remote_id: string }>(
    "SELECT remote_id FROM remote_posts WHERE account_id=$1 AND remote_id=ANY($2) AND thumbnail_at>now()-interval '21 days'",
    [account.id, candidates.map((post) => post.id)],
  );
  const done = new Set(known.rows.map((row) => row.remote_id));
  const missing = candidates
    .filter((post) => !done.has(post.id))
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, 80);
  if (!missing.length) return report;
  const deadline = Date.now() + 90000;
  const fetchNext = async () => {
    for (let post; Date.now() < deadline && (post = missing.shift());)
      post.thumbnail = await postCover(account.network, post.image);
  };
  await Promise.all(Array.from({ length: Math.min(6, missing.length) }, fetchNext));
  return report;
}
export async function collect(account: SyncAccount, posts: string[]) {
  const who = { ...account, accountId: account.id };
  const token = await accessToken(who);
  const read = async () => {
    try {
      return await collectNetwork(account, token, posts);
    } catch (error) {
      if (
        error instanceof ProviderError &&
        error.kind === "reconnect" &&
        account.network !== "facebook"
      )
        return collectNetwork(account, await accessToken(who, token), posts);
      throw error;
    }
  };
  return attachCovers(account, await read());
}
