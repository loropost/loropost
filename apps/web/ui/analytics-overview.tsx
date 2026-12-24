"use client";
import { useState, type ReactNode } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Eye,
  Info,
  Layers3,
  Minus,
  MousePointerClick,
  Percent,
  UsersRound,
} from "lucide-react";
import type { Account, Network } from "@loro/contracts/index";
import { dateLabel, Empty, NetworkIcon, networkLabels, networks, Spinner, useStudio } from "./common";
import {
  audience,
  axis,
  buckets,
  change,
  colorAt,
  compact,
  counters,
  filterPosts,
  gainFacts,
  initialFilter,
  interactionsOf,
  networkColor,
  postFacts,
  publications,
  ranges,
  slots,
  summarise,
  within,
  type Bucket,
  type Counter,
  type Dashboard,
  type Fact,
  type Mode,
  type Publication,
  type Summary,
} from "./analytics-data";
import { MetricIcon } from "./analytics-charts";
import { PostCover } from "./analytics-posts";

type Measure = Counter | "interactions" | "posts";
type Figure = { value?: number; change?: number };

function Change({ value }: { value?: number }) {
  const { language, t } = useStudio();
  if (value === undefined) return null;
  const rounded = Math.round(value * 1000) / 10;
  const Direction = rounded === 0 ? Minus : rounded > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={"ins-delta " + (rounded === 0 ? "even" : rounded > 0 ? "gain" : "loss")}
      title={t("comparePrevious")}
    >
      <Direction size={13} aria-hidden="true" />
      {rounded > 0 ? "+" : ""}
      {rounded.toLocaleString(language, { maximumFractionDigits: Math.abs(rounded) < 100 ? 1 : 0 })}%
    </span>
  );
}

function Spark({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(...values, 1);
  if (values.length < 2 || !values.some(Boolean)) return null;
  const line = values
    .map((n, i) => `${i ? "L" : "M"}${(100 * i) / (values.length - 1)} ${96 - (90 * n) / max}`)
    .join(" ");
  return (
    <svg className="ins-spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={line + " V100 H0 Z"} fill={color} opacity="0.1" />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

function Tile({
  label,
  icon,
  figure,
  from = [],
  tube,
  show,
  children,
  active,
  choose,
}: {
  label: string;
  icon: ReactNode;
  figure: Figure;
  // Networks counted in the main figure, named when YouTube is shown apart.
  from?: Network[];
  // YouTube figures stay next to the others and are never added to them.
  tube?: Figure;
  show?: (value: number) => string;
  children?: ReactNode;
  active?: boolean;
  choose?: () => void;
}) {
  const { language } = useStudio();
  const print = show ?? ((value: number) => compact(value, language));
  const exact = (value?: number) =>
    value === undefined || show ? undefined : value.toLocaleString(language);
  const body = (
    <>
      <span className="ins-stat-title">
        <span className="ins-glyph">{icon}</span>
        <span className="truncate">{label}</span>
        {active && <Check size={16} />}
      </span>
      <span className="ins-stat-number">
        <b title={exact(figure.value)}>{figure.value === undefined ? "—" : print(figure.value)}</b>
        <Change value={figure.change} />
      </span>
      {from.length > 0 && (
        <span className="ins-from">
          {new Intl.ListFormat(language).format(from.map((n) => networkLabels[n]))}
        </span>
      )}
      {tube && (
        <span className="ins-tube">
          <NetworkIcon network="youtube" size={16} />
          <span>YouTube</span>
          <b title={exact(tube.value)}>{tube.value === undefined ? "—" : print(tube.value)}</b>
          <Change value={tube.change} />
        </span>
      )}
      {children}
    </>
  );
  return choose ? (
    <button className="ins-stat" aria-pressed={active} onClick={choose}>
      {body}
    </button>
  ) : (
    <div className="ins-stat is-static">{body}</div>
  );
}

type Column = { key: string; label: string; color: string; values: number[]; apart: boolean };
function Columns({
  columns,
  slots: periods,
  posts,
  label,
  showPosts,
}: {
  columns: Column[];
  slots: Bucket[];
  posts: number[];
  label: string;
  showPosts: boolean;
}) {
  const { language, t } = useStudio();
  const [pointer, setPointer] = useState<number>();
  const joined = columns.filter((c) => !c.apart);
  const apart = columns.filter((c) => c.apart);
  const sum = (list: Column[], i: number) =>
    list.reduce((total, c) => total + Math.max(0, c.values[i]), 0);
  const { step, ticks } = axis(
    Math.max(...periods.map((_, i) => Math.max(sum(joined, i), sum(apart, i)))),
  );
  const top = step * ticks;
  const index = pointer === undefined ? undefined : Math.min(pointer, periods.length - 1);
  const date = (value: string) => dateLabel(value, language, "UTC", { day: "numeric", month: "short" });
  const name = ({ start, end }: Bucket) =>
    start === end ? date(start) : date(start) + " – " + date(end);
  const every = Math.ceil(periods.length / 7);
  const last = periods.length - 1;
  return (
    <>
      {columns.length > 1 && (
        <div className="ins-key">
          {columns.map((c) => (
            <small key={c.key}>
              <i style={{ background: c.color }} />
              <span dir="auto">{c.label}</span>
            </small>
          ))}
        </div>
      )}
      <div
        className="ins-plot ins-columns"
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index ?? last}
        aria-valuetext={
          name(periods[index ?? last]) +
          ". " +
          columns
            .map((c) => c.label + " " + c.values[index ?? last].toLocaleString(language))
            .join(", ")
        }
        tabIndex={0}
        onFocus={() => setPointer((value) => value ?? last)}
        onBlur={() => setPointer(undefined)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return setPointer(undefined);
          const now = index ?? last;
          const next = { ArrowLeft: now - 1, ArrowRight: now + 1, Home: 0, End: last }[e.key];
          if (next === undefined) return;
          e.preventDefault();
          setPointer(Math.max(0, Math.min(last, next)));
        }}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const at = Math.floor(((e.clientX - box.left) / box.width) * periods.length);
          setPointer(Math.max(0, Math.min(last, at)));
        }}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setPointer(undefined);
        }}
      >
        {Array.from({ length: ticks + 1 }, (_, i) => (
          <div key={i} className="ins-gridline" style={{ bottom: (100 * i) / ticks + "%" }}>
            <span>{compact(i * step, language)}</span>
          </div>
        ))}
        <div className="ins-bands">
          {periods.map((period, i) => (
            <div key={period.start} className={"ins-band" + (index === i ? " current" : "")}>
              {[joined, apart].map(
                (list, n) =>
                  list.length > 0 && (
                    <span
                      className="ins-stack"
                      key={n}
                      style={{ height: (100 * sum(list, i)) / top + "%" }}
                    >
                      {list.map(
                        (c) =>
                          c.values[i] > 0 && (
                            <i key={c.key} style={{ flexGrow: c.values[i], background: c.color }} />
                          ),
                      )}
                    </span>
                  ),
              )}
              {(last - i) % every === 0 && <small>{date(period.start)}</small>}
            </div>
          ))}
        </div>
        {index !== undefined && (
          <div
            className="ins-tooltip"
            style={
              index >= periods.length / 2
                ? { right: 100 - (100 * index) / periods.length + 1 + "%" }
                : { left: (100 * (index + 1)) / periods.length + 1 + "%" }
            }
          >
            <strong>{name(periods[index])}</strong>
            {columns.map((c) => (
              <div key={c.key}>
                <i style={{ background: c.color }} />
                <span dir="auto">{c.label}</span>
                <b>{c.values[index].toLocaleString(language)}</b>
              </div>
            ))}
            {showPosts && (
              <div>
                <Layers3 size={11} aria-hidden="true" />
                <span>{t("posts")}</span>
                <b>{posts[index].toLocaleString(language)}</b>
              </div>
            )}
          </div>
        )}
      </div>
      <details>
        <summary>{t("showTable")}</summary>
        <div className="ins-raw">
          <table className="ins-figures">
            <thead>
              <tr>
                <th>{t("dates")}</th>
                {columns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                {showPosts && <th>{t("posts")}</th>}
              </tr>
            </thead>
            <tbody>
              {periods
                .map((period, i) => (
                  <tr key={period.start}>
                    <th>{name(period)}</th>
                    {columns.map((c) => (
                      <td key={c.key}>{c.values[i].toLocaleString(language)}</td>
                    ))}
                    {showPosts && <td>{posts[i].toLocaleString(language)}</td>}
                  </tr>
                ))
                .reverse()}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function Channels({
  rows,
  select,
}: {
  rows: { account: Account; posts: number; summary: Summary; followers: ReturnType<typeof audience> }[];
  select: (id: string) => void;
}) {
  const { language, t } = useStudio();
  const best = Math.max(
    1,
    ...rows.map((r) => (r.account.network === "youtube" ? 0 : (r.summary.values.views ?? 0))),
  );
  const print = (value?: number) => (value === undefined ? "—" : compact(value, language));
  return (
    <section className="card ins-side ins-platforms">
      <h2>{t("byChannel")}</h2>
      <div className="ins-table-scroll">
        <table>
          <thead>
            <tr>
              <th>{t("channel")}</th>
              <th>{t("posts")}</th>
              {counters.map((key) => (
                <th key={key}>{t(key)}</th>
              ))}
              <th>{t("rateShort")}</th>
              <th>{t("followers")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ account, posts, summary, followers }) => (
              <tr key={account.id}>
                <th>
                  <button onClick={() => select(account.id)} title={account.name}>
                    <NetworkIcon network={account.network} size={26} />
                    <span>
                      <b className="truncate" dir="auto">
                        {account.name}
                      </b>
                      <small>{networkLabels[account.network]}</small>
                    </span>
                  </button>
                </th>
                <td>{posts.toLocaleString(language)}</td>
                {counters.map((key) => (
                  <td key={key} title={summary.values[key]?.toLocaleString(language)}>
                    {key === "views" ? <b>{print(summary.values[key])}</b> : print(summary.values[key])}
                    {key === "views" && account.network !== "youtube" && (
                      <i className="ins-share">
                        <span
                          style={{
                            width: (100 * (summary.values.views ?? 0)) / best + "%",
                            background: networkColor(account.network),
                          }}
                        />
                      </i>
                    )}
                  </td>
                ))}
                <td>
                  {account.network === "youtube" || summary.rate === undefined
                    ? "—"
                    : summary.rate.toLocaleString(language, {
                        style: "percent",
                        maximumFractionDigits: 1,
                      })}
                </td>
                <td>
                  <b>{print(followers?.value)}</b>
                  {!!followers?.gain && (
                    <small className={followers.gain > 0 ? "ins-up" : "ins-down"}>
                      {followers.gain > 0 ? "+" : ""}
                      {followers.gain.toLocaleString(language)}
                    </small>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function BestTimes({ posts }: { posts: Publication[] }) {
  const { brand, language, t } = useStudio();
  const present = networks.filter((n) => posts.some((p) => p.account.network === n));
  const [picked, setPicked] = useState<Network>();
  const network = picked && present.includes(picked) ? picked : present[0];
  const times = slots(
    posts.filter((p) => p.account.network === network),
    brand.timezone,
  );
  // One lucky post says nothing about the hour. Ask for at least three.
  const solid = times.filter((s) => s.posts >= 3);
  const best = [...solid].sort((a, b) => b.median - a.median)[0];
  const max = Math.max(1, ...times.map((s) => s.median));
  const clock = (hour: number) => String(hour % 24).padStart(2, "0") + ":00";
  return (
    <section className="card ins-side ins-times">
      <header className="ins-section">
        <h2>{t("bestTime")}</h2>
        {present.length > 1 && (
          <div className="ins-actions">
            {present.map((n) => (
              <button
                key={n}
                className="ins-pick"
                aria-pressed={n === network}
                aria-label={t("bestTime") + " · " + networkLabels[n]}
                title={networkLabels[n]}
                onClick={() => setPicked(n)}
              >
                <NetworkIcon network={n} size={20} />
              </button>
            ))}
          </div>
        )}
      </header>
      {!times.some((s) => s.posts) ? (
        <Empty icon={<Clock3 />} title={t("bestTimeEmpty")} />
      ) : (
        <>
          <p>
            {best && solid.length > 1 ? (
              <>
                <b>
                  {clock(best.from)} – {clock(best.from + 3)}
                </b>{" "}
                {t("bestTimeResult").replace("{views}", compact(Math.round(best.median), language))}
              </>
            ) : (
              t("bestTimeMore")
            )}
          </p>
          <div className="ins-hours">
            {times.map((slot) => (
              <div
                key={slot.from}
                className={
                  slot === best && solid.length > 1 ? "is-best" : solid.includes(slot) ? "" : "is-thin"
                }
                title={
                  clock(slot.from) +
                  " – " +
                  clock(slot.from + 3) +
                  " · " +
                  t("typicalViews") +
                  " " +
                  Math.round(slot.median).toLocaleString(language) +
                  " · " +
                  t("posts") +
                  " " +
                  slot.posts
                }
              >
                <span>{slot.posts ? compact(Math.round(slot.median), language) : ""}</span>
                <i>
                  <span
                    style={{
                      height: slot.posts ? Math.max(3, (100 * slot.median) / max) + "%" : 0,
                      background: networkColor(network),
                    }}
                  />
                </i>
                <small>{String(slot.from).padStart(2, "0")} h</small>
              </div>
            ))}
          </div>
          <small>
            {t("bestTimeHelp")} {brand.timezone}.
            {times.some((slot) => slot.posts && !solid.includes(slot)) && " " + t("bestTimeThin")}
          </small>
        </>
      )}
    </section>
  );
}

function TopPosts({
  title,
  posts,
  measure,
  open,
  showAll,
}: {
  title: ReactNode;
  posts: Publication[];
  measure: string;
  open: (post: Publication, metric: string) => void;
  showAll: (sort: string) => void;
}) {
  const { brand, language, t } = useStudio();
  const sort = posts.some((p) => p.metrics[measure] !== undefined) ? measure : "views";
  const best = filterPosts(posts, { ...initialFilter, sort }).slice(0, 5);
  if (!best.length) return null;
  return (
    <section className="card ins-post-list">
      <header className="ins-section">
        <h2>{title}</h2>
        <button className="text-btn" onClick={() => showAll(sort)}>
          {t("showAll")} <ArrowRight size={15} />
        </button>
      </header>
      <div className="ins-gallery">
        {best.map((post, i) => (
          <button key={post.account.id + post.remoteId} onClick={() => open(post, sort)}>
            <span className="ins-poster">
              <PostCover post={post} />
              <em>{i + 1}</em>
              <NetworkIcon network={post.account.network} size={22} />
            </span>
            <span className="ins-caption">
              <span className="ins-headline">
                <MetricIcon metric={sort} />
                <b>{post.metrics[sort] === undefined ? "—" : compact(post.metrics[sort], language)}</b>
              </span>
              <span className="ins-clamp" dir="auto">
                {post.title || post.remoteId}
              </span>
              <small className="ins-mini">
                {(["likes", "comments", "shares"] as const).map(
                  (key) =>
                    key !== sort &&
                    post.metrics[key] !== undefined && (
                      <span key={key} title={t(key)}>
                        <MetricIcon metric={key} />
                        {compact(post.metrics[key], language)}
                      </span>
                    ),
                )}
              </small>
              <small>{dateLabel(post.publishedAt, language, brand.timezone)}</small>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Overview({
  accounts,
  dashboard,
  days,
  latest,
  select,
  open,
  showAll,
  showChannels,
}: {
  accounts: Account[];
  // Missing while it loads. The chosen view survives a change of dates.
  dashboard?: Dashboard;
  days: number;
  // The period reaches today, so a post from a later local date still belongs to it.
  latest: boolean;
  select: (id: string) => void;
  open: (post: Publication, metric: string) => void;
  showAll: (sort: string) => void;
  showChannels: () => void;
}) {
  const { brand, language, t } = useStudio();
  const [mode, setMode] = useState<Mode>("published");
  const [measure, setMeasure] = useState<Measure>("views");
  const [weekly, setWeekly] = useState<boolean>();
  if (!dashboard) return <Spinner />;
  const { current, previous } = ranges(dashboard.end, days);
  const all = publications(accounts, dashboard.published, brand.timezone).map((post) =>
    latest && post.date > current.end ? { ...post, date: current.end } : post,
  );
  const posts = all.filter((p) => within(p.date, current));
  const facts =
    mode === "published" ? postFacts(all) : gainFacts(accounts, dashboard.gains, dashboard.items);
  const now = facts.filter((f) => within(f.date, current));
  const others = accounts.filter((a) => a.network !== "youtube");
  const tubes = accounts.filter((a) => a.network === "youtube");
  const main = others.length ? others : tubes;
  const side = others.length && tubes.length ? tubes : undefined;
  const of = (group: Account[], list: Fact[]) => list.filter((f) => group.includes(f.account));
  // Compare only when both periods are completely known for every channel in the group.
  const comparable = (group: Account[]) =>
    group.every((account) => {
      const known = dashboard.coverage.find((c) => c.accountId === account.id);
      const from = mode === "published" ? known?.listedFrom?.slice(0, 10) : known?.measuredFrom;
      return !!from && from < previous.start;
    });
  const figures = (group: Account[]) => {
    const before = facts.filter((f) => within(f.date, previous));
    const has = comparable(group);
    const summary = summarise(of(group, now));
    const past = summarise(of(group, before));
    const count = (range: typeof current) =>
      all.filter((p) => group.includes(p.account) && within(p.date, range)).length;
    const pair = (value?: number, old?: number): Figure => ({
      value,
      change: has ? change(value, old) : undefined,
    });
    const reach = group.flatMap((a) => audience(a, dashboard.items) ?? []);
    const gains = reach.flatMap((r) => (r.gain === undefined ? [] : [r.gain]));
    return {
      ...Object.fromEntries(counters.map((key) => [key, pair(summary.values[key], past.values[key])])),
      interactions: pair(summary.interactions, past.interactions),
      rate: pair(summary.rate, past.rate),
      average:
        mode === "published"
          ? pair(summary.average, past.average)
          : pair(
              summary.values.views === undefined ? undefined : summary.values.views / days,
              past.values.views === undefined ? undefined : past.values.views / days,
            ),
      posts: pair(count(current), count(previous)),
      followers: { value: reach.length ? reach.reduce((n, r) => n + r.value, 0) : undefined },
      gained: gains.length ? gains.reduce((n, g) => n + g, 0) : undefined,
    } as Record<string, Figure> & { gained?: number };
  };
  const primary = figures(main);
  const secondary = side && figures(side);
  const parts = (side ? networks : []).flatMap((network) => {
    const group = main.filter((a) => a.network === network);
    return group.length ? [{ network, figures: figures(group) }] : [];
  });
  const from = (key: string) =>
    parts.flatMap((part) => (part.figures[key].value ? [part.network] : []));
  const byWeek = weekly ?? days > 45;
  const periods = buckets(current, byWeek);
  const value = (fact: Fact, key: Measure) =>
    key === "interactions" ? interactionsOf(fact.values) : key === "posts" ? 0 : fact.values[key];
  const total = (list: Fact[], own: Publication[], key: Measure) =>
    periods.map((range) =>
      key === "posts"
        ? own.filter((p) => within(p.date, range)).length
        : list.reduce((sum, f) => (within(f.date, range) ? sum + (value(f, key) ?? 0) : sum), 0),
    );
  // Split by network, or by channel when only one network is on screen.
  const present = networks.filter((n) => accounts.some((a) => a.network === n));
  const columns: Column[] = (
    present.length > 1
      ? present.map((n) => ({
          key: n as string,
          label: networkLabels[n],
          color: networkColor(n),
          group: accounts.filter((a) => a.network === n),
          apart: n === "youtube",
        }))
      : accounts.map((a, i) => ({
          key: a.id,
          label: a.name,
          color: accounts.length === 1 ? networkColor(a.network) : colorAt(i),
          group: [a],
          apart: false,
        }))
  ).map(({ group, ...column }) => ({
    ...column,
    values: total(
      of(group, now),
      posts.filter((p) => group.includes(p.account)),
      measure,
    ),
  }));
  const empty = columns.every((c) => c.values.every((n) => n === 0));
  const published = total([], posts, "posts");
  const spark = (key: Measure) =>
    total(
      of(main, now),
      posts.filter((p) => main.includes(p.account)),
      key,
    );
  const measuredFrom = dashboard.coverage
    .flatMap((c) => c.measuredFrom ?? [])
    .sort()
    .at(-1);
  const partial = mode === "gained" && !!measuredFrom && measuredFrom > current.start;
  const percent = (n: number) =>
    n.toLocaleString(language, { style: "percent", maximumFractionDigits: 2 });
  const rows = accounts
    .map((account) => ({
      account,
      posts: posts.filter((p) => p.account === account).length,
      summary: summarise(of([account], now)),
      followers: audience(account, dashboard.items),
    }))
    .sort(
      (a, b) =>
        Number(a.account.network === "youtube") - Number(b.account.network === "youtube") ||
        (b.summary.values.views ?? 0) - (a.summary.values.views ?? 0),
    );
  const groups = [others, tubes].filter((group) => group.length);
  return (
    <section className="ins-report">
      <div className="ins-mode">
        <div className="segmented" role="group" aria-label={t("countMode")}>
          {(["published", "gained"] as const).map((key) => (
            <button key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
              {t(key === "published" ? "modePublished" : "modeGained")}
            </button>
          ))}
        </div>
        <small>{t(mode === "published" ? "modePublishedHelp" : "modeGainedHelp")}</small>
        {partial && (
          <small className="ins-warning">
            {t("measuredFrom")}{" "}
            {dateLabel(measuredFrom, language, "UTC", { day: "numeric", month: "long" })}.
          </small>
        )}
      </div>
      <div className="ins-stats ins-five">
        {counters.map((key) => (
          <Tile
            key={key}
            label={t(key)}
            icon={<MetricIcon metric={key} />}
            figure={primary[key]}
            from={from(key)}
            tube={secondary?.[key].value === undefined ? undefined : secondary[key]}
            active={measure === key}
            choose={() => setMeasure(key)}
          >
            <Spark values={spark(key)} color="var(--tone)" />
          </Tile>
        ))}
      </div>
      <div className="ins-stats ins-five ins-minor">
        <Tile
          label={t("interactions")}
          icon={<MousePointerClick size={16} />}
          figure={primary.interactions}
          from={from("interactions")}
          tube={secondary?.interactions}
          active={measure === "interactions"}
          choose={() => setMeasure("interactions")}
        />
        {others.length > 0 && (
          <Tile
            label={t("engagementRate")}
            icon={<Percent size={15} />}
            figure={primary.rate}
            from={from("rate")}
            show={percent}
          />
        )}
        <Tile
          label={t(mode === "published" ? "viewsPerPost" : "viewsPerDay")}
          icon={<Eye size={16} />}
          figure={primary.average}
          from={from("average")}
          tube={secondary?.average}
          show={(n) => compact(Math.round(n), language)}
        />
        <Tile
          label={t("posts")}
          icon={<Layers3 size={16} />}
          figure={primary.posts}
          from={from("posts")}
          tube={secondary?.posts}
          active={measure === "posts"}
          choose={() => setMeasure("posts")}
        />
        <Tile
          label={t("followers")}
          icon={<UsersRound size={16} />}
          figure={primary.followers}
          from={from("followers")}
          tube={secondary?.followers}
          choose={showChannels}
        >
          {primary.gained !== undefined && (
            <small>
              {primary.gained > 0 ? "+" : ""}
              {primary.gained.toLocaleString(language)} {t("inPeriod")}
            </small>
          )}
        </Tile>
      </div>
      <div className="ins-visuals">
        <section className="card ins-trend">
          <header className="ins-section">
            <h2>
              {t(measure)} {t(byWeek ? "perWeek" : "perDay")}
            </h2>
            <div className="segmented ins-presets">
              {[false, true].map((week) => (
                <button
                  key={String(week)}
                  aria-pressed={byWeek === week}
                  onClick={() => setWeekly(week)}
                >
                  {t(week ? "byWeek" : "byDay")}
                </button>
              ))}
            </div>
          </header>
          <div className="chart">
            {empty ? (
              <Empty
                icon={<MetricIcon metric={measure} />}
                title={t("noData")}
                detail={t("noSeries")}
              />
            ) : (
              <Columns
                columns={columns}
                slots={periods}
                posts={published}
                label={t(measure)}
                showPosts={measure !== "posts"}
              />
            )}
            {side && (
              <p className="ins-note">
                <Info size={14} aria-hidden="true" />
                {t("youtubeApart")}
              </p>
            )}
          </div>
        </section>
        <BestTimes posts={all} />
      </div>
      <Channels rows={rows} select={select} />
      {groups.map((group) => (
        <TopPosts
          key={group[0].network === "youtube" ? "youtube" : "others"}
          title={groups.length > 1 && group === tubes ? t("topPosts") + " · YouTube" : t("topPosts")}
          posts={posts.filter((p) => group.includes(p.account))}
          measure={measure}
          open={open}
          showAll={showAll}
        />
      ))}
    </section>
  );
}
