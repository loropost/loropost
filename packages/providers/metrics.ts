import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import type { Collection, Observation, SyncAccount } from "../core/analytics";
import { linkedinHeaders, linkedinOwner, linkedinUrl, postUrn } from "./linkedin";
import { organization } from "./linkedin-login";
import { accessToken } from "./tokens";
import {
  channelPhoto,
  channelSnippet,
  pagePicture,
  photoField,
  profileHandle,
  thumbnail,
} from "./profile";
import { bearer, request, query, graph, tiktok, youtube, identifier, ProviderError } from "./http";
type Results = Collection;
type Entry = { id?: string; title?: string; format?: string };
function collector(token: string) {
  const output: Results = { samples: [] };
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
          remoteTitle: entry.title?.slice(0, 200),
          format: entry.format,
          ...attributes,
        });
    }
  }
  async function optional(work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      if (error instanceof ProviderError && ["reconnect", "rate_limited"].includes(error.kind))
        throw error;
      output.warning =
        error instanceof ProviderError && error.kind === "permission_denied"
          ? "permission_denied"
          : "partial_metrics";
    }
  }
  return { add, optional, output, options };
}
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
  const { options, add, optional, output } = collector(token);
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
  const media = await request(
    z.object({
      data: z.array(
        z.object({
          id: identifier,
          caption: z.string().optional(),
          media_type: z.string(),
          like_count: count,
          comments_count: count,
        }),
      ),
    }),
    query(path + "/media", { fields: "id,caption,media_type,like_count,comments_count", limit: "25" }),
    options,
  );
  for (const [index, item] of media.data.entries()) {
    const entry = {
      id: item.id,
      title: item.caption,
      format: item.media_type === "VIDEO" ? "video" : "image",
    };
    add(entry, { likes: item.like_count, comments: item.comments_count });
    if (index < 10)
      await optional(async () => {
        const result = await request(
          insights,
          query(graph("instagram", item.id + "/insights"), { metric: "views,reach,saved,shares" }),
          options,
        );
        for (const stat of result.data) {
          if (!["views", "reach", "saved", "shares"].includes(stat.name)) continue;
          add(entry, {
            [stat.name === "saved" ? "saves" : stat.name]:
              stat.total_value?.value ?? stat.values?.[0]?.value,
          });
        }
      });
  }
  return output;
}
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
      full_picture: z.string().optional(),
      insights: facebookInsights.nullish(),
    }),
  ),
});
const pagePostFields = "id,message,shares,full_picture";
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
    reactions,
    comments: totals?.comment,
    shares: item.shares?.count ?? totals?.share,
  };
}

async function facebookStats(account: SyncAccount, token: string) {
  const { options, add, optional, output } = collector(token);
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
  const posts = (fields: string) =>
    request(pagePosts, query(path + "/published_posts", { fields, limit: "25" }), options);
  await optional(async () => {
    const feed = await posts(pagePostFields + "," + pagePostInsights).catch((error) => {
      if (
        !(error instanceof ProviderError) ||
        !["permission_denied", "provider_rejected", "invalid_response"].includes(error.kind)
      )
        throw error;
      output.warning = "partial_metrics";
      return posts(pagePostFields);
    });
    for (const item of feed.data) {
      if (!item.insights?.data.length) output.warning = "partial_metrics";
      add(
        { id: item.id, title: item.message, format: item.full_picture ? "image" : "text" },
        facebookPostCounts(item),
      );
    }
  });
  await optional(async () => {
    const reels = await request(
      z.object({
        data: z.array(z.object({ id: identifier, description: z.string().optional(), views: count })),
      }),
      query(path + "/video_reels", { fields: "id,description,views", limit: "25" }),
      options,
    );
    for (const reel of reels.data)
      add({ id: reel.id, title: reel.description, format: "video" }, { views: reel.views });
  });
  return output;
}
async function tiktokStats(account: SyncAccount, token: string) {
  const { options, add, optional, output } = collector(token);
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
  await optional(async () => {
    const result = await request(
      z.object({
        data: z.object({
          videos: z.array(
            z.object({
              id: identifier,
              title: z.string().optional(),
              view_count: count,
              comment_count: count,
              like_count: count,
              share_count: count,
            }),
          ),
        }),
      }),
      query(tiktok("video/list"), {
        fields: "id,title,view_count,comment_count,like_count,share_count",
      }),
      {
        method: "POST",
        headers: { ...options.headers, "Content-Type": "application/json" },
        body: JSON.stringify({ max_count: 20 }),
      },
    );
    for (const item of result.data.videos)
      add(
        { id: item.id, title: item.title, format: "video" },
        {
          views: item.view_count,
          likes: item.like_count,
          comments: item.comment_count,
          shares: item.share_count,
        },
      );
  });
  return output;
}
async function youtubeStats(account: SyncAccount, token: string, posts: string[]) {
  const { options, add, optional, output } = collector(token);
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
  await optional(async () => {
    const videos = await request(
      z.object({ items: z.array(z.object({ contentDetails: z.object({ videoId: identifier }) })) }),
      query(youtube("playlistItems"), {
        playlistId: channel.contentDetails.relatedPlaylists.uploads,
        part: "contentDetails",
        maxResults: "25",
      }),
      options,
    );
    for (const item of videos.items) ids.add(item.contentDetails.videoId);
  });
  const requested = [...ids];
  for (let offset = 0; offset < requested.length; offset += 50)
    await optional(async () => {
      const group = requested.slice(offset, offset + 50);
      const videos = await request(
        z.object({
          items: z.array(
            z.object({
              id: identifier,
              snippet: z.object({ channelId: identifier, title: z.string() }),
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
        add(
          { id: video.id, title: video.snippet.title, format: "video" },
          {
            views: video.statistics.viewCount,
            likes: video.statistics.likeCount,
            comments: video.statistics.commentCount,
          },
        );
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
  const { add, optional, output } = collector(token);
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
export async function collect(account: SyncAccount, posts: string[]) {
  const who = { ...account, accountId: account.id };
  const token = await accessToken(who);
  try {
    return await collectNetwork(account, token, posts);
  } catch (error) {
    if (error instanceof ProviderError && error.kind === "reconnect" && account.network !== "facebook")
      return collectNetwork(account, await accessToken(who, token), posts);
    throw error;
  }
}
