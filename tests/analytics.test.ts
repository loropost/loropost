import assert from "node:assert/strict";
import { test } from "node:test";
import {
  csv,
  engagement,
  filterPosts,
  initialFilter,
  publications,
  seriesFor,
  totalFor,
  type Sample,
} from "../apps/web/ui/analytics-data";

const channels = [
  { id: "a", name: "=Example", network: "instagram", state: "active" },
  { id: "b", name: "Other", network: "instagram", state: "active" },
] as const;
function post(id: string, values: Record<string, number>, accountId = "a"): Sample[] {
  return Object.entries(values).map(([metric, value]) => ({
    accountId,
    remoteId: id,
    remoteTitle: '@Example, "title"',
    metric,
    value,
    source: "demo",
    timezone: "UTC",
    unit: "count",
    format: "video",
    period: "2026-02-01",
    collectedAt: "2026-02-01T10:00:00Z",
  }));
}

test("channel-level engagement uses only complete observations, without averaging post rates", () => {
  const items = [
    ...post("1", { likes: 2, comments: 1, shares: 1, views: 10 }),
    ...post("2", { reactions: 2, comments: 0, shares: 0, views: 90 }),
    ...post("3", { likes: 80, views: 0, shares: 1, comments: 1 }),
    ...post("4", { likes: 3, views: 100, comments: 0 }),
    ...post("5", { likes: 1, shares: 0, views: 100 }),
    { ...post("5", { comments: 1 })[0], period: "2026-01-30" },
  ];
  const rows = publications([channels[0]], items);
  assert.deepEqual(engagement(rows), { rate: 0.06, count: 2 });
  assert.equal(engagement(rows.slice(2)), undefined);
  assert.deepEqual(totalFor(rows, "views"), { value: 300, count: 5 });
});
test("channel identity, absent measures and CSV fields survive filtering", () => {
  const items = [
    ...post("1", { likes: 1, views: 0 }),
    ...post("1", { likes: 9 }, "b"),
    ...post("2", { likes: 3, views: 2 }),
  ];
  const rows = publications([...channels], items);
  assert.equal(rows.length, 3);
  assert.deepEqual(
    filterPosts(rows, { ...initialFilter, ascending: true }).map((p) => p.metrics.get("views")?.value),
    [0, 2, undefined],
  );
  assert.equal(
    filterPosts(rows, { ...initialFilter, search: "OTHER", format: "video" })[0].account.id,
    "b",
  );
  assert.equal(filterPosts(rows, { ...initialFilter, format: "text" }).length, 0);
  const file = csv(items, [...channels]);
  assert(file.includes('"\'=Example"'));
  assert(file.includes('"\'@Example, ""title"""'));
  const report = seriesFor(
    [...channels],
    [...post("", { followers: 0 }), { ...post("", { likes: 5 })[0], previous: true }],
    "likes",
    false,
  );
  assert.equal(report.active, "followers");
  assert.equal(report.cards[0].points[0].value, 0);
  assert.equal(report.cards[1].points.length, 0);
  assert.equal(report.lines.length, 1);
});
