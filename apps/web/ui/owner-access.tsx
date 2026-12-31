"use client";
import { useState, type ReactNode } from "react";
import { Monitor, ShieldCheck, KeyRound, LogOut, CircleCheck, CircleAlert } from "lucide-react";
import { useStudio, useAction, useQuery, api, requestId, dateLabel, Spinner } from "./common";

export type Grant = {
  id: string;
  label: string;
  scopes: string[];
  kind: "token" | "oauth";
  audience: string;
  brandId: string;
  expired: boolean;
  pending: number;
  automations: number;
  accounts: string[] | null;
  expiresAt: string;
};
type Session = { id: string; current: boolean; createdAt: string; expiresAt: string };
type Audit = { id: string; label: string; action: string; outcome: string; createdAt: string };
const pageSize = 20;
export function useOwnerList<T>(
  operation: "list_access" | "list_sessions" | "get_audit",
  filters: { kind?: string; outcome?: string } = {},
) {
  const [offset, setOffset] = useState(0);
  const { data, error } = useQuery<{
    items: T[];
    hasMore: boolean;
    connected?: { brandId: string; client: string }[];
  }>(operation, { offset, limit: pageSize, ...filters });
  return { data, error, offset, setOffset };
}
type ListQuery<T> = ReturnType<typeof useOwnerList<T>>;
function OwnerList<T>({
  query,
  empty,
  item,
}: {
  query: ListQuery<T>;
  empty?: string;
  item: (entry: T) => ReactNode;
}) {
  const { t } = useStudio();
  const { data, error, offset, setOffset } = query;
  if (error) return <p className="error">{error}</p>;
  if (!data) return <Spinner />;
  return (
    <>
      {data.items.length ? (
        data.items.map(item)
      ) : empty ? (
        <p className="owner-empty">{t(empty)}</p>
      ) : null}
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
export function AccessList({ query }: { query: ListQuery<Grant> }) {
  const { t, brands, language, brand, refresh, notify } = useStudio();
  const { run, busy } = useAction();
  return (
    <>
      <h2>{t("activeGrants")}</h2>
      <OwnerList<Grant>
        query={query}
        empty="noKeys"
        item={(item) => (
          <div key={item.id} className="owner-entry">
            <span className="owner-symbol" aria-hidden="true">
              {item.kind === "oauth" ? <ShieldCheck size={18} /> : <KeyRound size={18} />}
            </span>
            <div className="grow">
              <b>{item.label}</b>{" "}
              <span className="access-kind">{item.kind === "oauth" ? "OAuth" : t("manualKey")}</span>
              <small>
                {brands.find((b) => b.id === item.brandId)?.name} · {item.audience.toUpperCase()} ·{" "}
                {item.scopes
                  .map((scope) => t(scope === "draft" ? "draftPermission" : scope))
                  .join(", ")}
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
              {item.automations > 0 && (
                <small className="warning">
                  {t("activeAutomations")} · {item.automations}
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
  const { t, language, brand, refresh, notify, cloudRole } = useStudio();
  const { run, busy } = useAction();
  const query = useOwnerList<Session>("list_sessions");
  return (
    <>
      <div className="toolbar-row">
        <h2>{t("otherSessions")}</h2>
        {query.data?.items.some((item) => !item.current) && (
          <button
            type="button"
            className="secondary danger"
            disabled={busy}
            onClick={() =>
              run(async () => {
                if (!confirm(t(cloudRole ? "endOthersCloudConfirm" : "endOthersConfirm"))) return;
                const { ended } = await api<{ ended: number }>("end_other_sessions", {
                  requestId: requestId(),
                });
                query.setOffset(0);
                refresh();
                notify(t("endedSessions") + " · " + ended.toLocaleString(language));
              })
            }
          >
            <LogOut size={15} />
            {t("endOthers")}
          </button>
        )}
      </div>
      <p>
        {cloudRole ? t("allBrowserSessions") + " " : ""}
        {t("sessionNote")}{" "}
        <a className="text-btn" href="#access">
          {t("manageAccess")}
        </a>
      </p>
      <OwnerList<Session>
        query={query}
        item={(item) => (
          <div key={item.id} className="owner-entry session-entry">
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
                    if (query.data?.items.length === 1 && query.offset)
                      query.setOffset(query.offset - pageSize);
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
  const [kind, setKind] = useState(""),
    [outcome, setOutcome] = useState("");
  const query = useOwnerList<Audit>("get_audit", {
    kind: kind || undefined,
    outcome: outcome || undefined,
  });
  return (
    <section className="card">
      <div className="section-head wrap">
        <h2>{t("activity")}</h2>
        <div className="filters">
          <select
            aria-label={t("auditSource")}
            value={kind}
            onChange={(event) => {
              query.setOffset(0);
              setKind(event.target.value);
            }}
          >
            <option value="">{t("allAccess")}</option>
            <option value="session">{t("otherSessions")}</option>
            <option value="token">{t("manualKey")}</option>
            <option value="oauth">OAuth</option>
          </select>
          <select
            aria-label={t("auditResult")}
            value={outcome}
            onChange={(event) => {
              query.setOffset(0);
              setOutcome(event.target.value);
            }}
          >
            <option value="">{t("allResults")}</option>
            <option value="success">{t("auditSuccess")}</option>
            <option value="error">{t("auditProblems")}</option>
          </select>
        </div>
      </div>
      <OwnerList<Audit>
        query={query}
        empty="noActivity"
        item={(item) => (
          <div className="owner-entry audit-entry" key={item.id}>
            {item.outcome === "success" ? (
              <CircleCheck size={18} className="audit-ok" aria-hidden />
            ) : (
              <CircleAlert size={18} className="danger" aria-hidden />
            )}
            <div className="grow">
              <b>{t(item.action)}</b>
              <small>
                {item.label && <>{item.label} · </>}
                {t(item.outcome === "success" ? "auditSuccess" : item.outcome)}
              </small>
            </div>
            <small>
              {dateLabel(item.createdAt, language, brand.timezone, {
                dateStyle: "medium",
                timeStyle: "medium",
              })}
            </small>
          </div>
        )}
      />
    </section>
  );
}
