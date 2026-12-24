"use client";
import { Bulk } from "./bulk";
import { useState } from "react";
import { useSearch, SearchBox } from "./search";
import { Temporal } from "@js-temporal/polyfill";
import { ChevronLeft, ChevronRight, CalendarDays, Plus } from "lucide-react";
import { localTime } from "@loro/contracts/time";
import {
  useStudio,
  NetworkIcon,
  networks,
  networkLabels,
  useQuery,
  Spinner,
  dateLabel,
  Empty,
} from "./common";
import { PostList, type ListResponse } from "./home";
import { useLabels } from "./planning";
import type { Post } from "@loro/contracts/index";
export function Calendar() {
  const { brand, accounts, edit, inspect, t, language, navigate, calendarView } = useStudio();
  const today = Temporal.Now.plainDateISO(brand.timezone);
  const [cursor, setCursor] = useState(today),
    [mode, setMode] = useState<"month" | "week" | "list">(calendarView ? "list" : "month");
  const [account, setAccount] = useState(""),
    [network, setNetwork] = useState(""),
    [label, setLabel] = useState(""),
    [state, setState] = useState<string>(calendarView ?? ""),
    [order, setOrder] = useState(
      calendarView === "scheduled" || calendarView === "blocked" ? "time" : "recent",
    );
  const labels = useLabels().data?.items ?? [];
  const { text, setText, search, offset, setOffset } = useSearch([
    account,
    label,
    state,
    network,
    mode,
    cursor,
    order,
  ]);
  const filtered = Boolean(text || account || network || state || label);
  function reset() {
    setAccount("");
    setNetwork("");
    setLabel("");
    setState("");
    setText("");
    setOrder("recent");
  }
  const monthStart = cursor.with({ day: 1 });
  const first = mode === "week" ? cursor : monthStart;
  const start = first.subtract({ days: first.dayOfWeek - 1 });
  const count =
    mode === "week" ? 7 : Math.ceil((monthStart.daysInMonth + monthStart.dayOfWeek - 1) / 7) * 7;
  const end = start.add({ days: count });
  const inRange = mode !== "list";
  const days = Array.from({ length: count }, (_, index) => start.add({ days: index }));
  const dateString = (date: Temporal.PlainDate) =>
    date.toZonedDateTime(brand.timezone).toInstant().toString();
  const args = {
    brandId: brand.id,
    ...(inRange ? { from: dateString(start), to: dateString(end) } : { order }),
    search,
    ...(state ? { state } : {}),
    ...(account ? { accountId: account } : {}),
    ...(network ? { network } : {}),
    ...(label ? { labelId: label } : {}),
    limit: 100,
    offset,
  };
  const { data, error } = useQuery<ListResponse>("get_calendar", args);
  const grouped = new Map<string, Post[]>();
  for (const post of data?.items ?? []) {
    if (!post.scheduledAt) continue;
    const key = localTime(post.scheduledAt, brand.timezone).slice(0, 10);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(post);
  }
  const move = (step: number) =>
    setCursor(cursor.add(mode === "week" ? { weeks: step } : { months: step }));
  return (
    <div className="flow">
      <div className="toolbar-row">
        <div className="segmented">
          {(["month", "week", "list"] as const).map((item) => (
            <button
              key={item}
              aria-pressed={mode === item}
              onClick={() => {
                setMode(item);
                if (state === "draft" && item !== "list") setState("");
              }}
            >
              {t(item)}
            </button>
          ))}
        </div>
        <Bulk />
      </div>
      <div className="filters collection-filters">
        <SearchBox label="searchPosts" text={text} setText={setText} />
        <select
          aria-label={t("network")}
          value={network}
          onChange={(event) => {
            setNetwork(event.target.value);
            setAccount("");
          }}
        >
          <option value="">{t("network")}</option>
          {networks.map((item) => (
            <option key={item} value={item}>
              {networkLabels[item]}
            </option>
          ))}
        </select>
        <select
          aria-label={t("account")}
          value={account}
          onChange={(event) => setAccount(event.target.value)}
        >
          <option value="">{t("account")}</option>
          {accounts
            .filter((item) => !network || item.network === network)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
        </select>
        {labels.length > 0 && (
          <select
            aria-label={t("label")}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          >
            <option value="">{t("label")}</option>
            {labels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label={t("status")}
          value={state}
          onChange={(event) => {
            if (event.target.value === "draft") setMode("list");
            setState(event.target.value);
          }}
        >
          <option value="">{t("allStates")}</option>
          {[
            "issues",
            "blocked",
            "draft",
            "scheduled",
            "delivered",
            "queued",
            "published",
            "sending",
            "processing",
            "partial",
            "failed",
            "action_required",
            "uncertain",
            "cancelled",
          ].map((item) => (
            <option key={item} value={item}>
              {t(
                item === "queued"
                  ? "queuedOnly"
                  : item === "published"
                    ? "publishedTarget"
                    : item === "delivered"
                      ? "allDelivered"
                      : item,
              )}
            </option>
          ))}
        </select>
        {!inRange && (
          <select
            aria-label={t("sortBy")}
            value={order}
            onChange={(event) => setOrder(event.target.value)}
          >
            <option value="recent">{t("recent")}</option>
            <option value="time">{t("chronological")}</option>
          </select>
        )}
        {filtered && (
          <button type="button" className="text-btn" onClick={reset}>
            {t("clearFilters")}
          </button>
        )}
      </div>
      <section className="card calendar">
        {inRange && (
          <div className="section-head">
            <div className="row">
              <button aria-label={t("previous")} className="icon-btn framed" onClick={() => move(-1)}>
                <ChevronLeft size={17} />
              </button>
              <h2>
                {dateLabel(cursor.toString() + "T12:00Z", language, "UTC", {
                  month: "long",
                  year: "numeric",
                })}
              </h2>
              <button aria-label={t("next")} className="icon-btn framed" onClick={() => move(1)}>
                <ChevronRight size={17} />
              </button>
            </div>
            <button className="secondary" onClick={() => setCursor(today)}>
              {t("today")}
            </button>
          </div>
        )}
        {error ? (
          <p className="error">{error}</p>
        ) : !data ? (
          <Spinner />
        ) : filtered && !data.items.length ? (
          <Empty icon={<CalendarDays />} title={t("noMatchingPosts")}>
            {inRange && (
              <button className="secondary" onClick={() => setMode("list")}>
                {t("searchAllDates")}
              </button>
            )}
          </Empty>
        ) : mode === "list" ? (
          data.items.length ? (
            <PostList posts={data.items} />
          ) : (
            <Empty icon={<CalendarDays />} title={t("emptySchedule")} />
          )
        ) : (
          <div className="calendar-scroll">
            <div className={"calendar-grid " + mode}>
              {days.slice(0, 7).map((day) => (
                <b className="weekday" key={day.toString()}>
                  {dateLabel(day.toString() + "T12:00Z", language, "UTC", { weekday: "short" })}
                </b>
              ))}
              {days.map((date) => {
                const key = date.toString(),
                  items = grouped.get(key) ?? [];
                return (
                  <div
                    className={
                      "date-cell" +
                      (date.equals(today) ? " current" : "") +
                      (mode === "month" && date.month !== cursor.month ? " outside" : "")
                    }
                    key={key}
                  >
                    <button
                      className="date-number"
                      title={t("newPost")}
                      onClick={() => (accounts.length ? edit({ date: key }) : navigate("connections"))}
                    >
                      <b>{date.day}</b>
                      <Plus size={14} />
                    </button>
                    {items.map((post) => {
                      const display =
                        post.state === "queued" && post.targets.some((target) => target.blockedReason)
                          ? "blockedStatus"
                          : post.state;
                      return (
                        <button
                          key={post.id}
                          className={"event " + display}
                          onClick={() => inspect(post.id)}
                          title={post.content.title || post.content.text}
                        >
                          <span>
                            <NetworkIcon
                              network={
                                (
                                  post.targets.find((target) =>
                                    account ? target.accountId === account : target.network === network,
                                  ) ?? post.targets[0]
                                ).network
                              }
                              size={15}
                            />
                            {dateLabel(post.scheduledAt!, language, brand.timezone, {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          <b className="truncate">
                            {post.content.title || post.content.text || t(post.state)}
                          </b>
                          <small>{t(display)}</small>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
      {(offset > 0 || data?.hasMore) && (
        <div className="actions">
          <button disabled={!offset} className="secondary" onClick={() => setOffset(offset - 100)}>
            {t("previous")}
          </button>
          <button
            disabled={!data?.hasMore}
            className="secondary"
            onClick={() => setOffset(offset + 100)}
          >
            {t("next")}
          </button>
        </div>
      )}
    </div>
  );
}
