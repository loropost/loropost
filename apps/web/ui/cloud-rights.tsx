"use client";

import { useEffect, useState, type FormEvent } from "react";
import { planLabel } from "@loro/contracts/cloud";
import type { OpsStatus } from "@loro/core/cloud/operations";
import type { Receipt } from "@loro/core/cloud/rights";
import type { AccountOverview } from "@loro/core/cloud/workspaces";
import { send, translator, Spinner, Group, type Language } from "./common";
import { PolicyLinks } from "./policy";

function Copy({ receipt, es }: { receipt: Receipt; es: boolean }) {
  return (
    <section className="card padded flow">
      <h2>{es ? "Acuse de recibo" : "Receipt"}</h2>
      <p className="cloud-receipt">{receipt.text}</p>
      <button
        className="secondary fit"
        onClick={() => {
          const url = URL.createObjectURL(
            new Blob([receipt.text], { type: "text/plain;charset=utf-8" }),
          );
          const link = document.createElement("a");
          link.href = url;
          link.download = "loropost-" + receipt.reference + ".txt";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        }}
      >
        {es ? "Descargar justificante" : "Download receipt"}
      </button>
    </section>
  );
}
type Props = {
  language: Language;
  email: string;
  account: AccountOverview;
  withdraw: boolean;
  contact?: string;
};
export function CloudRights({ language, email, account, withdraw, contact }: Props) {
  const t = translator(language);
  const es = language === "es";
  const { current: space, brands } = account;
  const owner = space.role === "owner";
  const [ended, setEnded] = useState<number>();
  const [mode, setMode] = useState<"info" | "withdraw" | "close" | "code">(
    withdraw ? "withdraw" : "info",
  );
  const [receipt, setReceipt] = useState<Receipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const l = (en: string, spanish: string) => (es ? spanish : en);
  async function endOthers() {
    if (busy || !window.confirm(t("endOthersCloudConfirm"))) return;
    setBusy(true);
    setError("");
    setEnded(undefined);
    try {
      const result = await send<{ ended: number }>("/api/cloud/team", { action: "end_other_sessions" });
      setEnded(result.ended);
    } catch (e) {
      setError(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  }
  async function execute(action: string, event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (busy) return;
    const values = event ? Object.fromEntries(new FormData(event.currentTarget)) : {};
    setBusy(true);
    setError("");
    try {
      const result = await send<{ receipt?: Receipt; closed?: boolean }>("/api/cloud/rights", {
        action,
        workspaceId: space.workspaceId,
        locale: language,
        ...values,
        ...(action === "withdraw" ? { contractId: space.contractId, email } : {}),
      });
      if (result.receipt) setReceipt(result.receipt);
      if (result.closed) location.replace("/?closed=1");
      if (action === "request_closure") setMode("code");
    } catch (e) {
      setError(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {busy && <Spinner />}
      {receipt ? (
        <Copy receipt={receipt} es={es} />
      ) : (
        mode === "withdraw" && (
          <section className="card padded flow">
            <h2>{l("Withdraw from contract here", "Desistir del contrato aquí")}</h2>
            {space.contractId && owner ? (
              <form className="flow" onSubmit={(event) => void execute("withdraw", event)}>
                <p>
                  {l(
                    "I hereby withdraw from this LoroPost Cloud contract.",
                    "Comunico que desisto de este contrato de LoroPost Cloud.",
                  )}
                </p>
                <div>
                  <b>
                    {space.name} · {planLabel(space.plan, language)} ·{" "}
                    {space.cadence === "year" ? l("Yearly", "Anual") : l("Monthly", "Mensual")}
                  </b>
                  <p>
                    {l("Contract", "Contrato")} · {space.contractId}
                  </p>
                </div>
                <Group label={l("Full name", "Nombre y apellidos")}>
                  <input name="name" required maxLength={160} autoComplete="name" />
                </Group>
                <p>
                  {l(
                    "Your receipt will be sent by email to ",
                    "Recibirás el justificante por correo en ",
                  )}
                  <b>{email}</b>.
                </p>
                <div className="row wrap">
                  <button className="primary" disabled={busy}>
                    {l("Confirm withdrawal", "Confirmar desistimiento")}
                  </button>
                  <button className="secondary" type="button" onClick={() => setMode("info")}>
                    {l("Back", "Volver")}
                  </button>
                </div>
              </form>
            ) : (
              <p>
                {l(
                  "Select the workspace you purchased above, or contact support.",
                  "Selecciona arriba el espacio que contrataste o escribe a soporte.",
                )}{" "}
                {contact && <a href={"mailto:" + contact}>{contact}</a>}
              </p>
            )}
          </section>
        )
      )}
      <section className="card padded flow">
        <h2>{l("Your data", "Tus datos")}</h2>
        <PolicyLinks t={t} />
        <p>
          {l("Workspace reference", "Referencia del espacio")} · <code>{space.workspaceId}</code>
        </p>
        {owner && (
          <>
            <a href={"/api/export/workspace?workspaceId=" + space.workspaceId} download>
              {l("Download all brands (NDJSON)", "Descargar todas las marcas (NDJSON)")}
            </a>
            <small>
              {l(
                "Includes authored content and the media inventory. Download original files from the library before closing the workspace.",
                "Incluye contenido propio y el inventario de archivos. Descarga los originales desde la biblioteca antes de cerrar el espacio.",
              )}
            </small>
            {brands.map((brand) => (
              <a href={"/api/export/" + brand.id} key={brand.id} download>
                {t("downloadBrand")} · {brand.name}
              </a>
            ))}
            {space.contractId && mode === "info" && (
              <button className="secondary fit" onClick={() => setMode("withdraw")}>
                {l("Withdraw from contract here", "Desistir del contrato aquí")}
              </button>
            )}
          </>
        )}
      </section>
      <section className="card padded flow">
        <h2>{t("otherSessions")}</h2>
        <p>
          {l(
            "Sign out of all your workspaces on other devices. Your approved posts and API and MCP keys stay active.",
            "Cierra las sesiones de todos tus espacios en otros dispositivos. Tus publicaciones aprobadas y tus claves de API y MCP seguirán activas.",
          )}
        </p>
        <button
          type="button"
          className="secondary fit"
          disabled={busy}
          onClick={() => void endOthers()}
        >
          {t("endOthers")}
        </button>
        {ended !== undefined && (
          <p role="status">
            {t("endedSessions")} · {ended}
          </p>
        )}
      </section>
      {owner && space.status !== "internal" && (
        <section className="card padded flow">
          <h2>{l("Close workspace", "Cerrar espacio")}</h2>
          <p>
            {l(
              "Closing permanently deletes this workspace and its media for everyone. Posts already sent to a network, including scheduled posts, may remain there. Check each network first. Other LoroPost channels using the same Google account may need to reconnect.",
              "El cierre elimina este espacio y sus archivos para todo el equipo. Las publicaciones ya enviadas a una red, incluidas las programadas, pueden seguir en ella. Revisa antes cada red. Es posible que tengas que volver a conectar otros canales de LoroPost que usen la misma cuenta de Google.",
            )}
          </p>
          {space.hasCustomer && space.status !== "ended" && !space.cancelAtEnd ? (
            <a href="/?cloud=billing">{l("Cancel renewal first", "Cancela primero la renovación")}</a>
          ) : mode === "code" ? (
            <form className="flow" onSubmit={(event) => void execute("close", event)}>
              <Group
                label={
                  l("Type the workspace name", "Escribe el nombre del espacio") + " · " + space.name
                }
              >
                <input name="name" required maxLength={70} autoComplete="off" />
              </Group>
              <Group
                label={l(
                  "Eight-digit email code, valid for ten minutes",
                  "Código de ocho cifras enviado por correo, válido diez minutos",
                )}
              >
                <input
                  name="code"
                  required
                  inputMode="numeric"
                  pattern="[0-9]{8}"
                  autoComplete="one-time-code"
                />
              </Group>
              <div className="row wrap">
                <button className="secondary" type="button" onClick={() => setMode("info")}>
                  {l("Back", "Volver")}
                </button>
                <button className="danger" disabled={busy}>
                  {l("Permanently delete this workspace", "Eliminar este espacio definitivamente")}
                </button>
              </div>
            </form>
          ) : mode === "close" ? (
            <div className="row wrap">
              <button className="secondary" onClick={() => setMode("info")}>
                {l("Back", "Volver")}
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void execute("request_closure")}
              >
                {l("Send deletion code", "Enviar código de borrado")}
              </button>
            </div>
          ) : (
            <button className="secondary fit" onClick={() => setMode("close")}>
              {l("Request closure", "Solicitar cierre")}
            </button>
          )}
        </section>
      )}
    </>
  );
}

export function Operations({ language }: { language: Language }) {
  const es = language === "es";
  const t = translator(language);
  const [status, setStatus] = useState<OpsStatus>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [task, setTask] = useState<{ action: string; id?: string }>({ action: "suspend" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const l = (en: string, spanish: string) => (es ? spanish : en);
  useEffect(() => {
    const controller = new AbortController();
    void send<{ status: OpsStatus }>("/api/cloud/operations", { action: "status" }, controller.signal)
      .then((result) => setStatus(result.status))
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  async function act(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setError("");
    setBusy(true);
    setReceipt(undefined);
    try {
      const result = await send<{ status?: OpsStatus; receipt?: Receipt }>("/api/cloud/operations", {
        ...task,
        ...data,
      });
      if (result.status) setStatus(result.status);
      if (result.receipt) setReceipt(result.receipt);
      form.reset();
      setTask({ action: "suspend" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const labels: Record<string, string> = {
    active: l("Paid workspaces", "Espacios de pago"),
    trials: l("Active trials", "Pruebas activas"),
    overdue: l("Payment due", "Pagos pendientes"),
    unresolvedCheckouts: l("Expired checkouts awaiting confirmation", "Pagos vencidos sin confirmar"),
    closing: l("Closing", "En cierre"),
    delayedClosures: l("Closing for over 24 h", "En cierre desde hace más de 24 h"),
    suspended: l("Suspended", "En suspensión"),
    workers: l("Workers online", "Publicadores en línea"),
    waiting: l("Queued emails", "Correos en cola"),
    failedMail: l("Undelivered emails · 24 h", "Correos sin entregar · 24 h"),
    sent: l("Emails today (UTC)", "Correos de hoy (UTC)"),
    delayed: l("Overdue deliveries", "Envíos atrasados"),
    revocations: l("Pending revocations", "Revocaciones pendientes"),
    youtube: l("YouTube uploads · Pacific day", "Subidas a YouTube · día del Pacífico"),
    linkedin: l("LinkedIn posts · UTC day", "Publicaciones en LinkedIn · día UTC"),
    tiktok: l("TikTok creators · past 24 h", "Creadores de TikTok · últimas 24 h"),
    suspend: l("Suspend publishing and access", "Suspender publicación y acceso"),
    restore: l("Restore access", "Restablecer acceso"),
    view_withdrawal: l("View declaration", "Ver declaración"),
    resolve_withdrawal: l("Mark as handled", "Marcar como tramitado"),
  };
  return (
    <>
      {error && (
        <p className="error" role="alert">
          {t(error)}
        </p>
      )}
      {busy || (!status && !error) ? <Spinner /> : null}
      {status && (
        <>
          <section className="card padded flow">
            <div className="cloud-line">
              <h2>{l("Service status", "Estado del servicio")}</h2>
              <a href="/?cloud=operator">{l("Refresh", "Actualizar")}</a>
            </div>
            <p>
              {status.open
                ? l("Registration open", "Registro abierto")
                : l("Registration closed", "Registro cerrado")}{" "}
              · Stripe {status.billing} ·{" "}
              {status.networks.join(", ") || l("No public networks", "Sin redes públicas")}
            </p>
            <div className="cloud-stats">
              {Object.entries(status.summary).map(([key, value]) => (
                <div key={key}>
                  <small>{labels[key]}</small>
                  <b>{value}</b>
                </div>
              ))}
            </div>
          </section>
          <section className="card padded flow">
            <h2>{l("Publishing capacity", "Capacidad de publicación")}</h2>
            <p>
              {l(
                "LoroPost reservations and attempts against the configured limits. Check provider dashboards for actual allowances.",
                "Reservas e intentos de LoroPost frente a los límites configurados. Consulta la cuota real en el panel de cada red.",
              )}
            </p>
            <div className="cloud-stats">
              {status.capacity.map(({ network, used, max }) => (
                <div
                  key={network}
                  className={used >= max * 0.95 ? "critical" : used >= max * 0.8 ? "warning" : ""}
                >
                  <small>{labels[network]}</small>
                  <b>
                    {used.toLocaleString(language)} / {max.toLocaleString(language)}
                  </b>
                  <progress aria-label={labels[network]} value={Math.min(used, max)} max={max} />
                </div>
              ))}
            </div>
          </section>
          <section className="card padded flow">
            <h2>{l("Pending withdrawals", "Desistimientos pendientes")}</h2>
            {!status.withdrawals.length && <p>{l("Up to date", "Todo al día")}</p>}
            {status.withdrawals.map((item) => (
              <div key={item.id} className="cloud-line">
                <div>
                  {item.id} · {new Date(item.submittedAt).toLocaleString(language)}
                </div>
                <div className="row wrap">
                  {["view_withdrawal", "resolve_withdrawal"].map((action) => (
                    <button
                      className="secondary"
                      key={action}
                      disabled={!status.factor}
                      onClick={() => setTask({ action, id: item.id })}
                    >
                      {labels[action]}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <p>
              {l(
                "Handle the contract with the seller before marking the record. This control does not refund or charge anyone.",
                "Tramita el contrato con el vendedor antes de marcarlo. Este control no realiza cobros ni devoluciones.",
              )}
            </p>
          </section>
          {receipt && <Copy receipt={receipt} es={es} />}
          <section className="card padded flow">
            <h2>{l("Support actions", "Acciones de soporte")}</h2>
            {!status.factor ? (
              <p>{t("operator_factor_required")}</p>
            ) : (
              <form className="flow" key={task.action + task.id} onSubmit={act}>
                {task.id ? (
                  <div>
                    <strong>{labels[task.action]}</strong>
                    <p>{task.id}</p>
                    <button
                      className="secondary"
                      type="button"
                      onClick={() => setTask({ action: "suspend" })}
                    >
                      {l("Back", "Volver")}
                    </button>
                  </div>
                ) : (
                  <>
                    <Group label={l("Action", "Acción")}>
                      <select
                        value={task.action}
                        onChange={(event) => setTask({ action: event.target.value })}
                      >
                        <option value="suspend">{labels.suspend}</option>
                        <option value="restore">{labels.restore}</option>
                      </select>
                    </Group>
                    <Group label={l("Workspace reference", "Referencia del espacio")}>
                      <input required name="workspaceId" autoComplete="off" />
                    </Group>
                    <p>
                      {l(
                        "Suspending revokes machine access and requires queued posts to be reviewed. Billing continues.",
                        "La suspensión revoca el acceso automático y obliga a revisar las publicaciones en cola. La facturación continúa.",
                      )}
                    </p>
                  </>
                )}
                <Group
                  label={l("Operations authenticator code", "Código del autenticador de operaciones")}
                >
                  <input
                    name="code"
                    required
                    autoComplete="one-time-code"
                    inputMode="numeric"
                    pattern="[0-9]{6}"
                  />
                </Group>
                <button className="primary fit" disabled={busy}>
                  {labels[task.action]}
                </button>
              </form>
            )}
          </section>
        </>
      )}
    </>
  );
}
