"use client";
import { useState } from "react";
import {
  ArrowLeft,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers3,
  LayoutGrid,
  RefreshCw,
  SquarePen,
  X,
} from "lucide-react";
import type { Account, Network } from "@loro/contracts/index";
import {
  api,
  ApiError,
  dateLabel,
  Empty,
  Modal,
  NetworkIcon,
  networkLabels,
  networks,
  requestId,
  Spinner,
  useAction,
  useQuery,
  useStudio,
} from "./common";
import {
  csv,
  day,
  filterPosts,
  initialFilter,
  postsCsv,
  publications,
  ranges,
  seriesFor,
  shift,
  within,
  type Dashboard,
  type Period,
  type Publication,
} from "./analytics-data";
import { MetricCard, Trend } from "./analytics-charts";
import { PostFilters, PostHeader, PostList } from "./analytics-posts";
import { Overview } from "./analytics-overview";
import "./analytics.css";

type Detail = { post: Publication; metric: string };
const tabs = ["home", "posts", "channels"] as const;
const today = () => new Date().toISOString().slice(0, 10);

function Dates({ period, change }: { period: Period; change: (value: Period) => void }) {
  const { language, t } = useStudio();
  const { days, through } = period;
  const end = through ?? shift(today(), -period.offsetDays);
  const offsetDays = (Date.parse(today()) - Date.parse(end)) / day;
  const start = shift(end, 1 - days);
  function move(offset: number) {
    change(
      through
        ? { days, through: shift(today(), -offset), offsetDays: 0 }
        : { days, offsetDays: offset },
    );
  }
  const [range, setRange] = useState<{ from: string; to: string }>();
  const label = (d: string) =>
    dateLabel(d, language, "UTC", {
      day: "numeric",
      month: "short",
      year: d.slice(0, 4) !== today().slice(0, 4) ? "numeric" : undefined,
    });
  const length = range ? (Date.parse(range.to) - Date.parse(range.from)) / day + 1 : 0;
  const valid =
    !!range && length >= 1 && length <= 90 && range.to <= today() && range.to >= shift(today(), -3650);
  return (
    <div className="ins-dates">
      <button
        aria-label={t("previousPeriod")}
        disabled={offsetDays + days > 3650}
        onClick={() => move(offsetDays + days)}
      >
        <ChevronLeft size={16} />
      </button>
      <button
        className="ins-date-button"
        aria-label={t("customDates")}
        onClick={() => setRange({ from: start, to: end })}
      >
        <CalendarDays size={16} />
        {label(start)} – {label(end)}
        <ChevronDown size={14} />
      </button>
      <button
        aria-label={t("nextPeriod")}
        disabled={!offsetDays}
        onClick={() => move(Math.max(offsetDays - days, 0))}
      >
        <ChevronRight size={16} />
      </button>
      {range && (
        <Modal title={t("customDates")} close={() => setRange(undefined)}>
          <form
            className="modal-body flow"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) {
                change({
                  days: length,
                  offsetDays: 0,
                  through: range.to,
                });
                setRange(undefined);
              }
            }}
          >
            <label className="field">
              {t("startDate")}
              <input
                type="date"
                required
                max={today()}
                value={range.from}
                onChange={(e) => setRange({ ...range, from: e.target.value })}
              />
            </label>
            <label className="field">
              {t("endDate")}
              <input
                type="date"
                required
                min={shift(today(), -3650)}
                max={today()}
                value={range.to}
                onChange={(e) => setRange({ ...range, to: e.target.value })}
              />
            </label>
            <p className={valid ? "" : "error"}>{t("rangeHelp")}</p>
            <button className="primary" type="submit" disabled={!valid}>
              {t("applyDates")}
            </button>
          </form>
        </Modal>
      )}
    </div>
  );
}

function ChannelStatus({ accounts }: { accounts: Account[] }) {
  const { t, language, brand } = useStudio();
  return (
    <div className="ins-status">
      {accounts.map((a) => {
        const warning =
          a.state !== "active" ? a.state : a.syncError || (!a.lastSyncedAt ? "pending" : "");
        return (
          <div key={a.id}>
            <NetworkIcon network={a.network} size={16} />
            <span className="truncate" dir="auto">
              {a.name}
            </span>
            {a.lastSyncedAt && (
              <small>
                {t("lastSync")} · {dateLabel(a.lastSyncedAt, language, brand.timezone)}
              </small>
            )}
            {warning && <small className="ins-warning">{t(warning)}</small>}
          </div>
        );
      })}
    </div>
  );
}

// Exact readings of a channel or one post over time.
function Report({
  accounts,
  dashboard,
  days,
  detail,
  select,
}: {
  accounts: Account[];
  dashboard?: Dashboard;
  days: number;
  detail?: Detail;
  select: (id: string) => void;
}) {
  const { brand, t } = useStudio();
  const [metric, setMetric] = useState(detail?.metric ?? "");
  const [compare, setCompare] = useState(false);
  if (!dashboard) return <Spinner />;
  const multi = accounts.length > 1;
  const restricted = !brand.simulated && accounts[0].network === "youtube";
  const ids = new Set(accounts.map((a) => a.id));
  const items = dashboard.items.filter((p) => ids.has(p.accountId));
  const { keys, active, cards, lines } = seriesFor(accounts, items, metric, !!detail);
  const single = accounts[0];
  const endFor = (zone?: string) =>
    zone === "America/Los_Angeles" && restricted ? dashboard.pacificEnd : dashboard.end;
  const canCompare = !restricted && lines.some((s) => s.previous.length > 0);
  return (
    <section className="ins-report">
      <div className="ins-context">
        <div>
          {!multi && !detail && <NetworkIcon network={single.network} size={22} />}
          <h2>{t(detail ? "postMetrics" : multi ? "channelMetrics" : "accountMetrics")}</h2>
          {!multi && !detail && (
            <span className="truncate" dir="auto">
              {single.name}
            </span>
          )}
          {multi && <span className="ins-channel-count">{accounts.length}</span>}
        </div>
        {canCompare && (
          <label className="check">
            <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
            {t("comparePrevious")}
          </label>
        )}
      </div>
      {detail && <PostHeader post={detail.post} />}
      {active && (
        <div className="ins-stats">
          {cards.map((s) => (
            <MetricCard
              key={multi ? s.account.id : s.metric}
              series={s}
              days={days}
              channel={multi}
              active={active === s.metric}
              end={endFor(s.points[0]?.timezone)}
              compare={!restricted}
              choose={() => (multi ? select(s.account.id) : setMetric(s.metric))}
            />
          ))}
        </div>
      )}
      {lines.length ? (
        <Trend
          key={active}
          {...{ lines, cards, active, keys, days, restricted }}
          pick={setMetric}
          detail={!!detail}
          end={endFor(lines[0].points[0].timezone)}
          channel={multi}
          compare={canCompare && compare}
        />
      ) : (
        <div className="card ins-blank">
          <Empty icon={<BarChart3 />} title={t("noData")} detail={t("noSeries")} />
        </div>
      )}
    </section>
  );
}

export function Analytics() {
  const { accounts, brand, t, notify, refresh, navigate, edit } = useStudio();
  const [network, setNetwork] = useState<Network>();
  const [channel, setChannel] = useState("");
  const [period, setPeriod] = useState<Period>({ days: 30, offsetDays: 0 });
  const [tab, setTab] = useState<(typeof tabs)[number]>("home");
  const [filter, setFilter] = useState(initialFilter);
  const [detail, setDetail] = useState<Detail>();
  const [syncing, setSyncing] = useState(false);
  const { run, busy } = useAction();
  const options = accounts.filter((a) => !network || a.network === network);
  const selected = options.find((a) => a.id === (detail?.post.account.id || channel));
  const visible = selected ? [selected] : options;
  const query = {
    brandId: brand.id,
    network,
    accountId: selected?.id,
    remoteId: detail?.post.remoteId,
    ...period,
  };
  const { data, error, refetch } = useQuery<Dashboard>(
    "get_analytics_dashboard",
    query,
    visible.length > 0,
  );
  const unrestricted = visible.filter((a) => brand.simulated || a.network !== "youtube");
  const groups = [
    unrestricted,
    ...visible.filter((a) => !brand.simulated && a.network === "youtube").map((a) => [a]),
  ].filter((list) => list.length);
  const latest = !period.through && !period.offsetDays;
  // Posts of the chosen dates, in the time zone of the brand.
  const postsIn = (report: Dashboard, list: Account[]) => {
    const { current } = ranges(report.end, period.days);
    return publications(list, report.published, brand.timezone).filter(
      (p) => within(p.date, current) || (latest && p.date > current.end),
    );
  };
  const exportPosts = !detail && tab !== "channels";
  const hasExport =
    !!data &&
    unrestricted.length > 0 &&
    (exportPosts
      ? filterPosts(postsIn(data, unrestricted), filter).length > 0
      : data.items.some((p) => !p.previous && p.source !== "youtube"));
  const exportLabel = unrestricted.length < visible.length ? t("csvWithoutYoutube") : t("export");
  function exportData() {
    void run(async () => {
      const result = await api<Dashboard>("export_analytics_dashboard", query);
      const posts = exportPosts ? filterPosts(postsIn(result, unrestricted), filter) : [];
      if (!(exportPosts ? posts : result.items).length) return notify(t("noData"), true);
      const text = exportPosts ? postsCsv(posts) : csv(result.items, unrestricted);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8" }));
      a.download = "loropost-" + (exportPosts ? "posts" : "analytics") + "-" + result.end + ".csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }
  const available = visible.filter((a) => a.state === "active");
  function sync() {
    void run(async () => {
      setSyncing(true);
      const failures: string[] = [];
      try {
        for (const a of available) {
          try {
            await api("sync_account", { brandId: brand.id, accountId: a.id, requestId: requestId() });
          } catch (e) {
            failures.push(a.name + " · " + t(e instanceof ApiError ? e.code : "network_error"));
          }
        }
        const count = available.length - failures.length;
        notify(
          [count ? t("syncQueued") + " (" + count + ")" : "", ...failures].filter(Boolean).join(" · "),
          failures.length > 0,
        );
        refresh();
      } finally {
        setSyncing(false);
      }
    });
  }
  function chooseChannel(id: string) {
    setChannel(id);
    setDetail(undefined);
    setFilter(initialFilter);
  }
  function chooseNetwork(value?: Network) {
    setNetwork(value);
    chooseChannel("");
  }
  function jump() {
    window.scrollTo(0, 0);
  }
  function showAll(sort?: string) {
    setFilter({ ...initialFilter, sort: sort || "views" });
    setTab("posts");
    jump();
  }
  function open(post: Publication, metric: string) {
    setDetail({ post, metric });
    jump();
  }
  if (!accounts.length)
    return (
      <div className="insights">
        <h1>{t("analytics")}</h1>
        <section className="card">
          <Empty icon={<BarChart3 />} title={t("noAccounts")}>
            <button className="secondary" onClick={() => navigate("connections")}>
              {t("connect")}
            </button>
          </Empty>
        </section>
      </div>
    );
  return (
    <div className="insights">
      <header className="ins-header">
        <div className="ins-heading">
          <h1>{t("analytics")}</h1>
          <div className="ins-tabs">
            {tabs.map((key) => (
              <button
                key={key}
                aria-pressed={tab === key}
                onClick={() => {
                  setTab(key);
                  setDetail(undefined);
                }}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </div>
        <div className="ins-actions">
          <Dates period={period} change={setPeriod} />
          <button
            className="icon-btn framed ins-write"
            aria-label={t("newPost")}
            title={t("newPost")}
            onClick={() => edit({})}
          >
            <SquarePen size={17} />
          </button>
          {!!unrestricted.length && (
            <button
              className="icon-btn framed ins-download"
              aria-label={exportLabel}
              title={exportLabel}
              disabled={!hasExport || busy}
              onClick={exportData}
            >
              <Download size={17} />
            </button>
          )}
          <button
            className="primary ins-sync"
            aria-label={t("sync")}
            title={t("sync")}
            disabled={!available.length || busy}
            onClick={sync}
          >
            <RefreshCw className={syncing ? "ins-spin" : ""} size={16} />
            <span>{t("sync")}</span>
          </button>
        </div>
      </header>
      <div className="card ins-controls">
        <div className="ins-networks" role="group" aria-label={t("platform")}>
          <button aria-pressed={!network} onClick={() => chooseNetwork()}>
            <LayoutGrid size={16} />
            {t("allPlatforms")}
          </button>
          {networks
            .filter((n) => accounts.some((a) => a.network === n))
            .map((n) => (
              <button
                key={n}
                aria-label={networkLabels[n]}
                aria-pressed={network === n}
                onClick={() => chooseNetwork(n)}
              >
                <NetworkIcon network={n} size={19} />
                {networkLabels[n]}
                {network === n && <Check size={14} />}
              </button>
            ))}
        </div>
        <div className="ins-scope">
          <label className="ins-select ins-channel">
            {selected ? <NetworkIcon network={selected.network} size={17} /> : <Layers3 size={16} />}
            <select
              aria-label={t("channel")}
              value={selected?.id || ""}
              onChange={(e) => chooseChannel(e.target.value)}
            >
              <option value="">{t("allChannels")}</option>
              {options.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.handle && a.handle !== a.name ? " · " + a.handle : ""}
                  {!network ? " · " + networkLabels[a.network] : ""}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </label>
          <div className="segmented ins-presets">
            {[7, 30, 90].map((days) => (
              <button
                key={days}
                aria-pressed={!period.through && !period.offsetDays && days === period.days}
                onClick={() => setPeriod({ days, offsetDays: 0 })}
              >
                {days} {t("days")}
              </button>
            ))}
          </div>
          {(network ||
            channel ||
            period.through ||
            period.offsetDays !== 0 ||
            period.days !== 30 ||
            filter.search ||
            filter.format) && (
            <button
              className="text-btn ins-clear"
              title={t("clearFilters")}
              aria-label={t("clearFilters")}
              onClick={() => {
                chooseNetwork();
                setPeriod({ days: 30, offsetDays: 0 });
              }}
            >
              <X size={14} />
              <span>{t("clearFilters")}</span>
            </button>
          )}
        </div>
      </div>
      {detail ? (
        <button className="text-btn ins-back" onClick={() => setDetail(undefined)}>
          <ArrowLeft size={16} />
          {t("back")} · {t(tab)}
        </button>
      ) : (
        tab === "posts" && <PostFilters filter={filter} change={setFilter} />
      )}
      {!visible.length ? (
        <section className="card">
          <Empty icon={<BarChart3 />} title={t("noData")}>
            <button className="text-btn" onClick={() => chooseNetwork()}>
              {t("clearFilters")}
            </button>
          </Empty>
        </section>
      ) : error ? (
        <div className="error">
          {error}
          <button className="text-btn" onClick={refetch}>
            {t("retry")}
          </button>
        </div>
      ) : (
        <>
          {detail ? (
            <Report
              key={detail.post.remoteId}
              accounts={visible}
              dashboard={data}
              days={period.days}
              detail={detail}
              select={chooseChannel}
            />
          ) : tab === "home" ? (
            <Overview
              accounts={visible}
              dashboard={data}
              days={period.days}
              latest={latest}
              select={chooseChannel}
              open={open}
              showAll={showAll}
              showChannels={() => {
                setTab("channels");
                jump();
              }}
            />
          ) : (
            groups.map((group) => {
              const key = group.map((a) => a.id).join();
              return tab === "posts" ? (
                data ? (
                  <PostList
                    key={key + JSON.stringify(filter)}
                    posts={postsIn(data, group)}
                    filter={filter}
                    change={setFilter}
                    open={open}
                  />
                ) : (
                  <Spinner key={key} />
                )
              ) : (
                <Report
                  key={key}
                  accounts={group}
                  dashboard={data}
                  days={period.days}
                  select={chooseChannel}
                />
              );
            })
          )}
          <ChannelStatus accounts={visible} />
        </>
      )}
    </div>
  );
}
