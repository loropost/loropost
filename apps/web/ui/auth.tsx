"use client";
import { ThemeSwitch } from "./theme";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Check, FlaskConical, Radio, Eye, EyeOff } from "lucide-react";
import {
  Logo,
  LanguageSwitch,
  Group,
  send,
  api,
  requestId,
  ZoneSelect,
  Spinner,
  type Language,
  type Translator,
} from "./common";
import { PolicyLinks, useOperatorPolicy } from "./policy";
import type { Brand } from "@loro/contracts/index";
export function SignIn({
  t,
  setup,
  language,
  change,
  source,
}: {
  t: Translator;
  setup: boolean;
  language: Language;
  change: (locale: Language) => void;
  source: string;
}) {
  const [needsFactor, setNeedsFactor] = useState(false);
  const [ready, setReady] = useState(false);
  const [accepted, setAccepted] = useState<string>();
  const fingerprint = useOperatorPolicy()?.fingerprint;
  useEffect(() => setReady(true), []);
  const canSubmit = ready && (!fingerprint || accepted === fingerprint);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [shown, setShown] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSubmit) return;
    setError("");
    setBusy(true);
    try {
      await send("/api/session", {
        action: setup ? "setup" : "login",
        ...Object.fromEntries(new FormData(event.currentTarget)),
      });
      window.location.reload();
    } catch (error) {
      const reason = error instanceof Error ? error.message : "network_error";
      if (reason === "factor_required") {
        setNeedsFactor(true);
        setError("");
      } else setError(t(reason));
      setBusy(false);
    }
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
        <form method="post" action="/api/session" onSubmit={submit}>
          <noscript>
            <p className="warning">{t("scriptsRequired")}</p>
          </noscript>
          <fieldset className="flow" disabled={!ready}>
            <div>
              <h1>{t(setup ? "setup" : "welcome")}</h1>
              <p>{t(setup ? "setupText" : "loginText")}</p>
            </div>
            <Group label={t("email")}>
              <input
                type="email"
                name="email"
                autoComplete="email"
                required
                maxLength={254}
                placeholder="you@studio.com"
              />
            </Group>
            <Group label={t("password")}>
              <span className="password">
                <input
                  name="password"
                  type={shown ? "text" : "password"}
                  minLength={12}
                  maxLength={256}
                  placeholder={t("minPassword")}
                  required
                  autoComplete={setup ? "new-password" : "current-password"}
                />
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShown(!shown)}
                  aria-label={t("password")}
                  aria-pressed={shown}
                >
                  {shown ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </Group>
            {needsFactor && !setup && (
              <>
                <p>{t("factorOnHint")}</p>
                <Group label={t("factorCode")}>
                  <input
                    name="factor"
                    required
                    autoFocus
                    autoComplete="one-time-code"
                    autoCapitalize="none"
                    spellCheck={false}
                    minLength={6}
                    maxLength={64}
                  />
                </Group>
              </>
            )}
            {setup && (
              <Group label={t("code")}>
                <input
                  name="code"
                  type="password"
                  autoComplete="off"
                  maxLength={256}
                  required
                  placeholder=".local/setup-code"
                />
              </Group>
            )}
            <PolicyLinks t={t} consent={{ accepted, change: setAccepted }} />
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="primary big" disabled={!canSubmit || busy}>
              {t(setup ? "create" : "signIn")}
              {busy ? <Spinner /> : <ArrowRight size={18} />}
            </button>
          </fieldset>
        </form>
        <footer>
          <a href={source} rel="noreferrer" target="_blank">
            {t("source")} ↗
          </a>
          <a href="/licenses.txt" rel="noreferrer" target="_blank">
            {t("licenses")} ↗
          </a>
          <span>AGPL-3.0</span>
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
export function BrandForm({
  t,
  demoEnabled,
  done,
  close,
}: {
  t: Translator;
  demoEnabled: boolean;
  done: (id: string) => void;
  close?: () => void;
}) {
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [simulated, setSimulated] = useState(demoEnabled);
  const [examples, setExamples] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const result = await api<Brand>("create_brand", {
        requestId: requestId(),
        name: new FormData(event.currentTarget).get("name"),
        timezone: zone,
        simulated,
        examples: simulated && examples,
      });
      done(result.id);
    } catch (error) {
      setError(t(error instanceof Error ? error.message : "network_error"));
      setBusy(false);
    }
  }
  return (
    <form method="post" className="flow" onSubmit={submit}>
      <p>{t("setupBody")}</p>
      <Group label={t("brandName")}>
        <input required name="name" maxLength={70} placeholder="Senda Studio" />
      </Group>
      <ZoneSelect value={zone} change={setZone} t={t} />
      <div className="choice-stack">
        {(demoEnabled ? [true, false] : [false]).map((option) => (
          <button
            type="button"
            key={String(option)}
            aria-pressed={simulated === option}
            className="choice"
            onClick={() => setSimulated(option)}
          >
            {option ? <FlaskConical /> : <Radio />}
            <span>
              <b>{t(option ? "sandbox" : "live")}</b>
              <small>{t(option ? "sandboxHelp" : "liveHelp")}</small>
            </span>
            {simulated === option && <Check size={18} />}
          </button>
        ))}
      </div>
      {simulated && (
        <label className="check">
          <input
            type="checkbox"
            checked={examples}
            onChange={(event) => setExamples(event.target.checked)}
          />
          {t("includeExamples")}
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        {close && (
          <button className="secondary" type="button" onClick={close}>
            {t("cancel")}
          </button>
        )}
        <button disabled={busy} className="primary">
          {t("createBrand")}
          <ArrowRight size={17} />
        </button>
      </div>
    </form>
  );
}
