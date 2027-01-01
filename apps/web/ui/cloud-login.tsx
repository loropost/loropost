"use client";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Mail, MailCheck } from "lucide-react";
import { ThemeSwitch } from "./theme";
import { Group, Logo, LanguageSwitch, send, Spinner, translator, type Language } from "./common";
import { PolicyLinks } from "./policy";
import type { signInOptions } from "@loro/core/cloud/identity";
import type { offers } from "@loro/core/cloud/billing";
import type { AccountOverview } from "@loro/core/cloud/workspaces";

export type CloudState = {
  login: ReturnType<typeof signInOptions>;
  account?: AccountOverview;
  view: string;
  billing: boolean;
  test: boolean;
  eligible: boolean;
  recovery: boolean;
  pendingCheckout?: Awaited<ReturnType<typeof offers>>["pendingCheckout"];
  pendingElsewhere?: boolean;
  contact?: string;
};
type Props = {
  cloud: CloudState;
  language: Language;
  change: (locale: Language) => void;
  source: string;
};
export function CloudLogin({ cloud, language, change, source }: Props) {
  const t = translator(language);
  const es = language === "es";
  const [accepted, setAccepted] = useState<string>();
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const options = cloud.login;
  const enabled = options.email || options.google || options.apple;
  useEffect(() => {
    setReady(true);
    const link = new URLSearchParams(location.hash.slice(1)).get("verify");
    if (link && /^[a-zA-Z0-9_-]{43}$/.test(link)) {
      setToken(link);
      history.replaceState(null, "", "/");
    }
    const code = new URLSearchParams(location.search).get("login");
    if (code && ["registration_closed", "login_failed", "use_magic_link"].includes(code))
      setError(code);
  }, []);
  async function login(method: "google" | "apple" | "email" | "verify") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const body =
        method === "verify"
          ? { method, token }
          : {
              method,
              acceptedPolicy: accepted,
              locale: language,
              ...(["withdraw", "privacy", "billing", "team"].includes(cloud.view)
                ? { destination: cloud.view }
                : {}),
              ...(method === "email" ? { email } : {}),
            };
      const result = await send<{ url?: string }>("/api/cloud/auth", body);
      if (method === "email") {
        setSent(true);
        setBusy(false);
      } else location.assign(result.url ?? "/");
    } catch (e) {
      setError((e as Error).message);
      setToken("");
      setBusy(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (token) void login("verify");
    else if (accepted && options.email) void login("email");
  }
  return (
    <main className="sign-in">
      <div className="sign-content">
        <header>
          <Logo />
          <div className="display-controls">
            <ThemeSwitch t={t} disabled={!ready} />
            <LanguageSwitch language={language} change={change} disabled={!ready} />
          </div>
        </header>
        <form onSubmit={submit} method="post">
          <fieldset className="flow" disabled={busy || !ready}>
            <div>
              <h1>
                {token
                  ? es
                    ? "Confirma el acceso"
                    : "Confirm sign-in"
                  : sent
                    ? es
                      ? "Revisa tu correo"
                      : "Check your inbox"
                    : enabled
                      ? es
                        ? "Entra en LoroPost"
                        : "Sign in to LoroPost"
                      : es
                        ? "Cloud está en preparación"
                        : "Cloud is coming soon"}
              </h1>
              <p>
                {token
                  ? es
                    ? "Continúa en este navegador para usar el enlace una sola vez."
                    : "Continue in this browser to use your one-time link."
                  : sent
                    ? es
                      ? "Si tienes acceso, recibirás un enlace. Ábrelo en este navegador en los próximos 10 minutos."
                      : "If you have access, you’ll receive a link. Open it in this browser within 10 minutes."
                    : options.open
                      ? es
                        ? "Planifica y publica desde un solo lugar."
                        : "Plan and publish from one place."
                      : es
                        ? "El registro público sigue cerrado. El acceso está reservado a las cuentas autorizadas."
                        : "Registration is closed. Access is limited to authorized accounts."}
              </p>
            </div>
            {token ? (
              <button type="submit" className="primary big">
                {es ? "Continuar" : "Continue"}
                <ArrowRight size={17} />
              </button>
            ) : sent ? (
              <button type="button" className="secondary" onClick={() => setSent(false)}>
                <MailCheck size={18} />
                {es ? "Volver al acceso" : "Back to sign-in"}
              </button>
            ) : enabled ? (
              <>
                <PolicyLinks t={t} consent={{ accepted, change: setAccepted }} />
                {options.google && (
                  <button
                    type="button"
                    className="secondary big"
                    disabled={!accepted}
                    onClick={() => void login("google")}
                  >
                    {es ? "Continuar con Google" : "Continue with Google"}
                  </button>
                )}
                {options.apple && (
                  <button
                    type="button"
                    className="secondary big"
                    disabled={!accepted}
                    onClick={() => void login("apple")}
                  >
                    {es ? "Continuar con Apple" : "Continue with Apple"}
                  </button>
                )}
                {options.email && (
                  <>
                    <Group label={t("email")}>
                      <input
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                        maxLength={254}
                        required
                        placeholder={es ? "tu@correo.com" : "you@example.com"}
                      />
                    </Group>
                    <button className="primary big" disabled={!accepted || !email} type="submit">
                      <Mail size={17} />
                      {es ? "Enviarme un enlace" : "Email me a link"}
                    </button>
                  </>
                )}
              </>
            ) : (
              <PolicyLinks t={t} />
            )}
            {busy && <Spinner />}
            {error && (
              <p role="alert" className="error">
                {t(error)}
              </p>
            )}
          </fieldset>
        </form>
        <footer className="row wrap">
          <a href={source} target="_blank" rel="noreferrer">
            {t("source")}
          </a>
          {cloud.contact && <a href={"mailto:" + cloud.contact}>{es ? "Soporte" : "Support"}</a>}
        </footer>
      </div>
      <aside className="poster">
        <h2>
          {t("tagline")}
          <br />
          <em>{t("taglineEnd")}</em>
        </h2>
      </aside>
    </main>
  );
}
