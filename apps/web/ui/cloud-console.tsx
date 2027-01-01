"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, CreditCard, LogOut, Users, X, Settings2, ShieldCheck } from "lucide-react";
import {
  gigabyte,
  limitsFor,
  trialDescription,
  planLabel,
  planNames,
  plans,
  amount,
  roles,
  type Plan,
  type Cadence,
} from "@loro/contracts/cloud";
import type { CloudState } from "./cloud-login";
import { send, translator, LanguageSwitch, Logo, Spinner, Group, type Language } from "./common";
import { ThemeSwitch } from "./theme";
import { PolicyLinks } from "./policy";
import { CloudRights, Operations } from "./cloud-rights";

type Props = {
  cloud: CloudState;
  language: Language;
  change: (locale: Language) => void;
  source: string;
  email: string;
};
type Action = (
  path: string,
  data: unknown,
  next?: (value: { url?: string; recovery?: boolean }) => void,
) => Promise<void>;
function Confirm({
  close,
  title,
  children,
  label,
}: {
  close: () => void;
  title: string;
  children: ReactNode;
  label: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className="cloud-confirm"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="modal-head">
        <h2>{title}</h2>
        <button className="icon-btn" type="button" aria-label={label} onClick={close}>
          <X size={20} />
        </button>
      </div>
      <div className="flow padded">{children}</div>
    </dialog>
  );
}
function PricePicker({
  cloud,
  language,
  sendAction,
  busy,
  error,
}: {
  cloud: CloudState;
  language: Language;
  sendAction: Action;
  busy: boolean;
  error: string;
}) {
  const es = language === "es";
  const t = translator(language);
  const [period, setPeriod] = useState<Cadence>("month");
  const [picked, setPicked] = useState<Plan>();
  const [recovery, setRecovery] = useState(cloud.recovery);
  const [useDiscount, setUseDiscount] = useState(false);
  const [showOffer, setShowOffer] = useState(cloud.recovery);
  const [checkout, setCheckout] = useState(cloud.pendingCheckout);
  const trial = cloud.eligible && !useDiscount;
  const label = period === "year" ? (es ? "año" : "year") : es ? "mes" : "month";
  function close() {
    if (!picked || busy) return;
    setPicked(undefined);
    if (!cloud.eligible || useDiscount || recovery || !cloud.billing) return;
    void sendAction("billing", { action: "dismiss", plan: picked, cadence: period }, (result) => {
      setRecovery(!!result.recovery);
      setShowOffer(!!result.recovery);
    });
  }
  const current = picked && plans[picked];
  const confirm = () =>
    void sendAction("billing", {
      action: "checkout",
      plan: picked,
      cadence: period,
      offer: useDiscount ? "recovery" : trial ? "trial" : "standard",
      locale: language,
    });
  if (cloud.pendingElsewhere)
    return (
      <section className="card padded flow">
        <p>
          {es
            ? "Hay un pago en curso en otro espacio. Cambia a ese espacio para retomarlo o cerrarlo."
            : "A checkout is open in another workspace. Switch to that workspace to resume or close it."}
        </p>
        <a className="secondary fit" href="/?cloud=team">
          {es ? "Cambiar de espacio" : "Switch workspace"}
        </a>
      </section>
    );
  if (checkout)
    return (
      <section className="card padded flow">
        <h2>{es ? "Pago pendiente" : "Pending checkout"}</h2>
        {checkout.plan && checkout.cadence && (
          <p>
            {planLabel(checkout.plan, language)} ·{" "}
            {checkout.cadence === "year" ? (es ? "Anual" : "Yearly") : es ? "Mensual" : "Monthly"}
            {checkout.offer === "recovery"
              ? es
                ? " · 80 % de descuento el primer mes"
                : " · 80% off the first month"
              : checkout.offer === "trial"
                ? es
                  ? " · 3 días de prueba"
                  : " · 3-day trial"
                : ""}
          </p>
        )}
        {checkout.unconfirmed ? (
          <div className="flow">
            <p>
              {es
                ? "Stripe aún no ha confirmado esta solicitud. Si ya has pagado, comprueba el estado antes de continuar."
                : "Stripe has not confirmed this request yet. If you already paid, check the status before continuing."}
            </p>
            {checkout.resumable && cloud.billing ? (
              <p>
                {es
                  ? "Retomar el pago recupera la misma solicitud."
                  : "Resuming uses the same checkout request."}
              </p>
            ) : (
              <p>
                {es
                  ? "Si sigue pendiente, contacta con soporte e indica esta referencia."
                  : "If it stays pending, contact support with this reference."}{" "}
                <code style={{ overflowWrap: "anywhere" }}>{checkout.id}</code>
                {cloud.contact && (
                  <>
                    {" "}
                    · <a href={"mailto:" + cloud.contact}>{cloud.contact}</a>
                  </>
                )}
              </p>
            )}
          </div>
        ) : (
          <p>
            {es
              ? "Cierra el pago pendiente antes de elegir otro plan. Si ya has pagado, comprueba el estado."
              : "Close this checkout before choosing a different plan. If you already paid, check its status."}
          </p>
        )}
        <div className="row wrap">
          {checkout.resumable && cloud.billing && (
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void sendAction("billing", {
                  action: "checkout",
                  checkoutId: checkout.id,
                  offer: checkout.offer,
                  plan: checkout.plan,
                  cadence: checkout.cadence,
                  locale: language,
                })
              }
            >
              {es ? "Retomar el pago" : "Resume checkout"}
            </button>
          )}
          {!checkout.unconfirmed && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() =>
                void sendAction(
                  "billing",
                  {
                    action: "dismiss",
                    checkoutId: checkout.id,
                    plan: checkout.plan ?? "creator",
                    cadence: checkout.cadence ?? "month",
                  },
                  (response) => {
                    setCheckout(undefined);
                    setRecovery(!!response.recovery);
                    setShowOffer(!!response.recovery);
                  },
                )
              }
            >
              {es ? "Cerrar el pago pendiente" : "Close pending checkout"}
            </button>
          )}
          <a className="secondary fit" href="/?cloud=billing">
            {es ? "Comprobar el estado" : "Check status"}
          </a>
        </div>
      </section>
    );
  return (
    <section className="flow cloud-pricing">
      <div className="cloud-line">
        <div>
          <h2>{es ? "Elige un plan para este espacio" : "Choose a plan for this workspace"}</h2>
          <p>
            {trial
              ? es
                ? "Prueba 3 días con un método de pago. Cancela antes del primer cobro."
                : "Try 3 days with a payment method. Cancel before the first payment."
              : es
                ? "Elige cuánto necesitas para tu equipo."
                : "Choose the capacity your team needs."}
          </p>
        </div>
        <div className="segmented fit">
          {(["month", "year"] as const).map((value) => (
            <button
              key={value}
              aria-pressed={value === period}
              onClick={() => {
                setPeriod(value);
                if (value === "year") setUseDiscount(false);
              }}
            >
              {value === "year"
                ? es
                  ? "Anual · 2 meses gratis"
                  : "Yearly · 2 months free"
                : es
                  ? "Mensual"
                  : "Monthly"}
            </button>
          ))}
        </div>
      </div>
      {trial && <p>{trialDescription(language)}</p>}
      {recovery && !showOffer && cloud.billing && (
        <button className="text-btn fit" onClick={() => setShowOffer(true)}>
          {es ? "Ver descuento del primer mes" : "View first-month discount"}
        </button>
      )}
      {cloud.billing && (recovery || useDiscount) && showOffer && (
        <div className="cloud-offer card padded flow">
          <h3>{es ? "80 % de descuento el primer mes" : "80% off your first month"}</h3>
          <p>
            {es
              ? "Puedes sustituir la prueba por un primer mes con descuento. Se cobra hoy y se renueva al precio mensual completo. Solo una vez."
              : "Replace the trial with a discounted first month. Pay today and renew at the full monthly price. One use only."}
          </p>
          <div className="row wrap">
            <button
              className="primary"
              aria-pressed={useDiscount}
              onClick={() => {
                setPeriod("month");
                setUseDiscount(true);
              }}
            >
              {useDiscount ? <Check size={16} /> : null}
              {es ? "Usar el descuento" : "Use discount"}
            </button>
            <button
              className="secondary"
              onClick={() => {
                setUseDiscount(false);
                setShowOffer(false);
              }}
            >
              {es ? "Mantener los 3 días" : "Keep the 3 days"}
            </button>
          </div>
        </div>
      )}
      <div className="cloud-grid">
        {planNames.map((key) => {
          const plan = plans[key];
          const lines = es
            ? [
                `${plan.brands} marcas`,
                `${plan.accounts} perfiles sociales`,
                `${plan.members} personas`,
                `${plan.storage} GB de biblioteca`,
                `${plan.sends.toLocaleString("es-ES")} envíos al mes`,
                `${plan.transfer} GB de uso mensual`,
              ]
            : [
                `${plan.brands} brands`,
                `${plan.accounts} social profiles`,
                `${plan.members} people`,
                `${plan.storage} GB library`,
                `${plan.sends.toLocaleString("en")} monthly deliveries`,
                `${plan.transfer} GB monthly usage`,
              ];
          return (
            <article className="card padded flow" key={key}>
              <h3>{planLabel(key, language)}</h3>
              <div>
                <b className="cloud-price">
                  {amount(useDiscount ? plan.month / 5 : plan[period], language)}
                </b>{" "}
                {useDiscount ? (es ? "hoy" : "today") : "/ " + label}
                <p>
                  {useDiscount
                    ? (es ? "Después " : "Then ") +
                      amount(plan.month, language) +
                      (es ? "/mes" : "/month")
                    : period === "year"
                      ? (es ? "Equivale a " : "Equivalent to ") +
                        amount(Math.round(plan.year / 12), language) +
                        (es ? "/mes" : "/month")
                      : es
                        ? "Facturación mensual"
                        : "Billed monthly"}
                </p>
              </div>
              <ul>
                {lines.map((line) => (
                  <li key={line}>
                    <Check size={15} />
                    {line}
                  </li>
                ))}
              </ul>
              <button
                className="primary"
                disabled={busy || !cloud.billing}
                onClick={() => setPicked(key)}
              >
                {es ? "Elegir " : "Choose "}
                {planLabel(key, language)}
              </button>
            </article>
          );
        })}
      </div>
      {!cloud.billing && (
        <p role="status">
          {es
            ? "El pago estará disponible cuando se abra el servicio."
            : "Checkout will be available when the service opens."}
        </p>
      )}
      <p>
        {es
          ? "Una publicación para tres perfiles cuenta como tres envíos. El uso suma la subida y los archivos enviados a cada destino. Las redes aplican sus propios límites."
          : "One post for three profiles counts as three deliveries. Usage includes uploads and files sent to each destination. Network limits also apply."}
      </p>
      {picked && current && (
        <Confirm close={close} label={t("close")} title={planLabel(picked, language)}>
          <strong className="cloud-price">
            {amount(current[period], language)} / {label}
          </strong>
          <p>
            {trial
              ? es
                ? "Hoy no se cobra nada. La primera cuota se cobrará al terminar los 3 días de prueba. Te avisaremos 24 horas antes."
                : "Nothing due today. Your first payment is due after the 3-day trial. We’ll remind you 24 hours before it ends."
              : useDiscount
                ? (es ? "Paga hoy " : "Pay ") +
                  amount(current.month / 5, language) +
                  (es
                    ? ". El siguiente mes se renueva al precio completo."
                    : " today. Next month renews at full price.")
                : es
                  ? "La primera cuota se cobra hoy."
                  : "Your first payment is due today."}
          </p>
          {trial && <p>{trialDescription(language)}</p>}
          <p>
            {es
              ? "Renovación automática. Cancela en Suscripción. Stripe mostrará la moneda y el importe finales antes de confirmar."
              : "Auto-renewing. Cancel under Subscription. Stripe shows the final currency and amount before confirmation."}
          </p>
          <PolicyLinks t={t} />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button className="primary big" disabled={busy} onClick={confirm}>
            <CreditCard size={17} />
            {es ? "Continuar en Stripe" : "Continue to Stripe"}
          </button>
        </Confirm>
      )}
    </section>
  );
}
export function CloudConsole({ cloud, language, change, email, source }: Props) {
  const t = translator(language);
  const es = language === "es";
  const { account, view } = cloud;
  const { current: space, spaces, usage, invitations, members, brands } = account!;
  const owner = space.role === "owner";
  const [tab, setTab] = useState(
    view === "withdraw"
      ? "privacy"
      : view === "team" || view === "privacy" || (view === "operator" && account?.operator)
        ? view
        : !owner
          ? "team"
          : "billing",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [role, setRole] = useState("editor");
  const [confirm, setConfirm] = useState(false);
  const submitting = useRef(false);
  const checkoutId = cloud.pendingCheckout?.id;
  const pending = owner && view === "confirm" && !space.enabled && !space.suspended && !!checkoutId;
  useEffect(() => {
    if (!pending || tab !== "billing") return;
    let attempts = 0;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      if (controller.signal.aborted) return;
      try {
        const result = await send<{ enabled: boolean; pending: boolean }>(
          "/api/cloud/billing/status",
          { checkoutId },
          AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
        );
        if (controller.signal.aborted) return;
        if (result.enabled || !result.pending) {
          location.replace(result.enabled ? "/" : "/?cloud=billing");
          return;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const code = (error as Error).message;
        if (["session_changed", "unauthorized", "forbidden", "workspace_unavailable"].includes(code)) {
          setError(translator(language)(code));
          return;
        }
      }
      if (++attempts < 10) timer = setTimeout(check, 2500);
    }
    timer = setTimeout(check, 2500);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pending, checkoutId, tab, language]);
  const sendAction: Action = async (path, data, next) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await send<{ url?: string; recovery?: boolean }>("/api/cloud/" + path, data);
      if (next) next(result);
      else if (result.url) location.assign(result.url);
      else location.assign("/?cloud=" + tab);
    } catch (e) {
      setError(t((e as Error).message));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  async function signOut() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    try {
      await send("/api/session", { action: "logout" });
      location.replace("/");
    } catch (error) {
      submitting.current = false;
      setBusy(false);
      if ((error as Error).message === "unauthorized") location.replace("/");
      else setError(t((error as Error).message));
    }
  }
  function team(data: object, goHome = false) {
    void sendAction("team", data, () => location.assign(goHome ? "/" : "/?cloud=team"));
  }
  function form(event: FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (!values.brandId) delete values.brandId;
    team(
      { action, ...values, ...(action === "rename" ? {} : { locale: language }) },
      action === "create",
    );
  }
  const date = space.until
    ? new Date(space.until).toLocaleString(es ? "es-ES" : "en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "";
  const limits = limitsFor(space.plan, space.status);
  const statuses: Record<string, string> = es
    ? {
        trialing: "En prueba",
        active: "Activa",
        internal: "Uso interno",
        review: "Acceso de revisión",
        past_due: "Pago pendiente",
        ended: "Finalizada",
        pending: "Pendiente",
      }
    : {
        trialing: "In trial",
        active: "Active",
        internal: "Internal",
        review: "Review access",
        past_due: "Payment due",
        ended: "Ended",
        pending: "Pending",
      };
  return (
    <main className="cloud-shell flow">
      <header className="cloud-line">
        <Logo />
        <div className="row wrap">
          <ThemeSwitch t={t} />
          <LanguageSwitch language={language} change={change} />
          <button
            type="button"
            className="icon-btn"
            title={t("signOut")}
            aria-label={t("signOut")}
            disabled={busy}
            onClick={signOut}
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>
      {space.enabled && (
        <a href="/" className="fit row">
          <ArrowLeft size={16} />
          {es ? "Volver al panel" : "Back to dashboard"}
        </a>
      )}
      <div className="cloud-line">
        <div>
          <h1>{space.name}</h1>
          <p>
            {email} · {t(space.role)}
          </p>
        </div>
        {spaces.length > 1 && (
          <select
            aria-label={t("studio")}
            value={space.workspaceId}
            disabled={busy}
            onChange={(event) => team({ action: "switch", id: event.target.value }, true)}
          >
            {spaces.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {invitations.map((invite) => (
        <section className="card padded cloud-line" key={invite.id}>
          <div>
            <h3>
              {es ? "Invitación a " : "Invitation to "}
              {invite.name}
            </h3>
            <p>
              {t(invite.role)}
              {invite.brand ? " · " + invite.brand : ""}
            </p>
          </div>
          <div className="row wrap">
            <button
              className="primary"
              disabled={busy}
              onClick={() => team({ action: "accept", id: invite.id }, true)}
            >
              {es ? "Aceptar" : "Accept"}
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => team({ action: "decline", id: invite.id })}
            >
              {es ? "Rechazar" : "Decline"}
            </button>
          </div>
        </section>
      ))}
      <div className="segmented wrap fit">
        {owner && (
          <button aria-pressed={tab === "billing"} onClick={() => setTab("billing")}>
            <CreditCard size={16} />
            {es ? "Suscripción" : "Subscription"}
          </button>
        )}
        <button aria-pressed={tab === "team"} onClick={() => setTab("team")}>
          <Users size={16} />
          {es ? "Equipo" : "Team"}
        </button>
        <button aria-pressed={tab === "privacy"} onClick={() => setTab("privacy")}>
          <ShieldCheck size={16} />
          {es ? "Datos y privacidad" : "Data and privacy"}
        </button>
        {account?.operator && (
          <button aria-pressed={tab === "operator"} onClick={() => setTab("operator")}>
            <Settings2 size={16} />
            {es ? "Operación" : "Operations"}
          </button>
        )}
      </div>
      {busy && <Spinner />}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {tab === "billing" && owner && (
        <>
          {cloud.test && cloud.billing && (
            <p className="warning">
              {es
                ? "Modo de prueba de Stripe. No se realizan cargos reales."
                : "Stripe test mode. No real charges."}
            </p>
          )}
          {space.suspended && (
            <p className="warning">
              {es
                ? "Publicación suspendida. Contacta con soporte."
                : "Publishing suspended. Contact support."}
            </p>
          )}
          {space.contractId && (
            <a href="/?cloud=withdraw">
              {es ? "Desistir del contrato aquí" : "Withdraw from contract here"}
            </a>
          )}
          {pending ? (
            <section className="card padded flow">
              <h2>
                {es ? "Esperando confirmación de Stripe" : "Waiting for confirmation from Stripe"}
              </h2>
              <p>
                {es
                  ? "Accederás en cuanto se verifique el pago o la prueba."
                  : "Your workspace will open once the payment or trial is confirmed."}
              </p>
              <a className="secondary fit" href="/?cloud=billing">
                {es ? "Comprobar el estado" : "Check status"}
              </a>
            </section>
          ) : ["pending", "ended"].includes(space.status) ? (
            !space.suspended && <PricePicker {...{ cloud, language, sendAction, busy, error }} />
          ) : (
            <section className="card padded flow">
              <div className="cloud-line">
                <h2>
                  {planLabel(space.plan, language)} · {statuses[space.status]}
                </h2>
                {space.hasCustomer && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void sendAction("billing", { action: "portal", contractId: space.contractId })
                    }
                  >
                    {es ? "Facturas y pagos" : "Invoices and payments"}
                  </button>
                )}
              </div>
              {date && (
                <p>
                  {space.cancelAtEnd
                    ? es
                      ? "Acceso hasta "
                      : "Access ends "
                    : space.status === "trialing"
                      ? es
                        ? "Fin de prueba y primer cobro el "
                        : "Trial ends and first payment on "
                      : space.status === "review"
                        ? es
                          ? "Revisión hasta "
                          : "Review until "
                        : es
                          ? "Próxima renovación el "
                          : "Next renewal on "}
                  {date}
                  {space.hasCustomer && !space.cancelAtEnd
                    ? " · " + amount(limits[space.cadence], language)
                    : ""}
                </p>
              )}
              {!space.enabled && (
                <p className="warning">
                  {es
                    ? "Las publicaciones están en pausa. Revisa el pago antes de continuar."
                    : "Publishing is paused. Check your payment to continue."}
                </p>
              )}
              {limits.trial && <p>{trialDescription(language)}</p>}
              {usage && (
                <div className="cloud-stats">
                  {(["brands", "accounts", "members", "storage", "sends", "transfer"] as const).map(
                    (key, i) => {
                      const value =
                          usage[key] / (key === "storage" || key === "transfer" ? gigabyte : 1),
                        max = limits[key];
                      return (
                        <div
                          key={key}
                          className={
                            value / max >= 0.95 ? "critical" : value / max >= 0.8 ? "warning" : ""
                          }
                        >
                          <small>
                            {
                              (es
                                ? [
                                    "Marcas",
                                    "Perfiles",
                                    "Personas",
                                    "Biblioteca (GB)",
                                    limits.trial ? "Envíos de prueba" : "Envíos del mes",
                                    "Uso del mes (GB)",
                                  ]
                                : [
                                    "Brands",
                                    "Profiles",
                                    "People",
                                    "Library (GB)",
                                    limits.trial ? "Trial deliveries" : "Monthly deliveries",
                                    "Monthly usage (GB)",
                                  ])[i]
                            }
                          </small>
                          <b>
                            {Number(value.toFixed(2)).toLocaleString(language)} /{" "}
                            {max.toLocaleString(language)}
                          </b>
                          <progress max={max} value={Math.min(max, value)} aria-label={key} />
                        </div>
                      );
                    },
                  )}
                </div>
              )}
              <small>
                {es
                  ? "El consumo mensual incluye reservas y se calcula en UTC."
                  : "Monthly use includes reservations and follows UTC."}
              </small>
              {space.hasCustomer && !(space.suspended && space.cancelAtEnd) && (
                <button
                  type="button"
                  className="secondary fit"
                  disabled={busy}
                  onClick={() => setConfirm(true)}
                >
                  {space.cancelAtEnd
                    ? es
                      ? "Reactivar renovación"
                      : "Resume renewal"
                    : es
                      ? "Cancelar suscripción"
                      : "Cancel subscription"}
                </button>
              )}
            </section>
          )}
          {confirm && (
            <Confirm
              close={() => setConfirm(false)}
              label={t("close")}
              title={
                space.cancelAtEnd
                  ? es
                    ? "Reactivar renovación"
                    : "Resume renewal"
                  : es
                    ? "Cancelar suscripción"
                    : "Cancel subscription"
              }
            >
              <p>
                {space.cancelAtEnd
                  ? es
                    ? "La renovación automática volverá a estar activa."
                    : "Automatic renewal will start again."
                  : es
                    ? "Conservarás el acceso hasta el final del periodo. Los envíos posteriores quedarán en pausa. Revisa en cada red las publicaciones que ya haya recibido."
                    : "Access continues until the end of the period. Later deliveries will pause. Check any posts already sent to a network there."}
              </p>
              {error && (
                <p role="alert" className="error">
                  {error}
                </p>
              )}
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void sendAction("billing", {
                    action: space.cancelAtEnd ? "resume" : "cancel",
                    contractId: space.contractId,
                  })
                }
              >
                {es ? "Confirmar" : "Confirm"}
              </button>
            </Confirm>
          )}
        </>
      )}
      {tab === "team" && (
        <>
          {owner && (
            <section className="card padded flow">
              <h2>{es ? "Personas con acceso" : "People with access"}</h2>
              {members.map((m) => (
                <div key={m.id} className="cloud-line">
                  <div>
                    <b>{m.email}</b>
                    <p>
                      {t(m.role)} · {m.brand ?? (es ? "Todas las marcas" : "All brands")}
                      {m.pending ? (es ? " · Invitación pendiente" : " · Invite pending") : ""}
                    </p>
                  </div>
                  {m.role !== "owner" && (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            (es ? "¿Quitar el acceso de " : "Remove access for ") + m.email + "?",
                          )
                        )
                          team({ action: m.pending ? "revoke_invite" : "remove", id: m.id });
                      }}
                    >
                      {m.pending ? (es ? "Revocar" : "Revoke") : es ? "Quitar" : "Remove"}
                    </button>
                  )}
                </div>
              ))}
              {space.enabled && (
                <form className="cloud-invite" onSubmit={(event) => form(event, "invite")}>
                  <Group label={t("email")}>
                    <input type="email" name="email" required autoComplete="off" maxLength={254} />
                  </Group>
                  <Group label={es ? "Permisos" : "Role"}>
                    <select name="role" value={role} onChange={(e) => setRole(e.target.value)}>
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {t(r)}
                        </option>
                      ))}
                    </select>
                  </Group>
                  <Group label={es ? "Marca" : "Brand"}>
                    <select name="brandId" key={role} disabled={role === "admin"}>
                      <option value="">{es ? "Todas las marcas" : "All brands"}</option>
                      {brands.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </Group>
                  <button className="primary" disabled={busy}>
                    {es ? "Invitar" : "Invite"}
                  </button>
                </form>
              )}
              <p>
                {es
                  ? "Los administradores gestionan marcas, cuentas y automatizaciones. Los editores pueden publicar. Los lectores solo consultan. El propietario controla las invitaciones y los pagos."
                  : "Admins manage brands, accounts and automation. Editors can publish. Viewers have read-only access. The owner manages invitations and billing."}
              </p>
            </section>
          )}
          <section className="card padded flow">
            {owner && (
              <form className="cloud-line" onSubmit={(e) => form(e, "rename")}>
                <Group label={es ? "Nombre del espacio" : "Workspace name"}>
                  <input name="name" required maxLength={70} defaultValue={space.name} />
                </Group>
                <button className="secondary" disabled={busy}>
                  {es ? "Guardar" : "Save"}
                </button>
              </form>
            )}
            <form className="cloud-line" onSubmit={(e) => form(e, "create")}>
              <Group
                label={
                  es
                    ? "Nuevo espacio con suscripción independiente"
                    : "New workspace with a separate subscription"
                }
              >
                <input name="name" maxLength={70} required />
              </Group>
              <button className="secondary" disabled={busy}>
                {es ? "Crear espacio" : "Create workspace"}
              </button>
            </form>
          </section>
        </>
      )}
      {tab === "privacy" && (
        <CloudRights
          account={account!}
          email={email}
          language={language}
          withdraw={view === "withdraw"}
          contact={cloud.contact}
        />
      )}
      {tab === "operator" && account?.operator && <Operations language={language} />}
      <footer className="cloud-line">
        <a href={source} rel="noreferrer" target="_blank">
          {t("source")}
        </a>
        {cloud.contact && (
          <a href={"mailto:" + cloud.contact}>{es ? "Contactar con soporte" : "Contact support"}</a>
        )}
      </footer>
    </main>
  );
}
