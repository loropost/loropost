"use client";
import { useEffect, useRef, useState, useCallback } from "react";
import {
  Check,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  CloudCheck,
  Compass,
  Plus,
  RefreshCw,
  X,
  Info,
} from "lucide-react";
import type { Network } from "@loro/contracts/index";
import type { SetupReport, NetworkSetup } from "../../server/provider-setup";
import { NetworkIcon, networkLabels, send, useStudio, Spinner } from "../common";
import { guideContent } from "./networks";
import { IntroStep, ConsoleStep, CallbackStep, AuthorizeStep } from "./steps";
import { ServerStep } from "./server-step";
import { Outbound, useText } from "./controls";
import "./guides.css";

const endpoint = "/api/connect/guides";
type Props = {
  connect: (network: Network, liveBrandId?: string) => Promise<void>;
  busy: boolean;
  fallback: React.ReactNode;
};
type Bookmark = { network: Network; step: number };

export function ProviderGuides({ connect, busy, fallback }: Props) {
  const { language, brand, accounts, t, version, liveNetworks } = useStudio();
  const text = useText();
  const [report, setReport] = useState<SetupReport>();
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [selection, setSelection] = useState<Bookmark>();
  const [save, setSave] = useState<"saved" | "saving" | "error">("saved");
  const active = useRef<AbortController | null>(null);
  const queued = useRef(Promise.resolve());
  const latest = useRef<Bookmark | undefined>(undefined);
  const [checked, setChecked] = useState(false);
  const read = useCallback((manual = false) => {
    const controller = new AbortController();
    active.current?.abort();
    active.current = controller;
    setChecking(true);
    setChecked(false);
    void send<SetupReport>(endpoint, {}, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setReport(result);
        setUnavailable(false);
        if (manual) setChecked(true);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.code === "not_found" || error.code === "unauthorized" || error.code === "forbidden") {
          setReport(undefined);
          setSelection(undefined);
        }
        setUnavailable(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
  }, []);
  useEffect(() => {
    read();
    return () => active.current?.abort();
  }, [read, version]);
  function show(network: Network, step: number) {
    const next = { network, step };
    latest.current = next;
    setSelection(next);
    setChecked(false);
    setSave("saving");
    // Preserve the last bookmark even on a slow server and fast step changes.
    queued.current = queued.current.then(async () => {
      if (latest.current?.network === network && latest.current !== next) return;
      try {
        await send(endpoint, next);
        setReport((previous) =>
          !previous
            ? previous
            : {
                ...previous,
                items: previous.items.map((row) => (row.network === network ? { ...row, step } : row)),
              },
        );
        if (latest.current === next) setSave("saved");
      } catch {
        if (latest.current === next) setSave("error");
      }
    });
  }
  if (!report) {
    if (!unavailable)
      return (
        <div className="guide-loading">
          <Spinner />
          {text("Checking your installation…", "Comprobando la instalación…")}
        </div>
      );
    return (
      <>
        <div className="guide-hint caution" role="alert">
          <Info size={18} />
          <p>
            {text(
              "Setup guides are unavailable. Reload or check the server.",
              "No se han podido cargar las guías. Recarga o revisa el servidor.",
            )}
          </p>
          <button className="text-btn" onClick={() => read(true)}>
            {t("retry")}
          </button>
        </div>
        {fallback}
      </>
    );
  }
  const selected = report.items.find((value) => value.network === selection?.network);
  return (
    <>
      <section className="guide-shelf" aria-labelledby="guide-title">
        <div className="guide-heading">
          <div>
            <h2 id="guide-title">
              <Compass size={21} />
              {text("Setup guides", "Guías de configuración")}
            </h2>
            <p>
              {brand.simulated
                ? text(
                    "Set up real channels here without changing your demo. Your progress is saved per network.",
                    "Configura las redes reales sin cambiar tu demo. El avance se guarda por separado en cada red.",
                  )
                : text(
                    "Set up each app once, then authorize the accounts for this brand.",
                    "Configura cada aplicación una vez y luego autoriza las cuentas de esta marca.",
                  )}
            </p>
          </div>
          <button className="secondary" type="button" disabled={checking} onClick={() => read(true)}>
            <RefreshCw className={checking ? "guide-spin" : ""} size={15} />
            {text("Check setup", "Comprobar estado")}
          </button>
        </div>
        {!selection && (unavailable || checked) && (
          <p role="status" className="guide-feedback">
            {unavailable
              ? text("Couldn’t refresh the checks.", "No se ha podido actualizar la comprobación.")
              : text(
                  "Server status refreshed. No accounts were changed.",
                  "Estado actualizado. No se ha modificado ninguna cuenta.",
                )}
          </p>
        )}
        <div className="connection-grid guided-networks">
          {report.items.map((item) => {
            const { network, step, authorizedCount } = item;
            const name = networkLabels[network];
            const content = guideContent(network, language, report.directPost, item.unified);
            const linked = authorizedCount > 0,
              ready = item.canAuthorize,
              configured = linked || ready || item.needsConsent;
            const needsReconnect = item.reconnectCount > 0;
            const status = needsReconnect
              ? text("Review", "Revisar")
              : item.needsConsent
                ? text("Review terms", "Revisar políticas")
                : !ready && linked
                  ? text("Check setup", "Revisar")
                  : linked
                    ? text("Linked", "Vinculada")
                    : ready
                      ? text("Ready", "Lista")
                      : step
                        ? text("Step ", "Paso ") + step + "/5"
                        : text("Not started", "Sin empezar");
            const action = configured
              ? text("Review guide", "Ver guía")
              : step
                ? text("Continue guide", "Continuar guía")
                : text("Start guide", "Empezar guía");
            const open = () => show(network, step || (configured ? 5 : 1));
            const canConnect =
              !brand.simulated && liveNetworks.includes(network) && (ready || item.needsConsent);
            const current = accounts.filter((a) => a.network === network).length;
            return (
              <article className={"card guide-tile tone-" + network} aria-label={name} key={network}>
                <div className="guide-tile-top">
                  <NetworkIcon network={network} size={42} />
                  <span
                    className={
                      "guide-badge " +
                      (needsReconnect || (!ready && linked)
                        ? "warn"
                        : configured
                          ? "ready"
                          : step
                            ? "started"
                            : "")
                    }
                  >
                    {configured && ready && !needsReconnect && <Check size={13} />}
                    {status}
                  </span>
                </div>
                <div className="guide-name">
                  <h3>{name}</h3>
                  <p>{content.label}</p>
                </div>
                <div className="guide-meter" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map((i) => (
                    <i key={i} className={i <= (linked ? 5 : ready ? 4 : step) ? "filled" : ""} />
                  ))}
                </div>
                {canConnect ? (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => connect(network)}
                    disabled={busy}
                    aria-label={
                      (item.needsConsent
                        ? text("Review policies", "Revisar políticas")
                        : t("connect")) +
                      " · " +
                      name
                    }
                  >
                    <ArrowUpRight size={16} />
                    {item.needsConsent ? text("Review policies", "Revisar políticas") : t("connect")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="secondary main-guide"
                    onClick={open}
                    aria-label={action + " · " + name}
                  >
                    {action}
                    <ArrowRight size={16} />
                  </button>
                )}
                {canConnect ? (
                  <button className="text-btn tile-link" onClick={open} type="button">
                    <BookOpen size={15} />
                    {action}
                  </button>
                ) : brand.simulated ? (
                  <button
                    type="button"
                    className="text-btn tile-link"
                    disabled={busy}
                    onClick={() => connect(network)}
                    aria-label={text("Add simulated account", "Añadir simulada") + " · " + name}
                  >
                    <Plus size={15} />
                    {text("Add demo account", "Añadir simulada")}
                  </button>
                ) : current > 0 ? (
                  <small>
                    {text("On this brand", "En esta marca")} · {current}
                  </small>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>
      {selected && selection && (
        <Tour
          key={selected.network}
          start={connect}
          report={report}
          item={selected}
          step={selection.step}
          go={(step) => show(selected.network, step)}
          close={() => setSelection(undefined)}
          save={save}
          checking={checking}
          recheck={() => read(true)}
          checked={checked}
          unavailable={unavailable}
        />
      )}
    </>
  );
}

type TourProps = {
  start: Props["connect"];
  report: SetupReport;
  item: NetworkSetup;
  step: number;
  go: (step: number) => void;
  close: () => void;
  save: "saved" | "saving" | "error";
  checking: boolean;
  recheck: () => void;
  checked: boolean;
  unavailable: boolean;
};

function Tour({
  start,
  report,
  item,
  step,
  go,
  close,
  save,
  checking,
  recheck,
  checked,
  unavailable,
}: TourProps) {
  const { language, t } = useStudio();
  const text = useText();
  const name = networkLabels[item.network];
  const content = guideContent(item.network, language, report.directPost, item.unified);
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [connecting, setConnecting] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    body.current?.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
    setError("");
  }, [step]);
  useEffect(() => {
    const node = body.current!;
    const update = () => setHasMore(node.scrollTop + node.clientHeight + 3 < node.scrollHeight);
    const observer = new ResizeObserver(update);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    node.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      node.removeEventListener("scroll", update);
    };
  }, [step]);
  const labels = [
    text("Before you start", "Antes de empezar"),
    text("Developer app", "Aplicación"),
    text("URLs & permissions", "URL y permisos"),
    text("Server", "Servidor"),
    text("Authorization", "Autorización"),
  ];
  const titles = [
    text("Set up ", "Prepara ") + name,
    text("Open the developer console", "Abre la consola de desarrollo"),
    text("Register your URLs", "Registra las direcciones"),
    text("Add your credentials", "Guarda las credenciales"),
    text("Authorize an account", "Autoriza una cuenta"),
  ];
  const names = [
    text("Create the app", "Crear la aplicación"),
    text("See URLs", "Ver direcciones"),
    text("Configure server", "Configurar servidor"),
    text("Review connection", "Revisar conexión"),
  ];
  const props = { item, report, content };
  async function connect(brandId: string) {
    if (lock.current || unavailable) return;
    setError("");
    setConnecting(true);
    lock.current = true;
    try {
      await send(endpoint, { network: item.network, step: 5 });
      await start(item.network, brandId);
    } catch (error) {
      setError(t(error instanceof Error ? error.message : "connectFailed"));
    } finally {
      setConnecting(false);
      lock.current = false;
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-label={text("Setup guide for ", "Guía de ") + name}
      className={"network-tour tone-" + item.network}
      onCancel={(event) => {
        event.preventDefault();
        if (!connecting) close();
      }}
    >
      <div className="guide-layout">
        <aside className="guide-rail">
          <span aria-hidden="true" className="guide-foliage" />
          <div className="guide-provider">
            <NetworkIcon network={item.network} size={41} />
            <div>
              <small>{text("Setup guide", "Guía de configuración")}</small>
              <h2>{name}</h2>
            </div>
          </div>
          <nav aria-label={text("Setup steps", "Pasos de configuración")}>
            {labels.map((label, i) => (
              <button
                type="button"
                key={i}
                disabled={connecting}
                className={i + 1 < step ? "past" : ""}
                aria-current={i + 1 === step ? "step" : undefined}
                aria-label={i + 1 + ". " + label}
                onClick={() => go(i + 1)}
              >
                <span>{i + 1}</span>
                <b>{label}</b>
                {i + 1 === step && <ChevronRight size={15} />}
              </button>
            ))}
          </nav>
          <div className="guide-resource">
            <BookOpen size={18} />
            <Outbound href={content.docs}>{text("Official guide", "Guía oficial")}</Outbound>
          </div>
        </aside>
        <div className="guide-main">
          <div className="guide-title">
            <div>
              <span className="guide-count">
                {text("Step ", "Paso ") + step + text(" of 5", " de 5")}
              </span>
              <h2 tabIndex={-1} ref={heading}>
                {titles[step - 1]}
              </h2>
            </div>
            <button
              type="button"
              className="icon-btn framed"
              onClick={close}
              disabled={connecting}
              aria-label={t("close")}
            >
              <X size={19} />
            </button>
          </div>
          <div className="guide-scroll" ref={body}>
            {step === 1 && <IntroStep {...props} />}
            {step === 2 && <ConsoleStep content={content} />}
            {step === 3 && <CallbackStep {...props} />}
            {step === 4 && <ServerStep {...props} busy={checking} recheck={recheck} />}
            {step === 5 && (
              <AuthorizeStep
                {...props}
                go={go}
                busy={connecting || unavailable}
                connect={connect}
                checking={checking}
                recheck={recheck}
              />
            )}
            <div className="guide-mobile-link">
              <Outbound href={content.docs}>{text("Official guide", "Guía oficial")}</Outbound>
            </div>
          </div>
          {(unavailable || error || checked) && (
            <p className="guide-message" role="status">
              {unavailable ? (
                <>
                  {text("Refresh failed.", "No se ha podido actualizar.")}{" "}
                  <button type="button" className="text-btn" onClick={recheck}>
                    {t("retry")}
                  </button>
                </>
              ) : (
                error || (
                  <>
                    <CheckCircle2 size={16} />
                    {text("Server status updated", "Estado del servidor actualizado")}
                  </>
                )
              )}
            </p>
          )}
          <footer className="guide-footer">
            {step > 1 && (
              <button
                type="button"
                className="secondary guide-back"
                disabled={connecting}
                onClick={() => go(step - 1)}
                aria-label={text("Back", "Anterior")}
              >
                <ArrowLeft size={16} />
                <span>{text("Back", "Anterior")}</span>
              </button>
            )}
            <span className="guide-saved" role="status">
              {save === "error" ? (
                <button type="button" className="text-btn" onClick={() => go(step)}>
                  {text("Save again", "Reintentar guardado")}
                </button>
              ) : save === "saving" ? (
                text("Saving…", "Guardando…")
              ) : (
                <>
                  <CloudCheck size={16} />
                  {text("Saved", "Guardado")}
                </>
              )}
            </span>
            {hasMore && (
              <button
                type="button"
                className="text-btn guide-more"
                aria-label={text("Show more in this step", "Ver más de este paso")}
                onClick={() => {
                  const node = body.current!;
                  node.scrollBy({
                    top: Math.max(80, node.clientHeight - 56),
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "instant"
                      : "smooth",
                  });
                }}
              >
                <span>{text("More", "Más")}</span>
                <ArrowDown size={16} />
              </button>
            )}
            {step < 5 ? (
              <button type="button" className="primary" onClick={() => go(step + 1)}>
                {names[step - 1]}
                <ArrowRight size={16} />
              </button>
            ) : (
              <button type="button" className="secondary" disabled={connecting} onClick={close}>
                {text("Close guide", "Cerrar guía")}
              </button>
            )}
          </footer>
        </div>
      </div>
    </dialog>
  );
}
