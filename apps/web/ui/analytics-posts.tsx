"use client";
import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Film,
  Image as ImageIcon,
  FileText,
  Layers3,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { useStudio, NetworkIcon, networkLabels, dateLabel, Empty } from "./common";
import { filterPosts, postMetrics, type Publication, type PostFilter } from "./analytics-data";
import { MetricIcon } from "./analytics-charts";

const formatIcons: Record<string, LucideIcon> = { video: Film, image: ImageIcon, text: FileText };

type OpenPost = (post: Publication, metric: string) => void;

// The stored cover first, then the file published from here, then a plain icon.
export function PostCover({ post }: { post: Publication }) {
  const { brand } = useStudio();
  const [failed, setFailed] = useState<string>();
  const src = post.thumbnail
    ? "/api/posts/thumbnail?" +
      new URLSearchParams({
        brandId: brand.id,
        accountId: post.account.id,
        remoteId: post.remoteId,
        v: String(Math.round(post.thumbnail)),
      })
    : post.mediaId
      ? "/api/media/" + post.mediaId
      : undefined;
  const Icon = formatIcons[post.format ?? ""] ?? Layers3;
  return (
    <span className="ins-cover" aria-hidden="true">
      {src && failed !== src ? (
        <img alt="" src={src} loading="lazy" decoding="async" onError={() => setFailed(src)} />
      ) : (
        <Icon size={18} />
      )}
    </span>
  );
}

export function PostHeader({ post }: { post: Publication }) {
  const { brand, language, t } = useStudio();
  return (
    <section className="card ins-post-head">
      <PostCover post={post} />
      <div>
        <small>
          <NetworkIcon network={post.account.network} size={18} />
          <span className="truncate" dir="auto">
            {post.account.name}
          </span>
          · {dateLabel(post.publishedAt, language, brand.timezone)}
        </small>
        <h3 dir="auto">{post.title || post.remoteId}</h3>
        <div className="ins-counts">
          {postMetrics.map(
            (key) =>
              post.metrics[key] !== undefined && (
                <span key={key}>
                  <MetricIcon metric={key} />
                  <b>{post.metrics[key].toLocaleString(language)}</b> {t(key)}
                </span>
              ),
          )}
        </div>
        {post.url && (
          <a className="secondary" href={post.url} target="_blank" rel="noreferrer noopener">
            {t("viewOn")} {networkLabels[post.account.network]} <ExternalLink size={14} />
          </a>
        )}
      </div>
    </section>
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
}: {
  posts: Publication[];
  filter: PostFilter;
  change: (filter: PostFilter) => void;
  open: OpenPost;
}) {
  const { brand, language, t } = useStudio();
  const columns = postMetrics.filter((metric) => posts.some((p) => p.metrics[metric] !== undefined));
  const sort =
    columns.includes(filter.sort) || filter.sort === "date" ? filter.sort : (columns[0] ?? "date");
  const sorted = filterPosts(posts, { ...filter, sort });
  const [page, setPage] = useState(0);
  const perPage = 12;
  const last = Math.max(0, Math.ceil(sorted.length / perPage) - 1);
  const current = Math.min(page, last);
  const visible = sorted.slice(current * perPage, (current + 1) * perPage);
  const top = Math.max(...sorted.map((p) => p.metrics[sort] ?? 0));
  const sortBy = (key: string, reverse: boolean) => {
    change({ ...filter, sort: key, ascending: reverse ? !filter.ascending : false });
    setPage(0);
  };
  const label = (key: string) => t(key === "date" ? "publicationDate" : key);
  const heading = (key: string) => (
    <button
      key={key}
      className={sort === key ? "is-sorted" : ""}
      onClick={() => sortBy(key, sort === key)}
    >
      {label(key)}
      {sort === key && (filter.ascending ? <ArrowUp size={13} /> : <ArrowDown size={13} />)}
    </button>
  );
  return (
    <section className="card ins-post-list">
      <header className="ins-section">
        <h2>
          {t("posts")} <span>{sorted.length.toLocaleString(language)}</span>
        </h2>
        <div className="ins-actions">
          <label className="ins-select">
            <select
              aria-label={t("sortBy")}
              value={sort}
              onChange={(e) => sortBy(e.target.value, false)}
            >
              {[...columns, "date"].map((key) => (
                <option key={key} value={key}>
                  {label(key)}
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
        </div>
      </header>
      {!visible.length ? (
        <Empty icon={<Layers3 />} title={t("noPostsInDates")} />
      ) : (
        <>
          <div
            className="ins-post-table"
            style={{ "--columns": columns.length } as React.CSSProperties}
          >
            <div className="ins-table-head">
              <span>{t("publication")}</span>
              {heading("date")}
              {columns.map(heading)}
              <span />
            </div>
            {visible.map((post) => (
              <button
                className="ranking"
                key={post.account.id + post.remoteId}
                onClick={() =>
                  open(
                    post,
                    columns.find((k) => k === sort && post.metrics[k] !== undefined) ?? "views",
                  )
                }
              >
                <span className="ins-piece">
                  <PostCover post={post} />
                  <span>
                    <b className="ins-clamp" dir="auto">
                      {post.title || post.remoteId}
                    </b>
                    <small>
                      <NetworkIcon network={post.account.network} size={16} />
                      <span className="truncate" dir="auto">
                        {post.account.name}
                      </span>
                    </small>
                  </span>
                </span>
                <small className="ins-post-date">
                  {dateLabel(post.publishedAt, language, brand.timezone)}
                </small>
                {columns.map((metric) => {
                  const value = post.metrics[metric];
                  return (
                    <span key={metric} className={"ins-count" + (metric === sort ? " is-sorted" : "")}>
                      <small>{t(metric)}</small>
                      {value?.toLocaleString(language) ?? "—"}
                      {metric === sort && top > 0 && value !== undefined && (
                        <i>
                          <span style={{ width: (100 * value) / top + "%" }} />
                        </i>
                      )}
                    </span>
                  );
                })}
                <ArrowRight className="ins-open" size={16} />
              </button>
            ))}
          </div>
          <footer>
            <small>{t("countersToday")}</small>
            {last > 0 && (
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
