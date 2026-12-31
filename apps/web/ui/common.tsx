"use client";
import {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  type ReactNode,
} from "react";
import { X, LoaderCircle, Globe2, Image as ImageIcon } from "lucide-react";
import type { Brand, Account, Operation, Network, Post, Asset, Input } from "@loro/contracts/index";
import { messages } from "./messages";
export type Language = "en" | "es";
export type Translator = (key: string) => string;
export type Page =
  | "home"
  | "calendar"
  | "library"
  | "comments"
  | "analytics"
  | "automation"
  | "connections"
  | "access"
  | "settings";
export const calendarViews = ["scheduled", "delivered", "draft", "issues", "blocked"] as const;
export type CalendarView = (typeof calendarViews)[number];
export type Editor = { post?: Post; date?: string; asset?: Asset };
export type Overview = {
  workerOnline: boolean;
  deliveryEnabled: boolean;
  blockedDeliveries: number;
  paused: boolean;
  scheduled: number;
  published: number;
  issues: number;
  drafts: number;
  queueAgeSeconds: number;
  upcomingDates: string[];
  publishedDeliveries: number;
  scheduledDeliveries: number;
};
export type StudioContext = {
  language: Language;
  t: Translator;
  setLanguage: (locale: Language) => void;
  email: string;
  cloudRole?: string;
  brand: Brand;
  brands: Brand[];
  accounts: Account[];
  // Existing post targets can still reference a disconnected account.
  allAccounts: Account[];
  overview: Overview;
  directTikTok: boolean;
  providerGuides: boolean;
  chatgptPluginId?: string;
  liveNetworks: Network[];
  demoEnabled: boolean;
  navigate: (page: Page) => void;
  calendarView?: CalendarView;
  edit: (editor: Editor) => void;
  inspect: (id: string) => void;
  notify: (message: string, error?: boolean) => void;
  refresh: () => void;
  version: number;
  chooseBrand: (id: string) => void;
  newBrand: () => void;
  logout: () => void;
};
export const Context = createContext<StudioContext | null>(null);
export const useStudio = () => useContext(Context)!;
export function deliveryNotice(
  status: Pick<Overview, "workerOnline" | "deliveryEnabled">,
  hosted: boolean,
) {
  if (!status.workerOnline) return hosted ? "cloudOfflineDetail" : "offlineDetail";
  return status.deliveryEnabled ? null : "workerNoSend";
}
export function translator(language: Language): Translator {
  return (key) =>
    Object.hasOwn(messages, key)
      ? messages[key as keyof typeof messages][language === "es" ? 1 : 0]
      : key.replaceAll("_", " ");
}
export class ApiError extends Error {
  constructor(
    public code: string,
    public fields?: unknown,
  ) {
    super(code);
  }
}
export async function send<T>(path: string, input: unknown, signal?: AbortSignal): Promise<T> {
  try {
    // The browser shares cookies between tabs. The page that initiated the
    // action must still belong to the same signed-in browser grant.
    const headers = new Headers({ "Content-Type": "application/json" });
    const view =
      typeof document !== "undefined" &&
      document.querySelector<HTMLMetaElement>('meta[name="loropost-view"]')?.content;
    if (view) headers.set("X-LoroPost-View", view);
    const response = await fetch(path, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
      redirect: "error",
      mode: "same-origin",
      signal,
    });
    if (response.status === 401 && path.startsWith("/api/v1/")) window.location.reload();
    if (response.status === 402 && path.startsWith("/api/v1/"))
      window.location.assign("/?cloud=billing");
    const data = await response.json();
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new ApiError("network_error");
    if (!response.ok || "error" in data)
      throw new ApiError(typeof data.error === "string" ? data.error : "network_error", data.fields);
    return data;
  } catch (error) {
    if (signal?.aborted || error instanceof ApiError) throw error;
    throw new ApiError("network_error");
  }
}
export function api<T = Record<string, unknown>>(
  operation: Operation,
  input: unknown = {},
  signal?: AbortSignal,
) {
  return send<T>("/api/v1/" + operation, input, signal);
}
// Only an explicit decision can override a collision. Unknown network outcomes
// never trigger a second request.
export async function reserveSlot(
  operation: "schedule_post" | "reschedule_post",
  input: Input<"schedule_post">,
  t: Translator,
) {
  try {
    await api(operation, { ...input, avoidConflicts: true });
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "slot_conflict") throw error;
    if (!window.confirm(t("confirmOverlap"))) return false;
    await api(operation, { ...input, avoidConflicts: false });
  }
  return true;
}
export const requestId = () => crypto.randomUUID();
export function useQuery<T>(operation: Operation, input: unknown, enabled = true) {
  const { version, t } = useStudio();
  const [iteration, setIteration] = useState(0);
  const refetch = useCallback(() => setIteration((value) => value + 1), []);
  const serialized = JSON.stringify(input);
  const [state, setState] = useState<{ data?: T; key: string; error?: string }>({ key: "" });
  const key = operation + serialized;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void api<T>(operation, JSON.parse(serialized), controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setState({ data, key });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({ error: error instanceof ApiError ? error.code : "network_error", key });
      });
    return () => controller.abort();
  }, [version, operation, serialized, key, enabled, iteration]);
  return {
    refetch,
    data: enabled && state.key === key ? state.data : undefined,
    error: enabled && state.key === key && state.error ? t(state.error) : undefined,
  };
}
export function useAction() {
  const { notify, t } = useStudio();
  const [busy, setBusy] = useState(false),
    pending = useRef(false);
  async function run(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await work();
    } catch (error) {
      notify(t(error instanceof Error ? error.message : "network_error"), true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { run, busy };
}
export function Logo() {
  return (
    <span className="logo">
      <img alt="" src="/icon.svg" width="38" height="38" />
      LoroPost
    </span>
  );
}
export function LanguageSwitch({
  language,
  change,
  disabled = false,
}: {
  language: Language;
  change: (locale: Language) => void;
  disabled?: boolean;
}) {
  return (
    <button
      className="quiet language"
      type="button"
      disabled={disabled}
      onClick={() => change(language === "en" ? "es" : "en")}
    >
      <Globe2 size={16} />
      {language === "en" ? "Español" : "English"}
    </button>
  );
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  className,
  heading,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  className?: string;
  heading?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t } = useStudio();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      className={[wide && "wide", className].filter(Boolean).join(" ")}
      ref={ref}
      onCancel={(e) => {
        // Nested dialogs and file pickers also raise this event. Only this dialog's own closes it.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
    >
      <div className="modal-head">
        {heading ?? <h2>{title}</h2>}
        <button className="icon-btn" type="button" aria-label={t("close")} onClick={close}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Spinner() {
  return (
    <span className="spinner" role="status">
      <LoaderCircle size={20} />
    </span>
  );
}
export function Empty({
  icon,
  title,
  detail,
  children,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <span>{icon}</span>
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
      {children}
    </div>
  );
}
export function State({ value }: { value: string }) {
  const { t } = useStudio();
  return (
    <span className={"state " + value}>
      <i />
      {t(value)}
    </span>
  );
}
export const networks: Network[] = ["instagram", "facebook", "youtube", "tiktok", "linkedin"];
export const networkLabels = {
  instagram: "Instagram",
  facebook: "Facebook",
  youtube: "YouTube",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
};
export function NetworkIcon({ network, size = 24 }: { network: Network; size?: number }) {
  return (
    <span
      className={"network " + network}
      style={{ width: size, height: size }}
      role="img"
      title={networkLabels[network]}
      aria-label={networkLabels[network]}
    >
      <svg viewBox="0 0 24 24" fill="white" width="76%" height="76%">
        {network === "instagram" ? (
          <>
            <rect
              x="3"
              y="3"
              width="18"
              height="18"
              rx="5.5"
              stroke="white"
              strokeWidth="2.1"
              fill="none"
            />
            <circle cx="12" cy="12" r="4.3" stroke="white" strokeWidth="2.1" fill="none" />
            <circle cx="17.5" cy="6.6" r="1.25" />
          </>
        ) : network === "facebook" ? (
          <path d="M14 24V14.6h3.3l.6-3.9H14V8.1c0-1.2.6-2.1 2.2-2.1h1.9V2.6c-1-.2-2.1-.3-3-.3-3.3 0-5.5 2-5.5 5.6v2.8H6v3.9h3.6V24Z" />
        ) : network === "youtube" ? (
          <path
            fillRule="evenodd"
            d="M5 4.5a54 54 0 0 1 14 0c2 .2 3.2 1.4 3.5 3.5.4 3 .4 5 0 8-.3 2-1.5 3.3-3.5 3.5a54 54 0 0 1-14 0C3 19.3 1.8 18 1.5 16a31 31 0 0 1 0-8C1.8 6 3 4.7 5 4.5ZM10 8v8l6.5-4Z"
          />
        ) : network === "linkedin" ? (
          <path d="M3.2 8.6h4v12.6h-4ZM5.2 2.6a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6ZM9.8 8.6h3.8v1.8c.6-1.1 2-2.1 4-2.1 4 0 4.7 2.6 4.7 6v6.9h-4v-6.1c0-1.5 0-3.3-2-3.3s-2.4 1.6-2.4 3.2v6.2H9.8Z" />
        ) : (
          <path d="M14 2h3.3c.4 2.7 1.9 4.4 4.7 4.9v3.6c-1.7 0-3.5-.7-5-1.8v7c0 8.9-13.6 9.1-13.6.1 0-4.1 3.3-7.3 7.6-6.7v3.8c-5.2-.8-5.2 6.5-.8 6.1 1.7-.1 2.8-1.5 2.8-3.2V2Z" />
        )}
      </svg>
    </span>
  );
}
const formats = new Map<string, Intl.DateTimeFormat>();
export function dateLabel(
  instant: string | Date,
  language: Language,
  timezone: string,
  options: Intl.DateTimeFormatOptions = {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  },
) {
  const key = JSON.stringify([language, timezone, options]);
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(language === "es" ? "es-ES" : "en-GB", {
      timeZone: timezone,
      ...options,
    });
    if (formats.size >= 32) formats.delete(formats.keys().next().value!);
    formats.set(key, format);
  }
  return format.format(new Date(instant));
}
export function MediaThumb({ id, large = false }: { id?: string; large?: boolean }) {
  return id ? (
    <img alt="" className={large ? "thumb large" : "thumb"} src={"/api/media/" + id} loading="lazy" />
  ) : (
    <span className="thumb placeholder">
      <ImageIcon size={20} />
    </span>
  );
}
export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
const supportedZones = Intl.supportedValuesOf("timeZone");
export function ZoneSelect({
  value,
  change,
  t,
}: {
  value: string;
  change: (zone: string) => void;
  t: Translator;
}) {
  const zones = Array.from(new Set([value, "UTC", ...supportedZones]));
  return (
    <Group label={t("timezone")}>
      <select value={value} onChange={(event) => change(event.target.value)}>
        {zones.map((zone) => (
          <option key={zone}>{zone}</option>
        ))}
      </select>
    </Group>
  );
}
