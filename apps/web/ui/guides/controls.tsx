"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  CircleDashed,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { useStudio } from "../common";

export function useText() {
  const { language } = useStudio();
  return (en: string, es: string) => (language === "es" ? es : en);
}

export function Outbound({
  href,
  children,
  button = false,
}: {
  href: string;
  children: ReactNode;
  button?: boolean;
}) {
  return (
    <a
      className={button ? "secondary guide-external" : "guide-link"}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ArrowUpRight size={15} aria-hidden="true" />
    </a>
  );
}

export function CopyField({
  title,
  value,
  detail,
  compact = false,
}: {
  title: string;
  value: string;
  detail?: string;
  compact?: boolean;
}) {
  const text = useText();
  const [state, setState] = useState<"idle" | "copied" | "select">("idle");
  const node = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), state === "select" ? 6500 : 2400);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      // Insecure local installs and restricted browsers may deny clipboard access.
      const element = node.current;
      if (element) {
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(element);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setState("select");
    }
  }
  const label = state === "copied" ? text("Copied", "Copiado") : text("Copy", "Copiar");
  return (
    <div className={"guide-field" + (compact ? " compact" : "")}>
      <div className="guide-field-text">
        {title !== value && <b>{title}</b>}
        <code ref={node} dir="ltr">
          {value}
        </code>
        {detail && <small>{detail}</small>}
      </div>
      <button
        type="button"
        className={"guide-copy " + state}
        onClick={copy}
        aria-label={label + " · " + title}
        title={label + " · " + title}
      >
        {state === "copied" ? <Check size={16} /> : <Copy size={16} />}
        <span>{label}</span>
      </button>
      <small role="status" className={state === "select" ? "guide-manual" : "guide-hidden"}>
        {state === "select"
          ? text(
              "Copy the selected text with Ctrl+C, ⌘C or the device menu.",
              "Copia el texto seleccionado con Ctrl+C, ⌘C o el menú del dispositivo.",
            )
          : state === "copied"
            ? label + " · " + title
            : ""}
      </small>
    </div>
  );
}

export function CheckRow({
  ready,
  title,
  detail,
  attention = false,
}: {
  ready: boolean;
  title: string;
  detail?: string;
  attention?: boolean;
}) {
  const text = useText();
  const Mark = ready ? CheckCircle2 : attention ? AlertCircle : CircleDashed;
  return (
    <div className={"guide-check " + (ready ? "ready" : attention ? "attention" : "waiting")}>
      <Mark size={18} aria-label={ready ? text("Ready", "Listo") : text("Pending", "Pendiente")} />
      <div>
        <b>{title}</b>
        {detail && <p>{detail}</p>}
      </div>
    </div>
  );
}
export function ReviewButton({ busy, recheck }: { busy: boolean; recheck: () => void }) {
  const text = useText();
  return (
    <button className="secondary guide-review" disabled={busy} onClick={recheck} type="button">
      <RefreshCw size={15} className={busy ? "guide-spin" : ""} />
      {busy ? text("Checking…", "Comprobando…") : text("Check again", "Volver a comprobar")}
    </button>
  );
}
