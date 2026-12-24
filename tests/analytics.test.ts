import assert from "node:assert/strict";
import { test } from "node:test";
import {
  audience,
  axis,
  buckets,
  change,
  csv,
  filterPosts,
  gainFacts,
  initialFilter,
  postFacts,
  postsCsv,
  publications,
  ranges,
  seriesFor,
  slots,
  summarise,
  type RemotePost,
  type Sample,
} from "../apps/web/ui/analytics-data";

const channels = [
  { id: "a", name: "=Example", network: "instagram", state: "active" },
  { id: "b", name: "Other", network: "facebook", state: "active" },
  { id: "c", name: "Tube", network: "youtube", state: "active" },
] as const;
const accounts = [...channels];
function sample(accountId: string, metric: string, value: number, extra: Partial<Sample> = {}): Sample {
  return {
    accountId,
    remoteId: "",
    remoteTitle: null,
    metric,
    value,
    source: "demo",
    timezone: "UTC",
    unit: "count",
    format: null,
    period: "2026-02-01",
    collectedAt: "2026-02-01T10:00:00Z",
    ...extra,
  };
}
function post(remoteId: string, metrics: Record<string, number>, extra: Partial<RemotePost> = {}) {
  return {
    accountId: "a",
    remoteId,
    title: '@Example, "title"',
    format: "video",
    url: null,
    publishedAt: "2026-02-01T10:00:00Z",
    thumbnail: null,
    mediaId: null,
    metrics,
    ...extra,
  };
}

test("totals add what each post reports and the rate only uses posts with views and interactions", () => {
  const rows = publications(
    accounts,
    [
      post("1", { likes: 2, comments: 1, shares: 1, views: 10 }),
      post("2", { reactions: 2, comments: 0, shares: 0, views: 90 }, { accountId: "b" }),
      post("3", { likes: 80, views: 0 }),
      post("4", { views: 100 }),
      post("5", { likes: 7 }),
    ],
    "UTC",
  );
  const total = summarise(postFacts(rows));
  assert.deepEqual(total.values, { views: 200, likes: 91, comments: 1, shares: 1 });
  assert.equal(total.interactions, 93);
  assert.equal(total.rate, 0.06);
  assert.equal(total.average, 50);
  assert.deepEqual(summarise([]), {
    values: {},
    interactions: undefined,
    rate: undefined,
    average: undefined,
  });
});

test("publication days follow the time zone of the brand", () => {
  const instant = { publishedAt: "2026-02-01T23:30:00Z" };
  assert.equal(publications(accounts, [post("1", {}, instant)], "Europe/Madrid")[0].date, "2026-02-02");
  assert.equal(
    publications(accounts, [post("1", {}, instant)], "America/New_York")[0].date,
    "2026-02-01",
  );
  assert.equal(publications([channels[1]], [post("1", {})], "UTC").length, 0);
});

test("gained figures prefer the official daily report of YouTube over the snapshot estimate", () => {
  const gains = [
    { accountId: "a", metric: "impressions", period: "2026-02-01", value: 5 },
    { accountId: "a", metric: "reactions", period: "2026-02-01", value: 2 },
    { accountId: "c", metric: "views", period: "2026-02-01", value: 900 },
    { accountId: "c", metric: "likes", period: "2026-02-01", value: 3 },
  ];
  const facts = gainFacts(accounts, gains, [sample("c", "daily_views", 40)]);
  assert.deepEqual(
    facts.map((f) => [f.account.id, f.values]),
    [
      ["a", { views: 5, likes: 2 }],
      ["c", { likes: 3, views: 40 }],
    ],
  );
});

test("periods, weeks and axis steps are exact", () => {
  assert.deepEqual(ranges("2026-03-02", 7), {
    current: { start: "2026-02-24", end: "2026-03-02" },
    previous: { start: "2026-02-17", end: "2026-02-23" },
  });
  // 1 February 2026 is a Sunday.
  assert.deepEqual(buckets({ start: "2026-01-30", end: "2026-02-10" }, true), [
    { start: "2026-01-30", end: "2026-02-01" },
    { start: "2026-02-02", end: "2026-02-08" },
    { start: "2026-02-09", end: "2026-02-10" },
  ]);
  assert.equal(buckets({ start: "2026-01-30", end: "2026-02-10" }, false).length, 12);
  for (const max of [0, 1, 3, 9, 57, 100, 12345, 642594]) {
    const { step, ticks } = axis(max);
    assert(Number.isInteger(step) && step * ticks >= max && ticks <= 4 && ticks >= 1, String(max));
  }
  assert.equal(change(5, 4), 0.25);
  assert.equal(change(5, 0), undefined);
  assert.equal(change(undefined, 4), undefined);
});

test("audience growth uses the last value before the period", () => {
  const items = [
    sample("a", "followers", 90, { previous: true, period: "2026-01-31" }),
    sample("a", "followers", 95),
    sample("a", "followers", 100, { period: "2026-02-02" }),
    sample("b", "followers", 7),
  ];
  assert.equal(audience(channels[0], items)?.gain, 10);
  assert.equal(audience(channels[1], items)?.gain, undefined);
  assert.equal(audience(channels[2], items), undefined);
});

test("publishing hours compare medians and leave out posts that are still growing", () => {
  const now = Date.parse("2026-02-10T00:00:00Z");
  const at = (id: string, publishedAt: string, views: number) => post(id, { views }, { publishedAt });
  const rows = publications(
    accounts,
    [
      at("1", "2026-02-01T07:10:00Z", 10),
      at("2", "2026-02-02T07:10:00Z", 20),
      at("3", "2026-02-03T07:10:00Z", 9000),
      at("4", "2026-02-09T07:10:00Z", 50000),
    ],
    "Europe/Madrid",
  );
  const morning = slots(rows, "Europe/Madrid", now)[2];
  assert.deepEqual(morning, { from: 6, posts: 3, median: 20 });
});

test("channel identity, absent measures and CSV fields survive filtering", () => {
  const rows = publications(
    accounts,
    [
      post("1", { likes: 1, views: 0 }),
      post("1", { likes: 9 }, { accountId: "b", title: null }),
      post("2", { likes: 3, views: 2 }),
    ],
    "UTC",
  );
  assert.equal(rows.length, 3);
  assert.deepEqual(
    filterPosts(rows, { ...initialFilter, ascending: true }).map((p) => p.metrics.views),
    [0, 2, undefined],
  );
  assert.equal(
    filterPosts(rows, { ...initialFilter, search: "OTHER", format: "video" })[0].account.id,
    "b",
  );
  assert.equal(filterPosts(rows, { ...initialFilter, format: "text" }).length, 0);
  const file = postsCsv(rows);
  assert.equal(file.split("\r\n").length, 4);
  assert(file.includes('"\'=Example"'));
  assert(file.includes('"\'@Example, ""title"""'));
  const items = [
    sample("a", "followers", 0),
    sample("a", "likes", 5, { previous: true, remoteTitle: "=1+1" }),
  ];
  assert(csv(items, accounts).includes('"\'=1+1"'));
  const report = seriesFor(accounts, items, "likes", false);
  assert.equal(report.active, "followers");
  assert.equal(report.cards[0].points[0].value, 0);
  assert.equal(report.cards[1].points.length, 0);
  assert.equal(report.lines.length, 1);
});
