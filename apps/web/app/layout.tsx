import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/manrope/index.css";
import { ThemeProvider } from "../ui/theme";
import "./style.css";
import "../ui/cloud.css";
export const metadata: Metadata = {
  title: "LoroPost",
  description: "Plan, publish and measure across your social channels.",
  robots: { index: false, follow: false },
};
async function language() {
  const preference = (await cookies()).get("language")?.value;
  const locale = preference ?? (await headers()).get("accept-language")?.split(",")[0] ?? "en";
  return locale.startsWith("es") ? "es" : "en";
}
export default async function Layout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get("theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang={await language()} data-theme={theme}>
      <body>
        <ThemeProvider initial={theme}>{children}</ThemeProvider>
      </body>
    </html>
  );
}
