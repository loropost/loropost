"use client";
import { createContext, useContext, useState, useEffect, type ReactNode } from "react";
import { Sun, Moon } from "lucide-react";
import type { Translator } from "./common";

type Theme = "light" | "dark";
const Appearance = createContext<{ theme: Theme; toggle: () => void } | null>(null);

// The server renders the same preference on <html> for the first paint.
export function ThemeProvider({ initial, children }: { initial: Theme; children: ReactNode }) {
  const [theme, setTheme] = useState(initial);
  function apply(next: Theme) {
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }
  function toggle() {
    const next = theme === "light" ? "dark" : "light";
    apply(next);
    try {
      document.cookie =
        "theme=" +
        next +
        "; Path=/; Max-Age=31536000; SameSite=Lax" +
        (location.protocol === "https:" ? "; Secure" : "");
    } catch {
      // In a restricted browser the switch can still work for this page.
    }
  }
  useEffect(() => {
    function sync() {
      if (document.visibilityState !== "visible") return;
      try {
        const value = document.cookie.match(/(?:^|;\s*)theme=(dark|light)(?:;|$)/)?.[1];
        if (value === "dark" || value === "light") apply(value);
      } catch {
        // Keep the tab's preference when cookie access is blocked.
      }
    }
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, []);
  return <Appearance.Provider value={{ theme, toggle }}>{children}</Appearance.Provider>;
}

export function ThemeSwitch({ t, disabled = false }: { t: Translator; disabled?: boolean }) {
  const { theme, toggle } = useContext(Appearance)!;
  const dark = theme === "dark";
  return (
    <button
      type="button"
      className="icon-btn theme-switch"
      role="switch"
      disabled={disabled}
      aria-checked={dark}
      aria-label={t("darkMode")}
      title={t(dark ? "useLightMode" : "useDarkMode")}
      onClick={toggle}
    >
      {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
    </button>
  );
}
