"use client";
import { useId, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Eye,
  Heart,
  UsersRound,
  MessageCircle,
  Share2,
  Bookmark,
  Clock3,
  Play,
  ChartNoAxesColumn,
  Minus,
  Layers3,
} from "lucide-react";
import { dateLabel, NetworkIcon, useStudio } from "./common";
import { compact, day, shift, type Sample, type Series } from "./analytics-data";

const icons: Record<string, typeof Eye> = {
  followers: UsersRound,
  subscribers: UsersRound,
  views: Eye,
  daily_views: Eye,
  likes: Heart,
  comments: MessageCircle,
  shares: Share2,
  saves: Bookmark,
  watch_minutes: Clock3,
  average_duration: Clock3,
  engaged_views: Play,
  posts: Layers3,
  videos: Play,
};
export function MetricIcon({ metric }: { metric: string }) {
  const Icon = icons[metric] ?? ChartNoAxesColumn;
  return <Icon size={16} aria-hidden="true" />;
}

function group(points: Sample[]) {
  const parts: Sample[][] = [];
  for (const point of points) {
    const previous = parts.at(-1)?.at(-1);
    if (!previous || Date.parse(point.period) - Date.parse(previous.period) > day) parts.push([]);
    parts.at(-1)!.push(point);
  }
  return parts;
}
function scale(values: number[]) {
  const min = Math.min(...values),
    max = Math.max(...values);
  const padding = Math.max(1, (max - min) * 0.12);
  const low = Math.max(0, min - padding),
    high = max + padding;
  const step = Math.max(1, 10 ** Math.floor(Math.log10((high - low) / 4)));
  const bottom = Math.floor(low / step) * step;
  const tick = Math.ceil((high - bottom) / 4 / step) * step;
  return { bottom, tick, y: (value: number) => 100 - ((value - bottom) * 25) / tick };
}

function Curve({
  points,
  color,
  days,
  end,
  y,
  previous = false,
  mini = false,
  fill = true,
}: {
  points: Sample[];
  color: string;
  days: number;
  end: string;
  y: (v: number) => number;
  previous?: boolean;
  mini?: boolean;
  fill?: boolean;
}) {
  const id = useId();
  const x = (p: Sample) =>
    days === 1 ? 50 : 100 * (1 - (Date.parse(end) - Date.parse(p.period)) / day / (days - 1));
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor={color} stopOpacity={mini ? ".28" : ".2"} />
          <stop offset="1" stopColor={color} stopOpacity=".01" />
        </linearGradient>
      </defs>
      {group(points).map((part) => {
        const d = part.map((p, i) => (i ? "L" : "M") + x(p) + " " + y(p.value)).join(" ");
        return (
          <g key={part[0].period}>
            {part.length > 1 && (
              <>
                {fill && !previous && (
                  <path d={d + " V100 H" + x(part[0]) + " Z"} fill={"url(#" + id + ")"} />
                )}
                <path
                  d={d}
                  stroke={color}
                  opacity={previous ? 0.68 : 1}
                  strokeWidth={mini ? 1.8 : previous ? 1.8 : 2.5}
                  strokeDasharray={previous ? "5 5" : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  fill="none"
                />
              </>
            )}
          </g>
        );
      })}
    </>
  );
}

export function MetricCard({
  series,
  channel,
  active,
  choose,
  days,
  end,
  compare,
}: {
  series: Series;
  channel: boolean;
  active: boolean;
  choose: () => void;
  days: number;
  end: string;
  compare: boolean;
}) {
  const { language, t } = useStudio();
  const { metric, account, points, previous, color } = series;
  const last = points.at(-1),
    past = previous.at(-1);
  const delta =
    last && past && past.value > 0 && compare
      ? (100 * (last.value - past.value)) / past.value
      : undefined;
  const Direction = delta === 0 ? Minus : delta && delta > 0 ? ArrowUpRight : ArrowDownRight;
  const label = channel ? account.name : t(metric);
  const range = points.length ? scale(points.map((p) => p.value)) : undefined;
  return (
    <button
      className="ins-stat"
      aria-pressed={channel ? undefined : active}
      onClick={choose}
      style={{ "--tone": color } as React.CSSProperties}
      title={
        label +
        (last ? " · " + last.value.toLocaleString(language) + " · " + last.period : "") +
        (past ? " / " + past.value.toLocaleString(language) + " · " + past.period : "")
      }
    >
      <span className="ins-stat-title">
        {channel ? (
          <NetworkIcon network={account.network} size={22} />
        ) : (
          <span className="ins-glyph">
            <MetricIcon metric={metric} />
          </span>
        )}
        <span dir="auto" className="truncate">
          {label}
        </span>
        {channel ? <ArrowUpRight size={15} /> : active ? <Check size={16} /> : null}
      </span>
      <span className="ins-stat-number">
        <b>{last ? compact(last.value, language) : "—"}</b>
        {delta !== undefined && (
          <span
            className={"ins-delta " + (delta === 0 ? "even" : delta > 0 ? "gain" : "loss")}
            title={t("comparePrevious")}
          >
            <Direction size={13} />
            {Math.abs(delta).toLocaleString(language, { maximumFractionDigits: 1 })}%
          </span>
        )}
      </span>
      {channel && <small>{t(metric)}</small>}
      {range && points.length > 1 ? (
        <svg className="ins-spark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <Curve {...{ points, color, days, end, y: range.y }} mini />
        </svg>
      ) : (
        <small className="ins-baseline">
          {last
            ? dateLabel(last.period, language, "UTC", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })
            : t("noData")}
        </small>
      )}
    </button>
  );
}

function dateTicks(days: number) {
  const count = Math.min(days, 6);
  return Array.from({ length: count }, (_, i) =>
    days === 1 ? 0 : Math.round(((days - 1) * i) / (count - 1)),
  );
}
function Snapshot({ cards, channel, active }: { cards: Series[]; channel: boolean; active: string }) {
  const { t, language } = useStudio();
  const unit = cards.find((s) => s.metric === active && s.points.length)?.points[0].unit;
  const entries = cards.flatMap((s) => {
    const last = s.points.at(-1);
    return last && last.unit === unit ? [{ ...s, last }] : [];
  });
  const max = Math.max(1, ...entries.map(({ last }) => last.value));
  return (
    <div className="ins-snapshot">
      {entries.map(({ last, account, color, metric }) => (
        <div key={account.id + metric}>
          {channel ? (
            <NetworkIcon network={account.network} size={19} />
          ) : (
            <MetricIcon metric={metric} />
          )}
          <span className="truncate" dir="auto">
            {channel ? account.name : t(metric)}
          </span>
          <small>{dateLabel(last.period, language, "UTC", { day: "numeric", month: "short" })}</small>
          <b>{last.value.toLocaleString(language)}</b>
          <i>
            <span style={{ width: (100 * last.value) / max + "%", background: color }} />
          </i>
        </div>
      ))}
    </div>
  );
}

export function Trend({
  lines,
  cards,
  end: periodEnd,
  days: periodDays,
  compare,
  channel,
  active,
  keys,
  pick,
  detail,
  restricted,
}: {
  lines: Series[];
  cards: Series[];
  end: string;
  days: number;
  compare: boolean;
  channel: boolean;
  active: string;
  keys: string[];
  pick: (key: string) => void;
  detail: boolean;
  restricted: boolean;
}) {
  const { language, t } = useStudio();
  const [pointer, setPointer] = useState<number>();
  const [hidden, setHidden] = useState<string[]>([]);
  const shown = lines.filter((line) => !hidden.includes(line.account.id));
  const visible = shown.length ? shown : lines;
  const snapshot = !compare && lines.every((line) => line.points.length === 1);
  // Trim only the outer empty dates of a new connection. Keep interior gaps,
  // and align the full windows when showing the previous period.
  const bounds = lines.flatMap((line) => [line.points[0].period, line.points.at(-1)!.period]).sort();
  const end = compare ? periodEnd : bounds.at(-1)!;
  const days = compare ? periodDays : 1 + (Date.parse(end) - Date.parse(bounds[0])) / day;
  const tracks = visible.flatMap((line) => {
    const title = channel ? line.label : t(active);
    return [
      { title, points: line.points, color: line.color, previous: false, end },
      ...(compare && line.previous.length
        ? [
            {
              title: title + " · " + t("previousPeriod"),
              points: line.previous,
              color: line.color,
              previous: true,
              end: shift(end, -days),
            },
          ]
        : []),
    ];
  });
  const [bars, setBars] = useState(false);
  const showBars = !snapshot && bars && !compare && days <= 31;
  const { bottom, tick, y } = scale([
    ...(showBars ? [0] : []),
    ...tracks.flatMap((line) => line.points.map((p) => p.value)),
  ]);
  const labels = [0, 1, 2, 3, 4].map((i) => compact(bottom + tick * i, language));
  const exactTicks = new Set(labels).size !== labels.length;
  const index = pointer === undefined ? undefined : Math.min(pointer, days - 1);
  const at = (i: number) => (days === 1 ? 50 : (100 * i) / (days - 1));
  const x = (date: string, endDate: string) =>
    at(days - 1 - (Date.parse(endDate) - Date.parse(date)) / day);
  const dayLabel = (date: string) =>
    dateLabel(date, language, "UTC", { day: "numeric", month: "short" });
  const focus = tracks.map((line) => ({
    ...line,
    sample: line.points.find((p) => p.period === shift(line.end, (index ?? days - 1) + 1 - days)),
  }));
  const date = shift(end, (index ?? days - 1) + 1 - days);
  const gaps = visible.some((line) => group(line.points).length > 1);
  const latest = visible[0].points.at(-1)!;
  return (
    <section className="card ins-trend">
      <header className="ins-section">
        <h2>{t(snapshot ? "latestFigures" : "trend")}</h2>
        <div className="ins-chart-tools">
          <label className="ins-select">
            <select
              aria-label={t("metricsDetails")}
              value={active}
              onChange={(e) => pick(e.target.value)}
            >
              {keys.map((k) => (
                <option key={k} value={k}>
                  {t(k)}
                </option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
          {!snapshot && !compare && days <= 31 && (
            <button
              className="icon-btn framed"
              aria-pressed={bars}
              aria-label={t("barChart")}
              title={t("barChart")}
              onClick={() => setBars(!bars)}
            >
              <ChartNoAxesColumn size={17} />
            </button>
          )}
        </div>
      </header>
      {!snapshot && (
        <div className="ins-key">
          {lines.map((line) => {
            const off = !visible.includes(line);
            return (
              <button
                key={line.account.id}
                disabled={lines.length === 1}
                aria-pressed={!off}
                onClick={() => {
                  if (!off && visible.length === 1) setHidden([]);
                  else
                    setHidden(
                      off ? hidden.filter((h) => h !== line.account.id) : [...hidden, line.account.id],
                    );
                }}
              >
                <i style={{ background: line.color }} />
                <span className="truncate" dir="auto">
                  {channel ? line.label : t(active)}
                </span>
              </button>
            );
          })}
          {compare && tracks.some((l) => l.previous) && (
            <small>
              <i className="ins-dash" />
              {t("previousPeriod")}
            </small>
          )}
        </div>
      )}
      <div className="chart">
        {snapshot ? (
          <Snapshot {...{ cards, channel, active }} />
        ) : (
          <div
            className="ins-plot"
            role="slider"
            aria-label={t("trend") + " · " + t(active)}
            aria-valuemin={0}
            aria-valuemax={days - 1}
            aria-valuenow={index ?? days - 1}
            aria-valuetext={
              date + " " + focus.map((l) => l.title + " " + (l.sample?.value ?? "—")).join(", ")
            }
            tabIndex={0}
            onFocus={() => setPointer((prev) => prev ?? days - 1)}
            onBlur={() => setPointer(undefined)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setPointer(undefined);
              else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                setPointer(
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? days - 1
                      : Math.max(
                          0,
                          Math.min(days - 1, (index ?? days - 1) + (e.key === "ArrowLeft" ? -1 : 1)),
                        ),
                );
              }
            }}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setPointer(
                Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (days - 1)),
              );
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== "touch") setPointer(undefined);
            }}
          >
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="ins-gridline" style={{ bottom: i * 25 + "%" }}>
                <span>{exactTicks ? (bottom + tick * i).toLocaleString(language) : labels[i]}</span>
              </div>
            ))}
            {dateTicks(days).map((i) => (
              <small className="ins-date" key={i} style={{ left: at(i) + "%" }}>
                {dayLabel(shift(end, i - days + 1))}
              </small>
            ))}
            {tracks.map((line, n) => (
              <div className="ins-curve" key={n}>
                {!showBars && (
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                    <Curve {...line} days={days} y={y} fill={visible.length <= 4} />
                  </svg>
                )}
                {line.points.map((p) => {
                  const left = x(p.period, line.end),
                    top = y(p.value);
                  const isFocus = focus[n].sample === p && index !== undefined;
                  if (showBars) {
                    const width = Math.min(22, Math.max(1, 350 / days / tracks.length));
                    return (
                      <span
                        key={p.period}
                        className="ins-bar"
                        style={{
                          left: left + "%",
                          height: 100 - top + "%",
                          width,
                          marginLeft: width * (n - tracks.length / 2),
                          background: line.color,
                        }}
                      />
                    );
                  }
                  return (
                    <svg
                      key={p.period}
                      className={"ins-dot" + (isFocus ? " current" : "")}
                      style={{ left: left + "%", top: top + "%" }}
                      aria-hidden="true"
                      width="12"
                      height="12"
                    >
                      <circle
                        cx="6"
                        cy="6"
                        r={
                          isFocus
                            ? 5
                            : line.points.length === 1 || p === line.points.at(-1)
                              ? 3.8
                              : days < 14
                                ? 2.8
                                : 1.55
                        }
                        fill={line.color}
                        stroke={isFocus ? "var(--surface)" : "none"}
                        strokeWidth="2"
                      />
                    </svg>
                  );
                })}
              </div>
            ))}
            {index !== undefined && (
              <>
                <div className="ins-guide" style={{ left: at(index) + "%" }} />
                <div
                  className="ins-tooltip"
                  style={at(index) > 50 ? { right: 100 - at(index) + "%" } : { left: at(index) + "%" }}
                >
                  <strong>{dayLabel(date)}</strong>
                  {focus.map((line, i) => (
                    <div key={i}>
                      <i style={{ background: line.color }} />
                      <span>
                        {line.previous ? dayLabel(shift(date, -days)) + " · " : ""}
                        {line.title}
                      </span>
                      <b>{line.sample?.value.toLocaleString(language) ?? "—"}</b>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        {gaps && <p>{t("metricsGap")}</p>}
        {snapshot && periodDays > 1 && <p>{t("singlePoint")}</p>}
        {restricted && latest.timezone === "America/Los_Angeles" && <p>{t("dailyPacific")}</p>}
        <details>
          <summary>
            {t("observations")} · {latest.timezone} · {t(latest.unit)}
          </summary>
          <p>{t("snapshotsInfo")}</p>
          <div className="ins-raw">
            {visible.map((line) => (
              <div key={line.account.id}>
                <strong dir="auto">
                  {line.account.name} · {t(detail ? "postMetrics" : "accountMetrics")}
                </strong>
                {line.points.toReversed().map((p) => (
                  <div className="toolbar-row" key={p.period}>
                    <small>
                      {p.period} · {t("capturedAt")} {dateLabel(p.collectedAt, language, "UTC")} UTC
                    </small>
                    <b>{p.value.toLocaleString(language)}</b>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </details>
      </div>
    </section>
  );
}
