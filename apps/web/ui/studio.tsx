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
  SquareTerminal,
  MessageCircle,
  Workflow,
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
  calendarViews,
  type CalendarView,
  type StudioContext,
  type Language,
  type Page,
  type Editor,
  type Overview,
} from "./common";
import { CloudLogin, type CloudState } from "./cloud-login";
const CloudConsole = dynamic(() => import("./cloud-console").then((m) => m.CloudConsole), {
  loading: Spinner,
});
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
const Comments = dynamic(() => import("./comments").then((module) => module.Comments), {
  loading: Spinner,
});
const Automation = dynamic(() => import("./automation").then((module) => module.Automation), {
  loading: Spinner,
});
const Access = dynamic(() => import("./access").then((module) => module.Access), { loading: Spinner });
const Authorize = dynamic(() => import("./authorize").then((module) => module.Authorize), {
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
  comments: Comments,
  automation: Automation,
  analytics: Analytics,
  connections: Connections,
  access: Access,
  settings: Settings,
};
const icons = {
  home: LayoutDashboard,
  calendar: CalendarDays,
  library: Images,
  comments: MessageCircle,
  automation: Workflow,
  analytics: ChartNoAxesCombined,
  connections: Cable,
  access: SquareTerminal,
  settings: Settings2,
};
type Catalog = { items: Brand[]; demoEnabled: boolean; liveNetworks: Network[] };
type Props = {
  directTikTok: boolean;
  providerGuides: boolean;
  chatgptPluginId?: string;
  cloud?: CloudState;
  initialLanguage: Language;
  email?: string;
  setup: boolean;
  source: string;
};
export function Studio({ initialLanguage, email, setup, ...dashboard }: Props) {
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
  const hosted = dashboard.cloud;
  if (hosted) {
    if (!email || !hosted.account)
      return (
        <CloudLogin cloud={hosted} language={language} change={change} source={dashboard.source} />
      );
    if (!hosted.account.current.enabled || hosted.view)
      return (
        <CloudConsole
          cloud={hosted}
          language={language}
          change={change}
          source={dashboard.source}
          email={email}
        />
      );
  }
  if (!email) return <SignIn t={t} setup={setup} language={language} change={change} />;
  return <Dashboard {...dashboard} email={email} language={language} change={change} />;
}
function Dashboard({
  cloud,
  directTikTok,
  providerGuides,
  chatgptPluginId,
  email,
  language,
  change,
  source,
}: {
  directTikTok: boolean;
  providerGuides: boolean;
  chatgptPluginId?: string;
  email: string;
  language: Language;
  change: (locale: Language) => void;
  source: string;
  cloud?: CloudState;
}) {
  const t = translator(language);
  const role = cloud?.account?.current.role;
  const manage = !role || role === "owner" || role === "admin";
  const canEdit = role !== "viewer";
  const mayView = (name: Page) =>
    manage ||
    ["calendar", "home", "analytics", "comments"].includes(name) ||
    (canEdit && ["library", "automation"].includes(name));
  const [catalog, setCatalog] = useState<Catalog>(),
    [selected, setSelected] = useState("");
  const [calendarView, setCalendarView] = useState<CalendarView>();
  const [calendarVisit, setCalendarVisit] = useState(0);
  const [page, setPage] = useState<Page>("home"),
    [menu, setMenu] = useState(false),
    [selector, setSelector] = useState(false);
  const [editor, setEditor] = useState<Editor>(),
    [postId, setPostId] = useState(""),
    [creating, setCreating] = useState(false);
  const [version, setVersion] = useState(0),
    [toast, setToast] = useState<{ message: string; error?: boolean }>();
  const [data, setData] = useState<{ brandId: string; accounts: Account[]; overview: Overview }>();
  const [catalogError, setCatalogError] = useState(""),
    [dataError, setDataError] = useState(""),
    [query, setQuery] = useState("");
  const problem = catalogError || dataError;
  const brand = catalog?.items.find((brand) => brand.id === selected) ?? catalog?.items[0];
  const brandId = brand?.id;
  const refresh = useCallback(() => setVersion((previous) => previous + 1), []);
  const notify = useCallback((message: string, error = false) => setToast({ message, error }), []);
  const logout = () =>
    void send("/api/session", { action: "logout" })
      .then(() => window.location.reload())
      .catch((error) => {
        if (error.message === "unauthorized") window.location.reload();
        else notify(t(error.message), true);
      });
  useEffect(() => {
    setSelected(localStorage.getItem("brandId") ?? "");
    setQuery(new URLSearchParams(location.search).get("authorize") ?? "");
    const handle = () => {
      const [name, view] = location.hash.slice(1).split("/");
      setCalendarView(name === "calendar" ? calendarViews.find((key) => key === view) : undefined);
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
          setCatalogError("");
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setCatalogError(error.message);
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
        if (!controller.signal.aborted) {
          setData({ brandId, accounts: accounts.items, overview });
          setDataError("");
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setDataError(error.message);
      });
    return () => controller.abort();
  }, [version, brandId]);
  function navigate(name: Page) {
    setCalendarView(undefined);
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
  if (problem && (!data || data.brandId !== brandId))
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
          {manage ? (
            <>
              <h1>{t("setupBrand")}</h1>
              <BrandForm done={chooseBrand} t={t} demoEnabled={catalog.demoEnabled} />
            </>
          ) : (
            <p>
              {language === "es"
                ? "El equipo aún no te ha asignado una marca."
                : "Your team hasn't assigned you a brand yet."}
            </p>
          )}
          {cloud && (
            <a className="text-btn" href="/?cloud=team">
              {language === "es" ? "Mi cuenta y equipo" : "Account and team"}
            </a>
          )}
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
    cloudRole: role,
    email,
    brand,
    brands: catalog.items,
    accounts,
    allAccounts,
    overview,
    directTikTok,
    providerGuides,
    chatgptPluginId,
    liveNetworks: catalog.liveNetworks,
    demoEnabled: catalog.demoEnabled,
    navigate,
    calendarView,
    edit: (editor) => {
      if (!canEdit) return notify(t("forbidden"), true);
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
  const View = mayView(page) ? pages[page] : pages.home;
  const workerStatus = overview.paused
    ? "paused"
    : !overview.workerOnline
      ? "offline"
      : !overview.deliveryEnabled
        ? "deliveryOff"
        : "online";
  const workerNotice = overview.paused
    ? "allPaused"
    : !overview.workerOnline
      ? "offlineDetail"
      : !overview.deliveryEnabled
        ? "workerNoSend"
        : null;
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
                  {manage && (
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
                  )}
                </div>
              </>
            )}
          </div>
          <nav>
            {(Object.keys(pages) as Page[]).filter(mayView).map((name) => {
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
            {cloud && (
              <a href="/?cloud=team" className="cloud-rail-link">
                <span className="truncate">{cloud.account?.current.name}</span> ·{" "}
                {language === "es" ? "Equipo" : "Team"}
                {cloud.account?.invitations.length ? " (" + cloud.account.invitations.length + ")" : ""}
              </a>
            )}
            <button
              className="worker"
              onClick={() => (manage ? navigate("settings") : location.assign("/?cloud=team"))}
            >
              <i className={workerStatus === "deliveryOff" ? "paused" : workerStatus} />
              {t(workerStatus)}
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
                <small>{t(role ?? "owner")}</small>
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
            {page !== "analytics" && (
              <div className="page-title">
                <h1>{t(page)}</h1>
                {canEdit && (
                  <button
                    className="primary"
                    onClick={() => (accounts.length ? setEditor({}) : navigate("connections"))}
                  >
                    <Plus size={18} />
                    {t("newPost")}
                  </button>
                )}
              </div>
            )}
            {problem && (
              <div className="error wrap" role="alert">
                {t(problem)}
                <button className="text-btn" onClick={refresh}>
                  {t("retry")}
                </button>
              </div>
            )}
            {(workerNotice || overview.blockedDeliveries > 0) && (
              <div className="notice wrap delivery-notice" role="status">
                <AlertCircle size={17} />
                <span>{t(workerNotice ?? "blockedHelp")}</span>
                {overview.blockedDeliveries > 0 && (
                  <a
                    href="#calendar/blocked"
                    className="text-btn"
                    onClick={(event) => {
                      if (
                        calendarView === "blocked" &&
                        !event.metaKey &&
                        !event.ctrlKey &&
                        !event.shiftKey
                      )
                        setCalendarVisit((visit) => visit + 1);
                    }}
                  >
                    {t("blocked")} · {overview.blockedDeliveries.toLocaleString(language)}
                    <ArrowUpRight size={15} />
                  </a>
                )}
              </div>
            )}
            <View key={calendarView && calendarView + calendarVisit} />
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
          <Authorize
            query={query}
            close={() => {
              setQuery("");
              history.replaceState({}, "", "/" + location.hash);
            }}
          />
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
