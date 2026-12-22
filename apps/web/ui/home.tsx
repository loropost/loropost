"use client";
import { useState } from "react";
import {
  ArrowUpRight,
  CalendarCheck2,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  Clock3,
  FilePenLine,
  TriangleAlert,
  Plus,
  RadioTower,
  Image as ImageIcon,
} from "lucide-react";
import { localTime } from "@loro/contracts/time";
import { Temporal } from "@js-temporal/polyfill";
import { type Post } from "@loro/contracts/index";

import {
  dateLabel,
  Empty,
  MediaThumb,
  NetworkIcon,
  Spinner,
  State,
  useQuery,
  useStudio,
} from "./common";
export type ListResponse = { items: Post[]; hasMore: boolean };
export function PostList({ posts, compact = false }: { posts: Post[]; compact?: boolean }) {
  const { inspect, t, language, brand } = useStudio();
  return (
    <div className="post-list">
      {posts.map((post) => {
        const blocked = post.targets.filter((target) => target.blockedReason);
        const reason = blocked[0]?.blockedReason;
        return (
          <button className="post-row" key={post.id} onClick={() => inspect(post.id)}>
            <MediaThumb id={post.content.mediaIds[0] ?? post.content.targets[0]?.mediaIds?.[0]} />
            <span className="post-main">
              <b className="truncate">{post.content.title || post.content.text || t("posts")}</b>
              <small>
                {post.scheduledAt ? (
                  <>
                    <Clock3 size={13} />
                    {dateLabel(post.scheduledAt, language, brand.timezone)}
                  </>
                ) : (
                  t("draft")
                )}
              </small>
              {reason && (
                <small className="warning blocked-target">
                  <TriangleAlert size={12} aria-hidden />
                  <span className="truncate">
                    {t(reason)} · {blocked[0].name}
                  </span>
                  {blocked.length > 1 && <span>+{blocked.length - 1}</span>}
                </small>
              )}
            </span>
            <span className="social-stack">
              {post.targets.slice(0, 4).map((target) => (
                <NetworkIcon key={target.id} network={target.network} size={24} />
              ))}
              {post.targets.length > 4 && <small>+{post.targets.length - 4}</small>}
            </span>
            {!compact && (
              <State value={reason && post.state === "queued" ? "blockedStatus" : post.state} />
            )}
            <ChevronRight className="chevron" size={16} />
          </button>
        );
      })}
    </div>
  );
}
export function Home() {
  const { t, language, brand, accounts, overview, navigate, edit } = useStudio();
  const [tab, setTab] = useState<"upcoming" | "recent" | "drafts" | "issues">("upcoming");
  const [day, setDay] = useState("");
  const today = Temporal.Now.plainDateISO(brand.timezone);
  const days = Array.from({ length: 7 }, (_, offset) => today.add({ days: offset }));
  const planned = new Set(
    overview.upcomingDates.map((instant) => localTime(instant, brand.timezone).slice(0, 10)),
  );
  const range = day
    ? {
        from: Temporal.PlainDate.from(day).toZonedDateTime(brand.timezone).toInstant().toString(),
        to: Temporal.PlainDate.from(day)
          .add({ days: 1 })
          .toZonedDateTime(brand.timezone)
          .toInstant()
          .toString(),
      }
    : {};
  const upcoming = useQuery<ListResponse>(
    "get_calendar",
    { brandId: brand.id, ...range, limit: 8, state: "scheduled" },
    tab === "upcoming",
  );
  const recent = useQuery<ListResponse>(
    "get_calendar",
    {
      brandId: brand.id,
      order: "recent",
      limit: 8,
      ...(tab === "drafts"
        ? { state: "draft" }
        : tab === "issues"
          ? { state: "issues" }
          : { state: "delivered" }),
    },
    tab !== "upcoming",
  );
  const query = tab === "upcoming" ? upcoming : recent;
  const calendarView = {
    upcoming: "scheduled",
    recent: "delivered",
    drafts: "draft",
    issues: "issues",
  }[tab];
  const metrics = [
    { key: "scheduled", value: overview.scheduled, icon: CalendarCheck2, tab: "upcoming" },
    { key: "delivered", value: overview.published, icon: CheckCheck, tab: "recent" },
    { key: "drafts", value: overview.drafts, icon: FilePenLine, tab: "drafts" },
    { key: "issues", value: overview.issues, icon: TriangleAlert, tab: "issues" },
  ] as const;
  return (
    <div className="flow spacious">
      <div className="stats">
        {metrics.map((metric) => (
          <button
            key={metric.key}
            className={"card metric " + metric.key}
            onClick={() => {
              setDay("");
              setTab(metric.tab);
            }}
          >
            <span>
              <span className="metric-icon">
                <metric.icon size={19} />
              </span>
              {t(metric.key)}
            </span>
            <strong>{metric.value.toLocaleString(language)}</strong>
            {(metric.key === "scheduled" || metric.key === "delivered") && (
              <small className="delivery-count">
                {(metric.key === "scheduled"
                  ? overview.scheduledDeliveries
                  : overview.publishedDeliveries
                ).toLocaleString(language)}{" "}
                {t("deliveries").toLocaleLowerCase(language)}
              </small>
            )}
            <ArrowUpRight size={17} className="arrow" />
          </button>
        ))}
      </div>
      <div className="home-grid">
        <section className="card schedule">
          <header className="section-head">
            <h2>{t(tab === "recent" ? "delivered" : tab)}</h2>
            <a className="text-btn" href={"#calendar/" + calendarView}>
              {t("viewCalendar")}
              <ChevronRight size={15} />
            </a>
          </header>
          {tab === "upcoming" && (
            <div className="day-strip">
              {days.map((date, index) => {
                const key = date.toString();
                return (
                  <button
                    aria-pressed={key === day}
                    key={key}
                    className={index === 0 ? "is-today" : ""}
                    onClick={() => setDay(key === day ? "" : key)}
                  >
                    <small>
                      {dateLabel(key + "T12:00Z", language, "UTC", { weekday: "short" }).replace(
                        ".",
                        "",
                      )}
                    </small>
                    <b>{date.day}</b>
                    <i className={planned.has(key) ? "planned" : ""} />
                  </button>
                );
              })}
            </div>
          )}
          {query.error ? (
            <p className="error">{query.error}</p>
          ) : !query.data ? (
            <Spinner />
          ) : query.data.items.length ? (
            <PostList posts={query.data.items} />
          ) : (
            <Empty
              icon={<CalendarDays />}
              title={t(tab === "issues" ? "emptyIssues" : "emptySchedule")}
              detail={tab === "issues" ? undefined : t("emptyScheduleHelp")}
            >
              {tab !== "issues" && (
                <button
                  className="secondary"
                  onClick={() =>
                    accounts.length ? edit({ date: day || undefined }) : navigate("connections")
                  }
                >
                  <Plus size={16} />
                  {t(accounts.length ? "newPost" : "addAccount")}
                </button>
              )}
            </Empty>
          )}
        </section>
        <div className="flow">
          <section className="card">
            <header className="section-head">
              <h2>{t("accounts")}</h2>
              <button
                className="icon-btn framed"
                onClick={() => navigate("connections")}
                aria-label={t("addAccount")}
              >
                <Plus size={17} />
              </button>
            </header>
            {accounts.length ? (
              <div className="account-list">
                {accounts.slice(0, 6).map((account) => (
                  <button
                    key={account.id}
                    className="account-line"
                    onClick={() => navigate("connections")}
                  >
                    <NetworkIcon network={account.network} size={34} />
                    <span>
                      <b className="truncate">{account.name}</b>
                      <small>{t(account.state)}</small>
                    </span>
                    <i className={account.state === "active" ? "online" : "offline"} />
                  </button>
                ))}
              </div>
            ) : (
              <Empty title={t("noAccounts")} detail={t("connectHelp")} icon={<RadioTower />}>
                <button className="primary" onClick={() => navigate("connections")}>
                  {t("connect")}
                </button>
              </Empty>
            )}
          </section>
          <section className="feature-card">
            <h2>{t("library")}</h2>
            <button className="secondary" onClick={() => navigate("library")}>
              <ImageIcon size={16} />
              {t("showAll")}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
