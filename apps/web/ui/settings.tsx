"use client";
import { FactorPanel, FactorInput, useFactorStatus } from "./factors";
import { Health } from "./monitoring";
import { useState } from "react";
import { KeyRound, Copy, ShieldCheck, Plus, Pause, Play } from "lucide-react";
import {
  useStudio,
  useAction,
  useQuery,
  api,
  send,
  requestId,
  Modal,
  Group,
  ZoneSelect,
  LanguageSwitch,
  dateLabel,
  Spinner,
} from "./common";
type Grant = {
  id: string;
  label: string;
  kind: string;
  scopes: string[];
  audience: string;
  brandId: string;
  expiresAt: string;
};
type Audit = { id: string; label: string; action: string; outcome: string; createdAt: string };
export function Settings() {
  const { brand, brands, accounts, overview, t, language, setLanguage, notify, refresh, newBrand } =
    useStudio();
  const [tab, setTab] = useState<"brand" | "access" | "activity" | "monitoring">("brand");
  const [creating, setCreating] = useState(false),
    [limited, setLimited] = useState(false);
  const [zone, setZone] = useState(brand.timezone);
  const security = useFactorStatus();
  const [token, setToken] = useState("");
  const { busy, run } = useAction();
  const grants = useQuery<{ items: Grant[] }>("list_access", {}, tab === "access");
  const events = useQuery<{ items: Audit[] }>("get_audit", { limit: 50 }, tab === "activity");
  const close = () => {
    setCreating(false);
    setLimited(false);
    setToken("");
  };
  return (
    <div className="flow spacious">
      <div className="segmented fit wrap">
        {(["brand", "access", "monitoring", "activity"] as const).map((item) => (
          <button key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>
            {t(item)}
          </button>
        ))}
      </div>
      {tab === "brand" ? (
        <div className="settings-grid">
          <form
            key={brand.id}
            className="card padded flow"
            onSubmit={(event) => {
              event.preventDefault();
              const name = new FormData(event.currentTarget).get("name");
              void run(async () => {
                await api("update_brand", {
                  brandId: brand.id,
                  name,
                  timezone: zone,
                  requestId: requestId(),
                });
                notify(t("saved"));
                refresh();
              });
            }}
          >
            <div className="toolbar-row">
              <h2>{t("brand")}</h2>
              <button className="text-btn" type="button" onClick={newBrand}>
                <Plus size={16} />
                {t("newBrand")}
              </button>
            </div>
            <Group label={t("brandName")}>
              <input name="name" required maxLength={70} defaultValue={brand.name} />
            </Group>
            <ZoneSelect value={zone} change={setZone} t={t} />
            <div className="toolbar-row">
              <LanguageSwitch language={language} change={setLanguage} />
              <button className="primary" disabled={busy}>
                {t("save")}
              </button>
            </div>
          </form>
          <section className="card padded flow">
            <h2>{t("operations")}</h2>
            <div className="row">
              <i className={overview.workerOnline ? "online" : "offline"} />
              {t(overview.workerOnline ? "online" : "offline")}
            </div>
            <div>
              {t("queueAge")} · {overview.queueAgeSeconds}s
            </div>
            <p>{t("pauseWarning")}</p>
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (!confirm(t("pauseWarning"))) return;
                  await api("pause_workspace", { requestId: requestId(), paused: !overview.paused });
                  refresh();
                })
              }
            >
              {overview.paused ? <Play size={16} /> : <Pause size={16} />}
              {t(overview.paused ? "resumeAll" : "pauseAll")}
            </button>
          </section>
          <PasswordForm needsFactor={security.status?.enabled} />
          <FactorPanel state={security} />
          <section className="card padded flow">
            <h2>{t("exportBrand")}</h2>
            <p>{t("exportBrandHelp")}</p>
            <a href={"/api/export/" + brand.id} download className="secondary">
              {t("downloadBrand")}
            </a>
          </section>
        </div>
      ) : tab === "monitoring" ? (
        <Health />
      ) : tab === "access" ? (
        <section className="card padded flow">
          <div className="toolbar-row">
            <h2>{t("accessTitle")}</h2>
            <button className="primary" onClick={() => setCreating(true)}>
              <KeyRound size={16} />
              {t("newKey")}
            </button>
          </div>
          <p>{t("accessHelp")}</p>
          <div className="row wrap">
            <code>MCP · /mcp</code>
            <code>API · /api/v1</code>
          </div>
          {grants.error ? (
            <p className="error">{grants.error}</p>
          ) : !grants.data ? (
            <Spinner />
          ) : !grants.data.items.length ? (
            <p>{t("noKeys")}</p>
          ) : (
            grants.data.items.map((item) => (
              <div key={item.id} className="connection-row">
                <ShieldCheck size={18} />
                <div className="grow">
                  <b>{item.label}</b>
                  <small>
                    {brands.find((b) => b.id === item.brandId)?.name} · {item.audience.toUpperCase()} ·{" "}
                    {item.scopes.join(", ")}
                  </small>
                  <small>
                    {t("expires")} · {dateLabel(item.expiresAt, language, brand.timezone)}
                  </small>
                </div>
                <button
                  className="secondary danger"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (confirm(t("revokeConfirm"))) {
                        await api("revoke_access", { grantId: item.id, requestId: requestId() });
                        refresh();
                      }
                    })
                  }
                >
                  {t("revoke")}
                </button>
              </div>
            ))
          )}
        </section>
      ) : (
        <section className="card">
          <div className="section-head">
            <h2>{t("activity")}</h2>
          </div>
          {events.error ? (
            <p className="error">{events.error}</p>
          ) : !events.data ? (
            <Spinner />
          ) : (
            events.data.items.map((item) => (
              <div className="connection-row" key={item.id}>
                <div className="grow">
                  <b>{item.action}</b>
                  <small>
                    {item.label} · {item.outcome}
                  </small>
                </div>
                <small>{dateLabel(item.createdAt, language, brand.timezone)}</small>
              </div>
            ))
          )}
        </section>
      )}
      {creating && (
        <Modal title={t("newKey")} close={close}>
          {token ? (
            <div className="modal-body flow">
              <p className="notice">{t("copyOnce")}</p>
              <code className="secret">{token}</code>
              <div className="actions">
                <button
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await navigator.clipboard.writeText(token);
                      notify(t("copied"));
                    })
                  }
                >
                  <Copy size={16} />
                  {t("copy")}
                </button>
                <button className="primary" onClick={close}>
                  {t("done")}
                </button>
              </div>
            </div>
          ) : (
            <form
              className="modal-body flow"
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                void run(async () => {
                  if (!values.getAll("scopes").length) throw new Error("selectScope");
                  if (limited && !values.getAll("accountIds").length) throw new Error("chooseAccount");
                  const result = await api<{ token: string }>("create_access", {
                    brandId: brand.id,
                    label: values.get("label"),
                    audience: values.get("audience"),
                    days: Number(values.get("days")),
                    scopes: values.getAll("scopes"),
                    accountIds: limited ? values.getAll("accountIds") : undefined,
                  });
                  setToken(result.token);
                  refresh();
                });
              }}
            >
              <b>
                {t("brand")} · {brand.name}
              </b>
              <Group label={t("name")}>
                <input required name="label" placeholder="Studio MCP" maxLength={80} />
              </Group>
              <div className="row">
                <Group label={t("endpoint")}>
                  <select name="audience">
                    <option value="mcp">MCP</option>
                    <option value="api">API</option>
                  </select>
                </Group>
                <Group label={t("expires")}>
                  <select name="days" defaultValue="30">
                    {[1, 7, 30, 90, 365].map((value) => (
                      <option key={value} value={value}>
                        {value} {t("days")}
                      </option>
                    ))}
                  </select>
                </Group>
              </div>
              <div className="choice-stack">
                <b>{t("permissions")}</b>
                {["read", "analytics", "draft", "schedule", "publish"].map((scope) => (
                  <label key={scope} className="check">
                    <input
                      type="checkbox"
                      name="scopes"
                      value={scope}
                      defaultChecked={scope === "read"}
                    />
                    {t(scope === "draft" ? "draftPermission" : scope)}
                  </label>
                ))}
              </div>
              <Group label={t("accounts")}>
                <select
                  value={limited ? "limited" : "all"}
                  onChange={(event) => setLimited(event.target.value === "limited")}
                >
                  <option value="all">{t("allAccounts")}</option>
                  <option value="limited">{t("limitedAccounts")}</option>
                </select>
              </Group>
              {limited &&
                accounts.map((item) => (
                  <label className="check" key={item.id}>
                    <input type="checkbox" name="accountIds" value={item.id} />
                    {item.name}
                  </label>
                ))}
              <button disabled={busy} className="primary">
                {t("newKey")}
              </button>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
function PasswordForm({ needsFactor }: { needsFactor?: boolean }) {
  const { t, notify } = useStudio();
  const { run, busy } = useAction();
  return (
    <form
      className="card padded flow"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        void run(async () => {
          if (values.get("newPassword") !== values.get("repeatPassword"))
            throw new Error("passwordMismatch");
          await send("/api/session", {
            action: "change_password",
            currentPassword: values.get("currentPassword"),
            factor: values.get("factor") || undefined,
            newPassword: values.get("newPassword"),
          });
          form.reset();
          notify(t("passwordChanged"));
        });
      }}
    >
      <h2>{t("changePassword")}</h2>
      <p>{t("changePasswordHelp")}</p>
      {(["currentPassword", "newPassword", "repeatPassword"] as const).map((field) => (
        <Group key={field} label={t(field)}>
          <input
            required
            name={field}
            type="password"
            autoComplete={field === "currentPassword" ? "current-password" : "new-password"}
            minLength={12}
            maxLength={256}
          />
        </Group>
      ))}
      {needsFactor && <FactorInput />}
      <button className="secondary" disabled={busy || needsFactor === undefined}>
        {t("changePassword")}
      </button>
    </form>
  );
}
