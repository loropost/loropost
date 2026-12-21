"use client";
import { useState } from "react";
import { BarChart3, Download, RefreshCw, ArrowRight } from "lucide-react";
import {
  useAction,
  useQuery,
  useStudio,
  api,
  requestId,
  NetworkIcon,
  networkLabels,
  Empty,
  Spinner,
  dateLabel,
} from "./common";
import type { Account } from "@loro/contracts/index";
type Observation = {
  metric: string;
  period: string;
  value: number;
  unit: string;
  source: string;
  remoteId: string;
  remoteTitle?: string;
  timezone?: string;
  collectedAt: string;
};
type Metrics = { availability: string; items: Observation[]; account: Account };
const csvCell = (text: string) =>
  '"' + (/^[\s=+@-]/.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
function Chart({ points }: { points: Observation[] }) {
  const { language, t } = useStudio();
  if (!points.length) return <Empty icon={<BarChart3 />} title={t("noData")} />;
  const min = Math.min(...points.map((p) => p.value)),
    max = Math.max(...points.map((p) => p.value));
  const low = Math.max(0, min - Math.max((max - min) / 4, 1)),
    high = max + Math.max((max - min) / 4, 1);
  const start = Date.parse(points[0].period),
    end = Date.parse(points.at(-1)!.period);
  const coords = points.map((point) => ({
    x: start === end ? 335 : 42 + (600 * (Date.parse(point.period) - start)) / (end - start),
    y: 193 - (170 * (point.value - low)) / (high - low),
    point,
  }));
  const segments: (typeof coords)[] = [];
  for (const coord of coords) {
    const previous = segments.at(-1)?.at(-1);
    if (!previous || Date.parse(coord.point.period) - Date.parse(previous.point.period) > 86400000)
      segments.push([]);
    segments.at(-1)!.push(coord);
  }
  const last = points.at(-1)!;
  const number = (value: number) =>
    value.toLocaleString(language, { notation: "compact", maximumFractionDigits: 1 });
  return (
    <div className="chart">
      <svg viewBox="0 0 670 220" role="img" aria-label={t(points[0].metric)}>
        <defs>
          <linearGradient id="chartFill" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop stopColor="var(--chart-area)" stopOpacity=".22" />
            <stop offset="1" stopColor="var(--chart-area)" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <g key={fraction}>
            <line
              x1="42"
              x2="642"
              y1={23 + fraction * 170}
              y2={23 + fraction * 170}
              stroke="var(--chart-grid)"
              strokeDasharray="4 4"
            />
            <text x="0" y={27 + fraction * 170}>
              {number(high - (high - low) * fraction)}
            </text>
          </g>
        ))}
        {segments.map((segment) => {
          if (segment.length < 2) return null;
          const path = segment.map(({ x, y }, i) => (i ? "L" : "M") + x + " " + y).join(" ");
          return (
            <g key={segment[0].point.period}>
              <path
                d={path + "L" + segment.at(-1)!.x + " 193H" + segment[0].x + "Z"}
                fill="url(#chartFill)"
              />
              <path
                d={path}
                fill="none"
                stroke="var(--chart-line)"
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}
        {coords.map(({ x, y, point }, index) => (
          <g key={point.period}>
            <circle r={points.length > 40 ? 2 : 4} fill="var(--chart-line)" cx={x} cy={y}>
              <title>
                {point.period} · {point.value.toLocaleString(language)}
              </title>
            </circle>
            {(index === 0 ||
              index === points.length - 1 ||
              (index % Math.max(1, Math.ceil(points.length / 5)) === 0 &&
                index < points.length - 2)) && (
              <text x={x} y="216" textAnchor="middle">
                {dateLabel(point.period, language, "UTC", { day: "numeric", month: "short" })}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div className="toolbar-row">
        <small>
          {t("lastObservation")} · {last.period} · {last.timezone || "UTC"} · {t(last.unit)}
        </small>
        <small>
          {t("capturedAt")} · {dateLabel(last.collectedAt, language, "UTC")} UTC
        </small>
      </div>
      {points.length === 1 && <p>{t("singlePoint")}</p>}
      {segments.length > 1 && <p className="notice">{t("metricsGap")}</p>}
      {last.timezone === "America/Los_Angeles" && last.source === "youtube" && (
        <p>{t("dailyPacific")}</p>
      )}
      <details>
        <summary>
          {t("observations")} ({points.length})
        </summary>
        <p>{t("snapshotsInfo")}</p>
        {points.map((item) => (
          <div key={item.period} className="toolbar-row">
            <small>
              {item.period} · {item.timezone || "UTC"}
            </small>
            <b>{item.value.toLocaleString(language)}</b>
          </div>
        ))}
      </details>
    </div>
  );
}
export function Analytics() {
  const { accounts, brand, language, t, notify, refresh, navigate } = useStudio();
  const [selected, setSelected] = useState(""),
    [days, setDays] = useState(30),
    [format, setFormat] = useState("");
  const [remoteId, setRemoteId] = useState(""),
    [metric, setMetric] = useState(""),
    [ranking, setRanking] = useState("views");
  const account =
    accounts.find((a) => a.id === selected && a.state !== "disconnected") ??
    accounts.find((a) => a.state !== "disconnected");
  const accountId = account?.id,
    brandId = brand.id;
  const query = { brandId, days, accountId, remoteId: remoteId || undefined };
  const { data, error } = useQuery<Metrics>("get_analytics", query, !!accountId);
  const top = useQuery<Metrics>(
    "get_top_posts",
    { brandId, accountId, days, metric: ranking, format: format || undefined },
    !!accountId,
  );
  const { busy, run } = useAction();
  if (!account)
    return (
      <section className="card">
        <Empty icon={<BarChart3 />} title={t("noAccounts")}>
          <button className="secondary" onClick={() => navigate("connections")}>
            {t("connect")}
          </button>
        </Empty>
      </section>
    );
  const latest = new Map(data?.items.map((point) => [point.metric, point]));
  const active = latest.has(metric) ? metric : latest.keys().next().value;
  const points = data?.items.filter((point) => point.metric === active) ?? [];
  function exportData() {
    void run(async () => {
      const result = await api<Metrics>("export_analytics", query);
      const fields = [
        "period",
        "timezone",
        "source",
        "remoteId",
        "metric",
        "value",
        "unit",
        "collectedAt",
      ] as const;
      const csv = [
        fields.join(","),
        ...result.items.map((row) => fields.map((field) => csvCell(String(row[field]))).join(",")),
      ].join("\r\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      a.download = "loropost-" + accountId + ".csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }
  return (
    <div className="flow spacious">
      <div className="toolbar-row">
        <div className="row">
          <NetworkIcon network={account.network} size={34} />
          <select
            aria-label={t("account")}
            value={account.id}
            onChange={(event) => {
              setSelected(event.target.value);
              setRemoteId("");
              setMetric("");
            }}
          >
            {accounts
              .filter((a) => a.state !== "disconnected")
              .map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
          </select>
        </div>
        <div className="row wrap">
          <div className="segmented">
            {[7, 30, 90].map((value) => (
              <button key={value} aria-pressed={days === value} onClick={() => setDays(value)}>
                {value} {t("days")}
              </button>
            ))}
          </div>
          <button
            className="icon-btn framed"
            disabled={busy}
            title={t("sync")}
            aria-label={t("sync")}
            onClick={() =>
              run(async () => {
                await api("sync_account", { brandId, accountId, requestId: requestId() });
                notify(t("syncQueued"));
                refresh();
              })
            }
          >
            <RefreshCw size={17} />
          </button>
          {(brand.simulated || account.network !== "youtube") && (
            <button className="secondary" disabled={!points.length || busy} onClick={exportData}>
              <Download size={15} />
              {t("export")}
            </button>
          )}
        </div>
      </div>
      <section className="card padded flow">
        <div className="toolbar-row">
          <h2>{t(remoteId ? "postMetrics" : "accountMetrics")}</h2>
          {remoteId && (
            <button className="text-btn" onClick={() => setRemoteId("")}>
              {t("back")}
            </button>
          )}
        </div>
        {remoteId && (
          <strong dir="auto">
            {data?.items.find((item) => item.remoteTitle)?.remoteTitle || remoteId}
          </strong>
        )}
        <small>
          {t("sourceLabel")} · {brand.simulated ? "Demo · " : ""}
          {networkLabels[account.network]} · {t("lastSync")} ·{" "}
          {data?.account.lastSyncedAt
            ? dateLabel(data.account.lastSyncedAt, language, brand.timezone)
            : t("pending")}
        </small>
        {error ? (
          <p className="error">{error}</p>
        ) : !data ? (
          <Spinner />
        ) : (
          <>
            {data.availability !== "available" && <div className="notice">{t(data.availability)}</div>}
            <div className="metric-options">
              {Array.from(latest.values()).map((item) => (
                <button
                  key={item.metric}
                  aria-pressed={item.metric === active}
                  onClick={() => setMetric(item.metric)}
                >
                  <small>{t(item.metric)}</small>
                  <b>{item.value.toLocaleString(language)}</b>
                </button>
              ))}
            </div>
            <Chart points={points} />
            <small>{t("perAccount")}</small>
          </>
        )}
      </section>
      <section className="card padded flow">
        <div className="toolbar-row">
          <h2>{t("topPosts")}</h2>
          <div className="filters">
            <select
              value={format}
              aria-label={t("format")}
              onChange={(event) => setFormat(event.target.value)}
            >
              <option value="">{t("format")}</option>
              {["video", "image", "text"].map((option) => (
                <option key={option} value={option}>
                  {t(option)}
                </option>
              ))}
            </select>
            <select
              value={ranking}
              aria-label={t("topPosts")}
              onChange={(event) => setRanking(event.target.value)}
            >
              {["views", "likes", "comments", "reach", "shares", "saves", "reactions"].map((option) => (
                <option key={option} value={option}>
                  {t(option)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <small>{t("scopedRanking")}</small>
        {top.data &&
          top.data.availability !== "available" &&
          top.data.availability !== "unavailable" && (
            <div className="notice">{t(top.data.availability)}</div>
          )}
        {top.error ? (
          <p className="error">{top.error}</p>
        ) : !top.data ? (
          <Spinner />
        ) : !top.data.items.length ? (
          <p>{t("noData")}</p>
        ) : (
          top.data.items.map((row, index) => (
            <button
              className="ranking"
              key={row.remoteId}
              onClick={() => {
                setRemoteId(row.remoteId);
                setMetric(ranking);
                window.scrollTo(0, 0);
              }}
            >
              <small>{index + 1}</small>
              <span className="truncate">{row.remoteTitle || row.remoteId}</span>
              <small>{row.period}</small>
              <b>{row.value.toLocaleString(language)}</b>
              <ArrowRight size={16} />
            </button>
          ))
        )}
      </section>
    </div>
  );
}
