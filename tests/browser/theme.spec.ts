import { test, expect } from "@playwright/test";
import { root, secret, standalone } from "./standalone";

test("light is the default, the accessible theme switch persists from login through the studio", async ({
  page,
  context,
}) => {
  const app = await standalone();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const toggle = page.getByRole("switch", { name: /^Dark mode$|^Modo oscuro$/ });
  const html = page.locator("html");
  const check = async (theme: "dark" | "light") => {
    await expect(html).toHaveAttribute("data-theme", theme);
    await expect(html).toHaveCSS("color-scheme", theme);
    await expect(toggle).toHaveAttribute("aria-checked", String(theme === "dark"));
    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      theme === "light" ? "rgb(246, 248, 247)" : "rgb(14, 23, 24)",
    );
  };
  const capture = async (label: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((img) => img.decode().catch(() => {})));
    });
    await page.mouse.move(0, 0);
    await page.screenshot({ path: ".local/" + label + ".png", animations: "disabled" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      await page.evaluate(() => window.innerWidth),
    );
  };
  try {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.goto("/");
    await check("light");
    await expect(toggle).toHaveAttribute("title", "Switch to dark mode");
    await expect(toggle).toBeEnabled();
    await expect(page.getByRole("button", { name: "Español" })).toBeEnabled();
    await toggle.focus();
    await page.keyboard.press("Space");
    await check("dark");
    await expect(toggle).toHaveAttribute("title", "Switch to light mode");
    await page.emulateMedia({ colorScheme: "light" });
    await check("dark");
    await page.reload();
    await check("dark");
    const preference = (await context.cookies(root)).find((item) => item.name === "theme");
    expect(preference).toMatchObject({ value: "dark", sameSite: "Lax", path: "/" });
    const response = await page.request.get("/");
    expect((await response.text()).match(/<html [^>]+>/)?.[0]).toContain('data-theme="dark"');
    await capture("dark-signin");
    await page.setViewportSize({ width: 320, height: 680 });
    await capture("dark-signin-phone");
    await page.getByLabel("Email address").fill("lea@example.invalid");
    await page.locator("input[name=password]").fill(secret());
    await page.locator("input[name=code]").fill(app.setupCode);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByPlaceholder("Senda Studio")).toBeVisible();
    await check("dark");
    await capture("dark-setup");
    await page.getByPlaceholder("Senda Studio").fill("Palm Atlas");
    await page.getByRole("checkbox", { name: /Start with four/ }).check();
    await page.getByRole("button", { name: "Create brand" }).click();
    await expect(page.locator(".post-row img")).toHaveCount(6);
    await check("dark");
    await expect(toggle).toBeInViewport();
    await expect(page.locator(".short-date")).toBeVisible();
    await capture("dark-320");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("dark-phone");
    await page.setViewportSize({ width: 1440, height: 1040 });
    await capture("dark-en");
    await page.getByRole("button", { name: "Language" }).click();
    await expect(toggle).toHaveAccessibleName("Modo oscuro");
    await check("dark");
    await capture("dark-es");
    await page.getByRole("link", { name: /Calendario/ }).click();
    await expect(page.locator(".date-cell").first()).toBeVisible();
    await capture("dark-calendar");
    await page.getByRole("link", { name: "Analíticas" }).click();
    await expect(page.locator(".chart .ins-curve")).toHaveCount(4);
    await expect(page.locator(".chart .ins-curve").first().locator("circle")).toHaveCount(30);
    await capture("dark-analytics");
    await page.getByRole("link", { name: "Conexiones" }).click();
    await expect(page.locator(".guide-tile")).toHaveCount(5);
    await capture("dark-guides");
    await page.getByRole("button", { name: "Empezar guía · Instagram" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCSS("background-color", "rgb(22, 35, 36)");
    await capture("dark-instagram");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture("dark-guide-phone");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.getByRole("link", { name: "Ajustes" }).click();
    await expect(
      page.getByPlaceholder("Senda Studio").or(page.locator("input[name=name]")).first(),
    ).toBeVisible();
    await capture("dark-settings");
    await page.getByRole("button", { name: "Nueva publicación" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await capture("dark-editor");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.reload();
    await check("dark");
    await expect(toggle).toHaveAccessibleName("Modo oscuro");
    await expect(toggle).toHaveAttribute("title", "Activar modo claro");
    await toggle.click();
    await check("light");
    await page.reload();
    await check("light");
    await context.addCookies([{ name: "theme", value: "invalid", url: root }]);
    await page.reload();
    await check("light");
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
