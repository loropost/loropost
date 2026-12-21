"use client";
import { ThemeSwitch } from "./theme";
import { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import {
  LayoutDashboard,
  CalendarDays,
  Images,
  ChartNoAxesCombined,
  Cable,
  Settings2,
  Plus,
  ChevronDown,
  LogOut,
  Menu,
  X,
  Check,
  AlertCircle,
  ArrowUpRight,
  Globe2,
  ShieldCheck,
} from "lucide-react";
import type { Brand, Network, Account } from "@loro/contracts/index";
import {
  Logo,
  Context,
  api,
  send,
  Spinner,
  Modal,
  translator,
  LanguageSwitch,
  dateLabel,
  type StudioContext,
  type Language,
  type Page,
  type Editor,
  type Overview,
} from "./common";
import { BrandForm, SignIn } from "./auth";
import { Home } from "./home";
const Calendar = dynamic(() => import("./calendar").then((module) => module.Calendar), {
  loading: Spinner,
});
const Library = dynamic(() => import("./library").then((module) => module.Library), {
  loading: Spinner,
});
const Analytics = dynamic(() => import("./analytics").then((module) => module.Analytics), {
  loading: Spinner,
});
const Settings = dynamic(() => import("./settings").then((module) => module.Settings), {
  loading: Spinner,
});
const Connections = dynamic(() => import("./connections").then((module) => module.Connections), {
  loading: Spinner,
});
const Composer = dynamic(() => import("./composer").then((module) => module.Composer), {
  loading: Spinner,
});
const Detail = dynamic(() => import("./detail").then((module) => module.Detail), { loading: Spinner });
const pages = {
  home: Home,
  calendar: Calendar,
  library: Library,
  analytics: Analytics,
  connections: Connections,
  settings: Settings,
};
const icons = {
  home: LayoutDashboard,
  calendar: CalendarDays,
  library: Images,
  analytics: ChartNoAxesCombined,
  connections: Cable,
  settings: Settings2,
};
type Catalog = { items: Brand[]; demoEnabled: boolean; liveNetworks: Network[] };
type Props = {
  providerGuides: boolean;
  initialLanguage: Language;
  email?: string;
  setup: boolean;
  source: string;
};
export function Studio({ initialLanguage, email, setup, source, providerGuides }: Props) {
  const [language, setLocale] = useState(initialLanguage);
  const t = translator(language);
  function change(next: Language) {
    setLocale(next);
    document.documentElement.lang = next;
    document.cookie =
      "language=" +
      next +
      "; Path=/; Max-Age=31536000; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
  }
  if (!email) return <SignIn t={t} setup={setup} language={language} change={change} />;
  return (
    <Dashboard
      providerGuides={providerGuides}
      email={email}
      language={language}
      change={change}
      source={source}
    />
  );
}
function Dashboard({
  providerGuides,
  email,
  language,
  change,
  source,
}: {
  providerGuides: boolean;
  email: string;
  language: Language;
  change: (locale: Language) => void;
  source: string;
}) {
  const t = translator(language);
  const [catalog, setCatalog] = useState<Catalog>(),
    [selected, setSelected] = useState("");
  const [page, setPage] = useState<Page>("home"),
    [menu, setMenu] = useState(false),
    [selector, setSelector] = useState(false);
  const [editor, setEditor] = useState<Editor>(),
    [postId, setPostId] = useState(""),
    [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0),
    [toast, setToast] = useState<{ message: string; error?: boolean }>();
  const [data, setData] = useState<{ brandId: string; accounts: Account[]; overview: Overview }>();
  const [problem, setProblem] = useState(""),
    [query, setQuery] = useState("");
  const brand = catalog?.items.find((brand) => brand.id === selected) ?? catalog?.items[0];
  const brandId = brand?.id;
  const refresh = useCallback(() => setVersion((previous) => previous + 1), []);
  const notify = useCallback((message: string, error = false) => setToast({ message, error }), []);
  const logout = () =>
    void send("/api/session", { action: "logout" }).finally(() => window.location.reload());
  useEffect(() => {
    setSelected(localStorage.getItem("brandId") ?? "");
    setQuery(new URLSearchParams(location.search).get("authorize") ?? "");
    const handle = () => {
      const name = location.hash.slice(1);
      setPage(Object.hasOwn(pages, name) ? (name as Page) : "home");
      setMenu(false);
      setSelector(false);
    };
    handle();
    window.addEventListener("hashchange", handle);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    const timer = setInterval(onVisible, 30000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("hashchange", handle);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toast.error ? 7500 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const controller = new AbortController();
    void api<Catalog>("list_brands", {}, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setCatalog(result);
          setProblem("");
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setProblem(error.message);
      });
    return () => controller.abort();
  }, [version]);
  useEffect(() => {
    if (!brandId) return;
    const controller = new AbortController();
    void Promise.all([
      api<{ items: Account[] }>("list_accounts", { brandId }, controller.signal),
      api<Overview>("get_overview", { brandId }, controller.signal),
    ])
      .then(([accounts, overview]) => {
        if (!controller.signal.aborted) setData({ brandId, accounts: accounts.items, overview });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setProblem(error.message);
      });
    return () => controller.abort();
  }, [version, brandId]);
  function navigate(name: Page) {
    location.hash = name;
    setPage(name);
    setMenu(false);
    setSelector(false);
    window.scrollTo(0, 0);
  }
  function chooseBrand(id: string) {
    localStorage.setItem("brandId", id);
    setSelected(id);
    setCreating(false);
    setEditor(undefined);
    setPostId("");
    setSelector(false);
    setMenu(false);
    navigate("home");
    refresh();
  }
  if (problem && !data)
    return (
      <main className="center">
        <p role="alert">{t(problem)}</p>
        <button className="secondary" onClick={refresh}>
          {t("retry")}
        </button>
      </main>
    );
  if (catalog && !catalog.items.length)
    return (
      <main className="center setup">
        <div className="card setup-card">
          <header>
            <Logo />
            <div className="display-controls">
              <ThemeSwitch t={t} />
              <LanguageSwitch language={language} change={change} />
            </div>
          </header>
          <h1>{t("setupBrand")}</h1>
          <BrandForm done={chooseBrand} t={t} demoEnabled={catalog.demoEnabled} />
        </div>
      </main>
    );
  if (!brand || !catalog || !data || data.brandId !== brand.id)
    return (
      <main className="center">
        <Spinner />
      </main>
    );
  const { overview } = data;
  const allAccounts = data.accounts.map((account) =>
    account.state === "disconnected" ? { ...account, name: t("disconnected") } : account,
  );
  const accounts = allAccounts.filter((account) => account.state !== "disconnected");
  const value: StudioContext = {
    language,
    t,
    setLanguage: change,
    email,
    brand,
    brands: catalog.items,
    accounts,
    allAccounts,
    overview,
    providerGuides,
    liveNetworks: catalog.liveNetworks,
    demoEnabled: catalog.demoEnabled,
    navigate,
    edit: (editor) => {
      setPostId("");
      setEditor(editor);
    },
    inspect: (id) => {
      setEditor(undefined);
      setPostId(id);
    },
    notify,
    refresh,
    version,
    chooseBrand,
    newBrand: () => setCreating(true),
    logout,
  };
  const today = new Date();
  const View = pages[page];
  const params = new URLSearchParams(query);
  async function authorize(allow: boolean) {
    try {
      const result = await send<{ url: string }>("/oauth/authorize", { query, allow, brandId });
      location.assign(result.url);
    } catch (error) {
      notify(t((error as Error).message), true);
    }
  }
  return (
    <Context.Provider value={value}>
      <div className="shell">
        {menu && <button className="scrim" onClick={() => setMenu(false)} aria-label={t("close")} />}
        <aside className={"rail" + (menu ? " visible" : "")}>
          <header>
            <Logo />
            <button className="icon-btn mobile" onClick={() => setMenu(false)} aria-label={t("close")}>
              <X />
            </button>
          </header>
          <div className="brand-picker">
            <button
              className="brand-button"
              aria-label={t("changeBrand")}
              aria-expanded={selector}
              onClick={() => setSelector(!selector)}
            >
              <span className="avatar">{brand.name.slice(0, 1).toUpperCase()}</span>
              <span className="truncate">{brand.name}</span>
              <ChevronDown size={16} />
            </button>
            {selector && (
              <>
                <button
                  className="dismiss"
                  aria-label={t("close")}
                  onClick={() => setSelector(false)}
                />
                <div className="popover">
                  {catalog.items.map((item) => (
                    <button key={item.id} onClick={() => chooseBrand(item.id)}>
                      {item.id === brand.id && <Check size={16} />}
                      <span className="truncate">{item.name}</span>
                      {item.simulated && <small>Demo</small>}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      setCreating(true);
                      setSelector(false);
                      setMenu(false);
                    }}
                  >
                    <Plus size={16} />
                    {t("newBrand")}
                  </button>
                </div>
              </>
            )}
          </div>
          <nav>
            {(Object.keys(pages) as Page[]).map((name) => {
              const Icon = icons[name];
              return (
                <div key={name}>
                  {(name === "home" || name === "connections") && (
                    <h4>{t(name === "home" ? "studio" : "manage")}</h4>
                  )}
                  <a
                    href={"#" + name}
                    onClick={() => navigate(name)}
                    aria-current={page === name ? "page" : undefined}
                  >
                    <Icon size={19} />
                    {t(name)}
                    {name === "calendar" && overview.scheduled > 0 && (
                      <small>{overview.scheduled}</small>
                    )}
                  </a>
                </div>
              );
            })}
          </nav>
          <div className="rail-foot">
            <button className="worker" onClick={() => navigate("settings")}>
              <i
                className={overview.paused ? "paused" : overview.workerOnline ? "online" : "offline"}
              />
              {t(overview.paused ? "paused" : overview.workerOnline ? "online" : "offline")}
            </button>
            <a href={source} target="_blank" rel="noreferrer">
              {t("source")}
              <ArrowUpRight size={14} />
            </a>
            <a href="/licenses.txt" target="_blank" rel="noreferrer">
              {t("licenses")}
              <ArrowUpRight size={14} />
            </a>
            <div className="profile">
              <span className="user-avatar">{email.slice(0, 1).toUpperCase()}</span>
              <div>
                <b className="truncate">{email.split("@")[0]}</b>
                <small>{t("owner")}</small>
              </div>
              <button
                aria-label={t("signOut")}
                title={t("signOut")}
                className="icon-btn"
                onClick={logout}
              >
                <LogOut size={17} />
              </button>
            </div>
          </div>
        </aside>
        <main className="main" key={brand.id}>
          <header className="toolbar">
            <div>
              <button
                className="icon-btn mobile"
                onClick={() => setMenu(true)}
                aria-label={t("studio")}
              >
                <Menu />
              </button>
              <span className="date">
                {dateLabel(today, language, brand.timezone, {
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </span>
              <span className="short-date">
                {dateLabel(today, language, brand.timezone, { day: "numeric", month: "short" })}
              </span>
              {brand.simulated && (
                <span className="demo-badge" title={t("sandboxHelp")}>
                  {t("simulation")}
                </span>
              )}
            </div>
            <div>
              <span className="zone">{brand.timezone.replaceAll("_", " ")}</span>
              <ThemeSwitch t={t} />
              <button
                className="quiet"
                onClick={() => change(language === "en" ? "es" : "en")}
                aria-label={t("language")}
              >
                <Globe2 size={16} />
                {language.toUpperCase()}
              </button>
            </div>
          </header>
          <div className="container">
            <div className="page-title">
              <h1>{t(page)}</h1>
              <button
                className="primary"
                onClick={() => (accounts.length ? setEditor({}) : navigate("connections"))}
              >
                <Plus size={18} />
                {t("newPost")}
              </button>
            </div>
            {problem && <div className="error">{t(problem)}</div>}
            {(overview.paused || !overview.workerOnline) && (
              <div className="notice">
                <AlertCircle size={17} />
                {t(overview.paused ? "allPaused" : "offlineDetail")}
              </div>
            )}
            <View />
          </div>
        </main>
        {creating && (
          <Modal title={t("newBrand")} close={() => setCreating(false)}>
            <div className="modal-body">
              <BrandForm
                t={t}
                demoEnabled={catalog.demoEnabled}
                done={chooseBrand}
                close={() => setCreating(false)}
              />
            </div>
          </Modal>
        )}
        {editor && <Composer editor={editor} close={() => setEditor(undefined)} />}
        {postId && <Detail id={postId} close={() => setPostId("")} />}
        {query && (
          <Modal title={t("authorization")} close={() => setQuery("")}>
            <div className="modal-body flow">
              <ShieldCheck size={32} />
              <p>
                <strong>{params.get("client_id")}</strong> {t("requests")} <strong>{brand.name}</strong>
              </p>
              <p>{params.get("redirect_uri")}</p>
              <ul>
                {(params.get("scope") || "read").split(" ").map((scope, index) => (
                  <li key={index}>{t(scope === "draft" ? "draftPermission" : scope)}</li>
                ))}
              </ul>
              <div className="actions">
                <button className="secondary" onClick={() => authorize(false)}>
                  {t("deny")}
                </button>
                <button className="primary" onClick={() => authorize(true)}>
                  {t("allow")}
                </button>
              </div>
            </div>
          </Modal>
        )}
        {toast &&
          createPortal(
            <button
              type="button"
              role={toast.error ? "alert" : "status"}
              className={"toast" + (toast.error ? " alert" : "")}
              onClick={() => setToast(undefined)}
            >
              {toast.error ? <AlertCircle /> : <Check />}
              {toast.message}
            </button>,
            Array.from(document.querySelectorAll("dialog[open]")).at(-1) ?? document.body,
          )}
      </div>
    </Context.Provider>
  );
}
