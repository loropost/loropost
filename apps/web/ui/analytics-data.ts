import type { Account, Network } from "@loro/contracts/index";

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
export type RemotePost = {
  accountId: string;
  remoteId: string;
  title: string | null;
  format: string | null;
  url: string | null;
  publishedAt: string;
  thumbnail: number | null;
  mediaId: string | null;
  metrics: Record<string, number>;
};
export type Gain = { accountId: string; metric: string; period: string; value: number };
export type Coverage = { accountId: string; listedFrom: string | null; measuredFrom: string | null };
export type Dashboard = {
  end: string;
  pacificEnd: string;
  items: Sample[];
  published: RemotePost[];
  gains: Gain[];
  coverage: Coverage[];
};
export type Publication = Omit<RemotePost, "accountId" | "metrics" | "title"> & {
  account: Account;
  title: string;
  // Local publication day in the time zone of the brand.
  date: string;
  metrics: Partial<Record<string, number>>;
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
export type Mode = "published" | "gained";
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
// A color belongs to its network everywhere, whatever else is on screen.
export const networkColor = (network: Network) => `var(--ins-${network})`;
export const postMetrics = ["views", "likes", "comments", "shares", "saves", "reach"];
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
  const keys = metricsFor(items, detail ? [...postMetrics, "reactions"] : profileMetrics);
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

// Networks name the same action differently. Facebook reports reactions and LinkedIn impressions.
const names: Record<string, string> = { reactions: "likes", impressions: "views" };
export function localDay(instant: string, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(instant));
}
export function localHour(instant: string, timezone: string) {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(
      new Date(instant),
    ),
  );
}
export function publications(accounts: Account[], posts: RemotePost[], timezone: string) {
  const channels = new Map(accounts.map((a) => [a.id, a]));
  return posts.flatMap(({ accountId, metrics, ...post }): Publication[] => {
    const account = channels.get(accountId);
    if (!account) return [];
    const values: Partial<Record<string, number>> = {};
    for (const [key, value] of Object.entries(metrics)) values[names[key] ?? key] ??= value;
    if (metrics.likes !== undefined) values.likes = metrics.likes;
    return [
      {
        ...post,
        account,
        title: post.title ?? "",
        date: localDay(post.publishedAt, timezone),
        metrics: values,
      },
    ];
  });
}

export const counters = ["views", "likes", "comments", "shares", "saves"] as const;
export type Counter = (typeof counters)[number];
export type Values = Partial<Record<Counter, number>>;
// One post on its publication day, or everything one channel gained on a day.
export type Fact = { account: Account; date: string; values: Values };
const actions = ["likes", "comments", "shares", "saves"] as const;
export function interactionsOf(values: Values) {
  const present = actions.flatMap((key) => (values[key] === undefined ? [] : [values[key]]));
  return present.length ? present.reduce((sum, n) => sum + n, 0) : undefined;
}
export type Range = { start: string; end: string };
export function ranges(end: string, days: number): { current: Range; previous: Range } {
  const start = shift(end, 1 - days);
  return { current: { start, end }, previous: { start: shift(start, -days), end: shift(start, -1) } };
}
export const within = (date: string, range: Range) => date >= range.start && date <= range.end;
export function postFacts(posts: Publication[]): Fact[] {
  return posts.map((post) => ({
    account: post.account,
    date: post.date,
    values: Object.fromEntries(
      counters.flatMap((key) => (post.metrics[key] === undefined ? [] : [[key, post.metrics[key]]])),
    ),
  }));
}
export function gainFacts(accounts: Account[], gains: Gain[], items: Sample[]): Fact[] {
  const facts = new Map<string, Fact>();
  const add = (account: Account, date: string, key: Counter, value: number) => {
    const id = account.id + date;
    if (!facts.has(id)) facts.set(id, { account, date, values: {} });
    facts.get(id)!.values[key] = value;
  };
  for (const account of accounts) {
    // YouTube publishes its own daily report. It replaces the estimate made from snapshots.
    const daily = items.filter((p) => p.accountId === account.id && p.metric === "daily_views");
    for (const gain of gains) {
      const key = (names[gain.metric] ?? gain.metric) as Counter;
      if (gain.accountId === account.id && !(key === "views" && daily.length))
        add(account, gain.period, key, gain.value);
    }
    for (const point of daily) add(account, point.period, "views", point.value);
  }
  return [...facts.values()];
}
export type Summary = {
  values: Values;
  interactions?: number;
  // Interactions per view, only where both are known.
  rate?: number;
  // Average views of the entries that report views.
  average?: number;
};
export function summarise(facts: Fact[]): Summary {
  const values: Values = {};
  let viewed = 0,
    counted = 0,
    actionsSeen = 0,
    ratioViews = 0;
  for (const fact of facts) {
    for (const key of counters)
      if (fact.values[key] !== undefined) values[key] = (values[key] ?? 0) + fact.values[key];
    if (fact.values.views === undefined) continue;
    viewed += fact.values.views;
    counted++;
    const total = interactionsOf(fact.values);
    if (total === undefined || fact.values.views <= 0) continue;
    actionsSeen += total;
    ratioViews += fact.values.views;
  }
  return {
    values,
    interactions: interactionsOf(values),
    rate: ratioViews ? actionsSeen / ratioViews : undefined,
    average: counted ? viewed / counted : undefined,
  };
}
export function change(now?: number, before?: number) {
  return now === undefined || !before || before < 0 ? undefined : (now - before) / before;
}
export type Bucket = Range;
// Weeks start on Monday. The first and the last one can be shorter.
export function buckets({ start, end }: Range, weekly: boolean): Bucket[] {
  const list: Bucket[] = [];
  for (let date = start; date <= end;) {
    const left = weekly ? (7 - new Date(date).getUTCDay()) % 7 : 0;
    const last = shift(date, left);
    list.push({ start: date, end: last < end ? last : end });
    date = shift(last, 1);
  }
  return list;
}
// Round axis with at most four steps that always starts at zero.
export function axis(max: number) {
  const rough = Math.max(max, 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].find((n) => n * power >= rough)! * power);
  const whole = Number.isInteger(step) ? step : Math.ceil(step);
  return { step: whole, ticks: Math.max(1, Math.ceil(max / whole)) };
}
export function audience(account: Account, items: Sample[]) {
  const points = items.filter(
    (p) => p.accountId === account.id && (p.metric === "followers" || p.metric === "subscribers"),
  );
  const current = points.filter((p) => !p.previous);
  const last = current.at(-1);
  if (!last) return;
  const base = points.filter((p) => p.previous).at(-1) ?? current[0];
  return {
    value: last.value,
    gain: base === last ? undefined : last.value - base.value,
    points: current,
  };
}
export type Slot = { from: number; posts: number; median: number };
// Compare typical results per time of day. Posts younger than two days are still growing.
export function slots(posts: Publication[], timezone: string, now = Date.now()): Slot[] {
  const groups = new Map<number, number[]>();
  for (const post of posts) {
    if (post.metrics.views === undefined || now - Date.parse(post.publishedAt) < 2 * day) continue;
    const from = Math.floor(localHour(post.publishedAt, timezone) / 3) * 3;
    groups.set(from, [...(groups.get(from) ?? []), post.metrics.views]);
  }
  return Array.from({ length: 8 }, (_, i) => {
    const views = (groups.get(i * 3) ?? []).sort((a, b) => a - b);
    const middle = Math.floor(views.length / 2);
    return {
      from: i * 3,
      posts: views.length,
      median: !views.length
        ? 0
        : views.length % 2
          ? views[middle]
          : (views[middle - 1] + views[middle]) / 2,
    };
  });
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
    filter.sort === "date" ? Date.parse(post.publishedAt) : post.metrics[filter.sort];
  return matches.sort((a, b) => {
    const left = get(a),
      right = get(b);
    if (left === undefined || right === undefined)
      return Number(left === undefined) - Number(right === undefined);
    return (filter.ascending ? 1 : -1) * (left - right) || b.publishedAt.localeCompare(a.publishedAt);
  });
}
export function compact(n: number, language: string) {
  return n.toLocaleString(language, {
    notation: Math.abs(n) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: Math.abs(n) >= 10000 || !Number.isInteger(n) ? 1 : 0,
  });
}
const cell = (value: string) =>
  '"' + (/^[\s=+@-]/.test(value) ? "'" : "") + value.replaceAll('"', '""') + '"';
export function csv(samples: Sample[], accounts: Account[]) {
  const channels = new Map(accounts.map((a) => [a.id, a]));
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
  return [
    [...fields, "network", "channel", "format", "title"].join(","),
    ...samples.map((p) => {
      const account = channels.get(p.accountId)!;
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
// One row per post, ready for a spreadsheet.
export function postsCsv(posts: Publication[]) {
  return [
    ["publishedAt", "network", "channel", "format", "title", "url", "remoteId", ...postMetrics].join(
      ",",
    ),
    ...posts.map((post) =>
      [
        post.publishedAt,
        post.account.network,
        post.account.name,
        post.format ?? "",
        post.title,
        post.url ?? "",
        post.remoteId,
        ...postMetrics.map((key) => String(post.metrics[key] ?? "")),
      ]
        .map(cell)
        .join(","),
    ),
  ].join("\r\n");
}
