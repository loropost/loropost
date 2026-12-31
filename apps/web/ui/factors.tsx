"use client";
import { useEffect, useState } from "react";
import { ShieldCheck, Download } from "lucide-react";
import { useAction, useStudio, send, Modal, Group, Spinner } from "./common";
type Status = { enabled: boolean; remaining: number };
type Setup = { pending: string; qr: string; secret: string };
type Step = "start" | "confirm" | "replace" | "disable" | "codes";
const labels = {
  start: "factorSetup",
  confirm: "factorConfirm",
  replace: "factorReset",
  disable: "factorRemove",
  codes: "factorCodes",
};

export function useFactorStatus(enabled = true) {
  const [status, setStatus] = useState<Status>();
  const [failed, setFailed] = useState(false);
  const { t } = useStudio();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void send<Status>("/api/security", { action: "status" }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setStatus(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [enabled]);
  return { status, setStatus, error: failed ? t("network_error") : undefined };
}
export function FactorInput() {
  const { t } = useStudio();
  return (
    <Group label={t("factorCode")}>
      <input
        name="factor"
        required
        minLength={6}
        maxLength={64}
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
      />
    </Group>
  );
}
export function FactorPanel({ state }: { state: ReturnType<typeof useFactorStatus> }) {
  const { t, notify } = useStudio();
  const { run, busy } = useAction();
  const [step, setStep] = useState<Step>();
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>([]);
  const { status, setStatus, error } = state;
  function clear() {
    setStep(undefined);
    setCodes([]);
    setSetup(undefined);
  }
  function download() {
    const url = URL.createObjectURL(new Blob([codes.join("\n") + "\n"], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "loropost-recovery.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function submit(form: HTMLFormElement) {
    const values = new FormData(form);
    void run(async () => {
      if (step === "start") {
        const created = await send<Setup>("/api/security", {
          action: "start",
          password: values.get("password"),
        });
        form.reset();
        setSetup(created);
        setStep("confirm");
        return;
      }
      const result = await send<{ codes?: string[]; enabled: boolean }>("/api/security", {
        action: step,
        ...(step === "confirm" ? { pending: setup?.pending } : { password: values.get("password") }),
        code: values.get("factor"),
      });
      form.reset();
      setSetup(undefined);
      setStatus({ enabled: result.enabled, remaining: result.codes?.length ?? 0 });
      if (result.codes) {
        setCodes(result.codes);
        setStep("codes");
      } else {
        notify(t("factorRemoved"));
        clear();
      }
    });
  }
  return (
    <section className="card padded flow">
      <h2 className="row">
        <ShieldCheck size={20} />
        {t("twoStep")}
      </h2>
      {error ? (
        <p className="error">{error}</p>
      ) : !status ? (
        <Spinner />
      ) : status.enabled ? (
        <>
          <b>{t("factorOn")}</b>
          <p>
            {t("factorRemaining")} · {status.remaining}
          </p>
          <button className="secondary" onClick={() => setStep("replace")}>
            {t("factorReset")}
          </button>
          <button className="text-btn danger" onClick={() => setStep("disable")}>
            {t("factorRemove")}
          </button>
        </>
      ) : (
        <>
          <p>{t("factorIntro")}</p>
          <button className="secondary" onClick={() => setStep("start")}>
            {t("factorSetup")}
          </button>
        </>
      )}
      {step && (
        <Modal
          title={t(labels[step])}
          close={() => {
            if (!busy) clear();
          }}
        >
          {step === "codes" ? (
            <div className="modal-body flow">
              <p>{t("factorCodesHelp")}</p>
              <div className="factor-codes">
                {codes.map((value) => (
                  <code key={value}>{value}</code>
                ))}
              </div>
              <div className="actions">
                <button className="secondary" onClick={download}>
                  <Download size={15} />
                  {t("factorDownload")}
                </button>
                <button className="primary" onClick={clear}>
                  {t("factorSaved")}
                </button>
              </div>
            </div>
          ) : (
            <form
              method="post"
              key={step}
              className="modal-body flow"
              onSubmit={(event) => {
                event.preventDefault();
                submit(event.currentTarget);
              }}
            >
              {step === "confirm" && setup ? (
                <>
                  <p>{t("factorScan")}</p>
                  <img
                    alt={t("factorQR")}
                    src={setup.qr}
                    className="factor-qr"
                    width={222}
                    height={222}
                  />
                  <details>
                    <summary>{t("factorManual")}</summary>
                    <code className="secret">{setup.secret}</code>
                  </details>
                  <Group label={t("factorDigits")}>
                    <input
                      name="factor"
                      inputMode="numeric"
                      pattern="[0-9]{6}"
                      minLength={6}
                      maxLength={6}
                      autoComplete="one-time-code"
                      required
                    />
                  </Group>
                </>
              ) : (
                <>
                  <p className={step === "disable" ? "notice warning" : ""}>
                    {t(
                      step === "replace"
                        ? "factorReplaceHelp"
                        : step === "disable"
                          ? "factorLoss"
                          : "factorIntro",
                    )}
                  </p>
                  <Group label={t("currentPassword")}>
                    <input
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      minLength={12}
                      maxLength={256}
                      required
                    />
                  </Group>
                  {step !== "start" && <FactorInput />}
                </>
              )}
              <button className={step === "disable" ? "secondary danger" : "primary"} disabled={busy}>
                {t(step === "start" ? "continue" : labels[step])}
              </button>
            </form>
          )}
        </Modal>
      )}
    </section>
  );
}
