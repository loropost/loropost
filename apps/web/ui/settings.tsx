"use client";
import { FactorPanel, FactorInput, useFactorStatus } from "./factors";
import { Health } from "./monitoring";
import { useState } from "react";
import { Plus, Pause, Play } from "lucide-react";
import {
  useStudio,
  useAction,
  api,
  send,
  requestId,
  Group,
  ZoneSelect,
  LanguageSwitch,
} from "./common";
import { Activity, Sessions } from "./owner-access";
export function Settings() {
  const { brand, overview, t, language, setLanguage, notify, refresh, newBrand } = useStudio();
  const [tab, setTab] = useState<"brand" | "sessions" | "activity" | "monitoring">("brand");
  const [zone, setZone] = useState(brand.timezone);
  const { cloudRole } = useStudio();
  const security = useFactorStatus(!cloudRole);
  const { busy, run } = useAction();
  return (
    <div className="flow spacious">
      <div className="segmented fit wrap">
        {(["brand", "sessions", "monitoring", "activity"] as const).map((item) => (
          <button key={item} aria-pressed={tab === item} onClick={() => setTab(item)}>
            {t(item)}
          </button>
        ))}
      </div>
      {tab === "brand" ? (
        <div className="settings-grid">
          <form
            method="post"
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
              <i
                className={
                  !overview.workerOnline ? "offline" : overview.deliveryEnabled ? "online" : "paused"
                }
              />
              {t(
                !overview.workerOnline
                  ? "offline"
                  : overview.deliveryEnabled
                    ? "online"
                    : "deliveryOff",
              )}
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
          {cloudRole ? (
            <a className="card padded" href="/?cloud=team">
              {language === "es" ? "Mi cuenta, equipo y suscripción" : "Account, team and subscription"}
            </a>
          ) : (
            <>
              <PasswordForm needsFactor={security.status?.enabled} />
              <FactorPanel state={security} />
            </>
          )}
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
      ) : tab === "sessions" ? (
        <section className="card padded flow">
          <Sessions />
        </section>
      ) : (
        <Activity />
      )}
    </div>
  );
}
function PasswordForm({ needsFactor }: { needsFactor?: boolean }) {
  const { t, notify } = useStudio();
  const { run, busy } = useAction();
  return (
    <form
      method="post"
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
