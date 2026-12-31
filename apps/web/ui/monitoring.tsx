"use client";
import { Activity, Database, RefreshCw, AlertTriangle } from "lucide-react";
import type { Monitoring } from "@loro/core/monitor";
import {
  dateLabel,
  deliveryNotice,
  useQuery,
  useStudio,
  networkLabels,
  NetworkIcon,
  Spinner,
} from "./common";

function bytes(size: number, locale: string) {
  const index = Math.max(0, Math.min(4, Math.floor(Math.log(Math.max(1, size)) / Math.log(1024))));
  return (
    new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(size / 1024 ** index) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][index]
  );
}
function Stats({ rows }: { rows: [string, string | number][] }) {
  const { t } = useStudio();
  return (
    <dl className="health-stats">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{t(name)}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Health() {
  const { t, language, brand, overview, inspect, refresh, cloudRole } = useStudio();
  const { data, error } = useQuery<Monitoring>("get_operations", { brandId: brand.id });
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Spinner />;
  // Avoid repeating the worker warning already shown in the brand banner.
  const notice =
    overview.paused || overview.deliveryEnabled
      ? deliveryNotice(
          { workerOnline: data.workers > 0, deliveryEnabled: data.enabled > 0 },
          !!cloudRole,
        )
      : null;
  const duration = (seconds: number | null) =>
    seconds === null
      ? "—"
      : new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(seconds) + " s";
  const dates = (value: string | null) => (value ? dateLabel(value, language, brand.timezone) : "—");
  return (
    <section className="flow spacious">
      <div className="toolbar-row">
        <div>
          <h2>{t("workspaceHealth")}</h2>
          <small>{t("workspaceAll")}</small>
        </div>
        <button className="secondary" onClick={refresh}>
          <RefreshCw size={15} />
          {t("refresh")}
        </button>
      </div>
      {notice && <p className="notice warning">{t(notice)}</p>}
      {overview.paused && <p className="notice warning">{t("pauseWarning")}</p>}
      <div className="settings-grid health-summary">
        <section className="card padded flow">
          <h3 className="row">
            <Activity size={19} />
            {t("operations")}
          </h3>
          <Stats
            rows={[
              ["workersRunning", data.workers],
              ["deliveryReady", data.enabled],
              ["latestHeartbeat", dates(data.latestHeartbeat)],
              ["pendingRevocations", data.pendingRevocations],
            ]}
          />
        </section>
        <section className="card padded flow">
          <h3 className="row">
            <Database size={19} />
            {t("objectStorage")}
          </h3>
          <Stats
            rows={[
              ["originalsReady", bytes(data.usedBytes, language)],
              [
                "reservedSpace",
                bytes(data.reservedBytes, language) +
                  (data.budgetBytes ? " / " + bytes(data.budgetBytes, language) : ""),
              ],
              ["pendingUploads", data.pending],
            ]}
          />
          {data.budgetBytes && (
            <progress
              aria-label={t("reservedSpace")}
              value={Math.min(data.reservedBytes, data.budgetBytes)}
              max={data.budgetBytes}
            />
          )}
          {data.monthlyStorageUSD !== null && (
            <>
              <Stats
                rows={[
                  [
                    "storageEstimate",
                    new Intl.NumberFormat(language, {
                      style: "currency",
                      currency: "USD",
                      maximumFractionDigits: 3,
                    }).format(data.monthlyStorageUSD),
                  ],
                ]}
              />
              <small>{t("storageEstimateHint")}</small>
            </>
          )}
        </section>
      </div>
      {data.nativeCount > 0 && (
        <section className="card padded flow">
          <h3 className="row">
            <AlertTriangle size={18} />
            {t("nativeList")} · {data.nativeCount}
          </h3>
          <p>{t("nativeHelp")}</p>
          {data.native.map((item) => (
            <div key={item.postId} className="toolbar-row wrap">
              <div>
                <b>
                  {item.brandName} · {item.account}
                </b>
                <small>
                  {dates(item.nativeAt)} · {brand.timezone} ·{" "}
                  {t(item.started ? "nativeStarted" : "nativeWaiting")}
                </small>
              </div>
              {item.brandId === brand.id && (
                <button className="secondary" onClick={() => inspect(item.postId)}>
                  {t("postDetail")}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      <div className="flow">
        <h2>
          {t("providerHealth")} · {brand.name}
        </h2>
        <p>{data.networks.length ? t("deliveryDay") : t("noMonitorData")}</p>
      </div>
      <div className="settings-grid">
        {data.networks.map((item) => (
          <section className="card padded flow provider-health" key={item.network}>
            <h3 className="row">
              <NetworkIcon network={item.network} />
              {networkLabels[item.network]}
            </h3>
            {!item.available && <p className="notice warning">{t("workerNoNetwork")}</p>}
            <Stats
              rows={[
                ["deliveryDone", item.completed],
                ["overdue", item.due],
                ["processing", item.processing],
                ["deliveryErrors", item.failed],
                ["manualReview", item.review],
                ["limitedCount", item.limited],
              ]}
            />
            <div>
              <h4>{t("startDelay")}</h4>
              <Stats
                rows={[
                  ["sampleCount", item.samples],
                  ["medianDelay", duration(item.medianSeconds)],
                  ["P95", duration(item.p95Seconds)],
                ]}
              />
            </div>
            <Stats
              rows={[
                ["lastSync", dates(item.lastSync)],
                ["syncProblems", item.syncErrors],
                ["needsReconnect", item.reconnect],
              ]}
            />
          </section>
        ))}
      </div>
    </section>
  );
}
