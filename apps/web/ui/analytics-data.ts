import type { Account } from "@loro/contracts/index";

export type Sample = {
  accountId: string;
  metric: string;
  period: string;
  value: number;
  unit: string;
  source: string;
  remoteId: string;
  remoteTitle: string | null;
  format: string | null;
  timezone: string;
  collectedAt: string;
  previous?: boolean;
};
export type Dashboard = {
  end: string;
  pacificEnd: string;
  items: Sample[];
  posts: Sample[];
  truncated: string[];
};
export type Publication = {
  account: Account;
  remoteId: string;
  title: string;
  format: string | null;
  period: string;
  metrics: Map<string, Sample>;
};
export type Series = {
  label: string;
  color: string;
  points: Sample[];
  previous: Sample[];
  account: Account;
  metric: string;
};
export type Period = { days: number; offsetDays: number; through?: string };
export const day = 86400000;
export function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * day).toISOString().slice(0, 10);
}
export const palette = [
  "var(--ins-jade)",
  "var(--ins-blue)",
  "var(--ins-purple)",
  "var(--ins-pink)",
  "var(--ins-gold)",
  "var(--ins-cyan)",
];
export const colorAt = (index: number) => palette[index] ?? `hsl(${(index * 137.5) % 360} 65% 54%)`;
export const postMetrics = ["views", "likes", "comments", "shares", "saves", "reach", "reactions"];
const profileMetrics = [
  "followers",
  "subscribers",
  "daily_views",
  "views",
  "reach",
  "likes",
  "posts",
  "videos",
  "engaged_views",
  "watch_minutes",
  "average_duration",
];
export function metricsFor(items: Sample[], order = profileMetrics) {
  const keys = new Set(items.filter((p) => !p.previous).map((p) => p.metric));
  return [...new Set([...order, ...keys])].filter((key) => keys.has(key));
}
export function seriesFor(accounts: Account[], items: Sample[], metric: string, detail: boolean) {
  const multi = accounts.length > 1;
  const keys = metricsFor(items, detail ? postMetrics : profileMetrics);
  // A new filter can remove the selected metric. Pick only from present measurements.
  const active = keys.includes(metric)
    ? metric
    : keys.includes("daily_views") && !multi && !detail
      ? "daily_views"
      : keys[0];
  const cards: Series[] = (multi ? accounts : keys).map((entry, i) => {
    const account = typeof entry === "string" ? accounts[0] : entry;
    const key = typeof entry === "string" ? entry : active;
    const values = items.filter((p) => p.accountId === account.id && p.metric === key);
    return {
      account,
      metric: key,
      label: multi ? account.name : key,
      color: colorAt(i),
      points: values.filter((p) => !p.previous),
      previous: values.filter((p) => p.previous),
    };
  });
  return { keys, active, cards, lines: cards.filter((c) => c.metric === active && c.points.length) };
}
export function publications(accounts: Account[], observations: Sample[]) {
  const channels = new Map(accounts.map((a) => [a.id, a]));
  const posts = new Map<string, Publication>();
  for (const point of observations) {
    const account = channels.get(point.accountId);
    if (!account) continue;
    const key = point.accountId + "/" + point.remoteId;
    let post = posts.get(key);
    if (!post) {
      post = {
        account,
        remoteId: point.remoteId,
        title: "",
        format: null,
        period: point.period,
        metrics: new Map(),
      };
      posts.set(key, post);
    }
    if (point.period >= post.period) {
      post.period = point.period;
      post.title = point.remoteTitle || post.title;
      post.format = point.format || post.format;
    }
    post.metrics.set(point.metric, point);
  }
  return [...posts.values()];
}
export type PostFilter = { format: string; search: string; sort: string; ascending: boolean };
export const initialFilter: PostFilter = { format: "", search: "", sort: "views", ascending: false };
export function filterPosts(posts: Publication[], filter: PostFilter) {
  const search = filter.search.trim().toLocaleLowerCase();
  const matches = posts.filter(
    (p) =>
      (!filter.format || p.format === filter.format) &&
      (!search ||
        [p.title, p.remoteId, p.account.name, p.account.handle].some((v) =>
          v?.toLocaleLowerCase().includes(search),
        )),
  );
  const get = (post: Publication) =>
    filter.sort === "period" ? Date.parse(post.period) : post.metrics.get(filter.sort)?.value;
  return matches.sort((a, b) => {
    const left = get(a),
      right = get(b);
    if (left === undefined || right === undefined)
      return Number(left === undefined) - Number(right === undefined);
    return (filter.ascending ? 1 : -1) * (left - right) || b.period.localeCompare(a.period);
  });
}
export function totalFor(posts: Publication[], metric: string) {
  const values = posts.flatMap((p) => (p.metrics.has(metric) ? [p.metrics.get(metric)!.value] : []));
  return { value: values.reduce((sum, n) => sum + n, 0), count: values.length };
}
// Compare only complete sets of counters observed on the same reporting day.
// The caller passes a single channel, never a cross-platform pool.
export function engagement(posts: Publication[]) {
  let views = 0,
    interactions = 0,
    count = 0;
  for (const { metrics } of posts) {
    const plays = metrics.get("views");
    const likes = metrics.get("likes") ?? metrics.get("reactions");
    const comments = metrics.get("comments");
    const shares = metrics.get("shares");
    if (
      !plays ||
      plays.value <= 0 ||
      !likes ||
      !comments ||
      !shares ||
      [likes, comments, shares].some((p) => p.period !== plays.period)
    )
      continue;
    views += plays.value;
    interactions += likes.value + comments.value + shares.value;
    count++;
  }
  return views ? { rate: interactions / views, count } : undefined;
}
export function compact(n: number, language: string) {
  return n.toLocaleString(language, {
    notation: Math.abs(n) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  });
}
export function csv(samples: Sample[], accounts: Account[]) {
  const names = new Map(accounts.map((a) => [a.id, a]));
  const fields = [
    "period",
    "timezone",
    "source",
    "remoteId",
    "metric",
    "value",
    "unit",
    "collectedAt",
    "accountId",
  ] as const;
  const cell = (value: string) =>
    '"' + (/^[\s=+@-]/.test(value) ? "'" : "") + value.replaceAll('"', '""') + '"';
  return [
    [...fields, "network", "channel", "format", "title"].join(","),
    ...samples.map((p) => {
      const account = names.get(p.accountId)!;
      return [
        ...fields.map((k) => String(p[k])),
        account.network,
        account.name,
        p.format ?? "",
        p.remoteTitle ?? "",
      ]
        .map(cell)
        .join(",");
    }),
  ].join("\r\n");
}
