"use client";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Film,
  Image as ImageIcon,
  FileText,
  Layers3,
  Percent,
  Search,
  X,
  ChartNoAxesColumn,
  type LucideIcon,
} from "lucide-react";
import { useStudio, NetworkIcon, dateLabel, Empty } from "./common";
import {
  colorAt,
  compact,
  engagement,
  filterPosts,
  postMetrics,
  totalFor,
  type Publication,
  type PostFilter,
} from "./analytics-data";
import type { Account } from "@loro/contracts/index";
import { MetricIcon } from "./analytics-charts";

const formatIcons: Record<string, LucideIcon> = { video: Film, image: ImageIcon, text: FileText };

type OpenPost = (post: Publication, metric: string) => void;
type Slice = { key: string; label: string; value: number; color: string; action: () => void };

function Ring({ slices, caption }: { slices: Slice[]; caption: string }) {
  const { language } = useStudio();
  const [focus, setFocus] = useState<string>();
  const selected = slices.find((p) => p.key === focus);
  const sum = slices.reduce((n, p) => p.value + n, 0);
  let offset = 0;
  return (
    <div className="ins-distribution">
      <div className="ins-ring">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="51" fill="none" stroke="var(--soft)" strokeWidth="12" />
          {sum > 0 &&
            slices.map((s) => {
              const ratio = (s.value / sum) * 100;
              const start = offset;
              offset += ratio;
              return (
                ratio > 0 && (
                  <circle
                    key={s.key}
                    cx="60"
                    cy="60"
                    r="51"
                    fill="none"
                    pathLength="100"
                    stroke={s.color}
                    strokeWidth={s.key === focus ? 14 : 12}
                    strokeDasharray={Math.max(ratio * 0.7, ratio - (ratio === 100 ? 0 : 0.8)) + " 100"}
                    strokeDashoffset={-start}
                    opacity={selected && selected !== s ? 0.32 : 1}
                    transform="rotate(-90 60 60)"
                    onPointerEnter={() => setFocus(s.key)}
                    onPointerLeave={() => setFocus(undefined)}
                  />
                )
              );
            })}
        </svg>
        <div>
          <b>{compact(selected?.value ?? sum, language)}</b>
          <small className="truncate" dir="auto">
            {selected?.label ?? caption}
          </small>
        </div>
      </div>
      <div className="ins-breakdown">
        {slices.map((s) => (
          <button
            key={s.key}
            onPointerEnter={() => setFocus(s.key)}
            onPointerLeave={() => setFocus(undefined)}
            onFocus={() => setFocus(s.key)}
            onBlur={() => setFocus(undefined)}
            onClick={s.action}
          >
            <i style={{ background: s.color }} />
            <span className="truncate" dir="auto">
              {s.label}
            </span>
            <b>{s.value.toLocaleString(language)}</b>
            {sum > 0 && (
              <small>
                {(s.value / sum).toLocaleString(language, {
                  style: "percent",
                  maximumFractionDigits: 1,
                })}
              </small>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Breakdown({
  accounts,
  posts,
  restricted,
  select,
  open,
  pick,
}: {
  accounts: Account[];
  posts: Publication[];
  restricted: boolean;
  select: (id: string) => void;
  open: OpenPost;
  pick: (metric: string) => void;
}) {
  const { t, language } = useStudio();
  const multi = accounts.length > 1;
  const slices = multi
    ? accounts
        .map((a, i) => ({
          key: a.id,
          label: a.name,
          value: posts.filter((p) => p.account.id === a.id).length,
          color: colorAt(i),
          action: () => select(a.id),
        }))
        .filter((s) => s.value > 0)
    : restricted
      ? []
      : ["likes", "reactions", "comments", "shares", "saves"].flatMap((key, i) => {
          const { value, count } = totalFor(posts, key);
          return count
            ? [{ key, label: t(key), value, color: colorAt(i), action: () => pick(key) }]
            : [];
        });
  const primary = postMetrics.find((metric) => posts.some((p) => p.metrics.has(metric))) ?? "views";
  const best = posts
    .filter((p) => p.metrics.has(primary))
    .sort((a, b) => b.metrics.get(primary)!.value - a.metrics.get(primary)!.value)
    .slice(0, 5);
  return (
    <section className="card ins-side">
      <h2>{t(multi ? "postsByChannel" : slices.length ? "interactions" : "topPosts")}</h2>
      {!posts.length ? (
        <Empty icon={<ChartNoAxesColumn />} title={t("noData")} />
      ) : slices.length ? (
        <>
          <Ring slices={slices} caption={t(multi ? "posts" : "interactions")} />
          <small>{t(multi ? "measuredPosts" : "availableInteractions")}</small>
        </>
      ) : (
        <div className="ins-bars">
          <small>{t(primary)}</small>
          {best.map((post) => {
            const value = post.metrics.get(primary)!.value;
            return (
              <button key={post.remoteId} onClick={() => open(post, primary)}>
                <span className="truncate" dir="auto">
                  {post.title || post.remoteId}
                </span>
                <b>{value.toLocaleString(language)}</b>
                <i>
                  <span
                    style={{ width: (100 * value) / (best[0].metrics.get(primary)!.value || 1) + "%" }}
                  />
                </i>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function PostTotals({ posts }: { posts: Publication[] }) {
  const { t, language } = useStudio();
  const views = totalFor(posts, "views");
  const ratio = engagement(posts);
  return (
    <>
      <div className="ins-post-totals">
        {postMetrics
          .filter((key) => key !== "reach")
          .map((key) => {
            const { value, count } = totalFor(posts, key);
            return (
              count > 0 && (
                <div key={key}>
                  <span>
                    <MetricIcon metric={key} />
                    {t(key)}
                  </span>
                  <b title={value.toLocaleString(language)}>{compact(value, language)}</b>
                  <small>
                    {count} {t("of")} {posts.length} {t("posts").toLocaleLowerCase()}
                  </small>
                </div>
              )
            );
          })}
        {views.count > 0 && (
          <div>
            <span>
              <MetricIcon metric="views" />
              {t("avgViews")}
            </span>
            <b>{compact(views.value / views.count, language)}</b>
            <small>
              {views.count} {t("of")} {posts.length} {t("posts").toLocaleLowerCase()}
            </small>
          </div>
        )}
        {ratio && (
          <div>
            <span>
              <Percent size={15} />
              {t("engagementRate")}
            </span>
            <b>{ratio.rate.toLocaleString(language, { style: "percent", maximumFractionDigits: 2 })}</b>
            <small>
              {ratio.count} {t("of")} {posts.length} {t("posts").toLocaleLowerCase()}
            </small>
          </div>
        )}
      </div>
      {ratio && (
        <details className="ins-method">
          <summary>{t("rateDetails")}</summary>
          <p>{t("rateMethod")}</p>
        </details>
      )}
    </>
  );
}
export function PostFilters({
  filter,
  change,
}: {
  filter: PostFilter;
  change: (filter: PostFilter) => void;
}) {
  const { t } = useStudio();
  return (
    <div className="ins-filters">
      <label className="ins-search">
        <Search size={16} />
        <input
          aria-label={t("searchPosts")}
          placeholder={t("searchPosts")}
          value={filter.search}
          onChange={(e) => change({ ...filter, search: e.target.value })}
        />
        {filter.search && (
          <button aria-label={t("clearSearch")} onClick={() => change({ ...filter, search: "" })}>
            <X size={15} />
          </button>
        )}
      </label>
      <label className="ins-select">
        <select
          aria-label={t("format")}
          value={filter.format}
          onChange={(e) => change({ ...filter, format: e.target.value })}
        >
          <option value="">{t("allFormats")}</option>
          {["video", "image", "text"].map((f) => (
            <option key={f} value={f}>
              {t(f)}
            </option>
          ))}
        </select>
        <ChevronDown size={15} />
      </label>
    </div>
  );
}
export function PostList({
  posts,
  filter,
  change,
  open,
  showAll,
  single,
  restricted,
}: {
  posts: Publication[];
  filter: PostFilter;
  change: (filter: PostFilter) => void;
  open: OpenPost;
  showAll?: () => void;
  single: boolean;
  restricted: boolean;
}) {
  const { language, t } = useStudio();
  const columns = postMetrics.filter((metric) => posts.some((p) => p.metrics.has(metric)));
  const sort =
    columns.includes(filter.sort) || filter.sort === "period" ? filter.sort : (columns[0] ?? "period");
  const sorted = filterPosts(posts, { ...filter, sort });
  const [page, setPage] = useState(0);
  const perPage = showAll ? 5 : 12;
  const last = Math.max(0, Math.ceil(sorted.length / perPage) - 1);
  const current = Math.min(page, last);
  const visible = sorted.slice(current * perPage, (current + 1) * perPage);
  const sortBy = (key: string, reverse: boolean) => {
    change({ ...filter, sort: key, ascending: reverse ? !filter.ascending : false });
    setPage(0);
  };
  const heading = (key: string) => (
    <button
      key={key}
      className={sort === key ? "is-sorted" : ""}
      onClick={() => sortBy(key, sort === key)}
    >
      {t(key === "period" ? "reportingDay" : key)}
      {sort === key && (filter.ascending ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
    </button>
  );
  return (
    <section className="card ins-post-list">
      <header className="ins-section">
        <h2>
          {t(showAll ? "topPosts" : "posts")} <span>{sorted.length.toLocaleString(language)}</span>
        </h2>
        <div className="ins-actions">
          {showAll ? (
            <button className="text-btn" onClick={showAll}>
              {t("showAll")} <ArrowRight size={15} />
            </button>
          ) : (
            <>
              <label className="ins-select">
                <select
                  aria-label={t("sortBy")}
                  value={sort}
                  onChange={(e) => sortBy(e.target.value, false)}
                >
                  {[...columns, "period"].map((key) => (
                    <option key={key} value={key}>
                      {t(key === "period" ? "reportingDay" : key)}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} />
              </label>
              <button
                className="icon-btn framed"
                aria-label={t("reverseOrder")}
                onClick={() => sortBy(sort, true)}
              >
                {filter.ascending ? <ArrowUp size={16} /> : <ArrowDown size={16} />}
              </button>
            </>
          )}
        </div>
      </header>
      {single && !restricted && sorted.length > 0 && <PostTotals posts={sorted} />}
      {!visible.length ? (
        <Empty icon={<Layers3 />} title={t("noData")} />
      ) : (
        <>
          <div
            className="ins-post-table"
            style={{ "--columns": columns.length } as React.CSSProperties}
          >
            <div className="ins-table-head">
              <span>{t("publication")}</span>
              {heading("period")}
              {columns.map(heading)}
              <span />
            </div>
            {visible.map((post, i) => {
              const Icon = formatIcons[post.format ?? ""] ?? Layers3;
              const key = post.metrics.has(sort)
                ? sort
                : (columns.find((k) => post.metrics.has(k)) ?? "");
              const top = sorted[0].metrics.get(sort)?.value;
              return (
                <button
                  className="ranking"
                  key={post.account.id + post.remoteId}
                  onClick={() => open(post, key)}
                >
                  <span className="ins-piece">
                    <small>{current * perPage + i + 1}</small>
                    <NetworkIcon network={post.account.network} size={26} />
                    <span>
                      <b className="truncate" dir="auto">
                        {post.title || post.remoteId}
                      </b>
                      <small>
                        <Icon size={12} />
                        <span className="truncate" dir="auto">
                          {post.account.name}
                        </span>
                      </small>
                    </span>
                  </span>
                  <small className="ins-post-date">
                    {dateLabel(post.period, language, "UTC", { day: "numeric", month: "short" })}
                  </small>
                  {columns.map((metric) => {
                    const sample = post.metrics.get(metric);
                    return (
                      <span
                        key={metric}
                        className={"ins-count" + (metric === sort ? " is-sorted" : "")}
                        title={sample ? t(metric) + " · " + sample.period : undefined}
                      >
                        <small>{t(metric)}</small>
                        {sample?.value.toLocaleString(language) ?? "—"}
                        {metric === sort && !!top && sample && (
                          <i>
                            <span style={{ width: (100 * sample.value) / top + "%" }} />
                          </i>
                        )}
                      </span>
                    );
                  })}
                  <ArrowRight className="ins-open" size={16} />
                </button>
              );
            })}
          </div>
          <footer>
            <small>{t("scopedRanking")}</small>
            {!showAll && last > 0 && (
              <div className="ins-actions">
                <button
                  className="icon-btn framed"
                  disabled={!current}
                  aria-label={t("previous")}
                  onClick={() => setPage(current - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <small>
                  {current + 1} / {last + 1}
                </small>
                <button
                  className="icon-btn framed"
                  disabled={current >= last}
                  aria-label={t("next")}
                  onClick={() => setPage(current + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
