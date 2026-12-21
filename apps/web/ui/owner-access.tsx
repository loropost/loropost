"use client";
import { useState, type ReactNode } from "react";
import { Monitor, ShieldCheck } from "lucide-react";
import { useStudio, useAction, useQuery, api, requestId, dateLabel, Spinner } from "./common";

type Grant = {
  id: string;
  label: string;
  scopes: string[];
  audience: string;
  brandId: string;
  expired: boolean;
  pending: number;
  accounts: string[] | null;
  expiresAt: string;
};
type Session = { id: string; current: boolean; createdAt: string; expiresAt: string };
type Audit = { id: string; label: string; action: string; outcome: string; createdAt: string };
const pageSize = 20;
function OwnerList<T>({
  operation,
  empty,
  item,
}: {
  operation: "list_access" | "list_sessions" | "get_audit";
  empty?: string;
  item: (entry: T) => ReactNode;
}) {
  const { t } = useStudio();
  const [offset, setOffset] = useState(0);
  const { data, error } = useQuery<{ items: T[]; hasMore: boolean }>(operation, {
    offset,
    limit: pageSize,
  });
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Spinner />;
  return (
    <>
      {data.items.length ? data.items.map(item) : empty ? <p className="padded">{t(empty)}</p> : null}
      {(offset > 0 || data.hasMore) && (
        <div className="actions padded">
          <button className="secondary" disabled={!offset} onClick={() => setOffset(offset - pageSize)}>
            {t("previous")}
          </button>
          <button
            className="secondary"
            disabled={!data.hasMore}
            onClick={() => setOffset(offset + pageSize)}
          >
            {t("next")}
          </button>
        </div>
      )}
    </>
  );
}
export function AccessList() {
  const { t, brands, language, brand, refresh, notify } = useStudio();
  const { run, busy } = useAction();
  return (
    <>
      <h3>{t("activeGrants")}</h3>
      <OwnerList<Grant>
        operation="list_access"
        empty="noKeys"
        item={(item) => (
          <div key={item.id} className="connection-row">
            <ShieldCheck size={18} />
            <div className="grow">
              <b>{item.label}</b>
              <small>
                {brands.find((b) => b.id === item.brandId)?.name} · {item.audience.toUpperCase()} ·{" "}
                {item.scopes.join(", ")}
              </small>
              <small>{item.accounts ? item.accounts.join(", ") : t("accessScopeAll")}</small>
              <small>
                {t(item.expired ? "grantExpired" : "expires")} ·{" "}
                {dateLabel(item.expiresAt, language, brand.timezone)}
              </small>
              {item.pending > 0 && (
                <small className="warning">
                  {t("pendingApprovals")} · {item.pending}
                </small>
              )}
            </div>
            <button
              className="secondary danger"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!confirm(t("revokeConfirm"))) return;
                  await api("revoke_access", { grantId: item.id, requestId: requestId() });
                  refresh();
                  notify(t("revokedAccess"));
                })
              }
            >
              {t("revoke")}
            </button>
          </div>
        )}
      />
    </>
  );
}
export function Sessions() {
  const { t, language, brand, refresh, notify } = useStudio();
  const { run, busy } = useAction();
  return (
    <>
      <h3>{t("otherSessions")}</h3>
      <p>{t("sessionNote")}</p>
      <OwnerList<Session>
        operation="list_sessions"
        item={(item) => (
          <div key={item.id} className="connection-row session-entry">
            <Monitor size={18} />
            <div className="grow">
              <b>
                {t(item.current ? "sessionCurrent" : "sessionStart")} ·{" "}
                {dateLabel(item.createdAt, language, brand.timezone, {
                  dateStyle: "medium",
                  timeStyle: "medium",
                })}
              </b>
              <small>
                {t("expires")} · {dateLabel(item.expiresAt, language, brand.timezone)} ·{" "}
                {brand.timezone}
              </small>
            </div>
            {!item.current && (
              <button
                disabled={busy}
                className="secondary danger"
                onClick={() =>
                  run(async () => {
                    if (!confirm(t("sessionEndConfirm"))) return;
                    await api("end_session", { grantId: item.id, requestId: requestId() });
                    refresh();
                    notify(t("sessionEnded"));
                  })
                }
              >
                {t("signOut")}
              </button>
            )}
          </div>
        )}
      />
    </>
  );
}
export function Activity() {
  const { brand, language, t } = useStudio();
  return (
    <section className="card">
      <div className="section-head">
        <h2>{t("activity")}</h2>
      </div>
      <OwnerList<Audit>
        operation="get_audit"
        empty="noActivity"
        item={(item) => (
          <div className="connection-row" key={item.id}>
            <div className="grow">
              <b>{item.action}</b>
              <small>
                {item.label} · {item.outcome}
              </small>
            </div>
            <small>{dateLabel(item.createdAt, language, brand.timezone)}</small>
          </div>
        )}
      />
    </section>
  );
}
