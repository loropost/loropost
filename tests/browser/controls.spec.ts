import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { root, standalone, secret } from "./standalone";

test("the owner can find blocked posts, search variants and files, space a batch and close other sessions", async ({
  page,
}) => {
  const app = await standalone();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const post = async (path: string, data: unknown) => {
    const response = await page.request.post(root + path, { data, headers: { Origin: root } });
    expect(response.ok(), path).toBeTruthy();
    return response.json();
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const capture = async (name: string, width: number) => {
    await page.setViewportSize({ width, height: width > 600 ? 950 : 844 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((img) => img.decode().catch(() => {})));
      window.scrollTo(0, 0);
    });
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: ".local/control-" + name + ".png",
      animations: "disabled",
      fullPage: false,
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  };
  try {
    const email = "sample@example.invalid",
      password = secret();
    await post("/api/session", { action: "setup", email, password, code: app.setupCode });
    const { id: brandId } = await post("/api/v1/create_brand", {
      requestId: randomUUID(),
      name: "Palm Atlas",
      timezone: "Europe/Madrid",
      simulated: true,
      examples: true,
    });
    const api = (name: string, args = {}) => post("/api/v1/" + name, { brandId, ...args });
    const accounts = (await api("list_accounts")).items;
    const accountId = accounts[0].id;
    await api("pause_account", { accountId, paused: true, requestId: randomUUID() });
    await page.goto("/");
    const alert = page.getByRole("link", { name: /Blocked deliveries/ });
    await alert.click();
    await expect(page.getByLabel("Status", { exact: true })).toHaveValue("blocked");
    await expect(page.locator(".agenda-row").first()).toContainText("Account paused");
    await capture("blocked", 1440);
    const search = page.getByRole("searchbox");
    await search.fill("sailboat");
    await expect(page.locator(".agenda-row")).toHaveCount(1);
    await expect(page.locator(".agenda-row")).toContainText("Last light in the bay");
    await search.fill("absent 1024");
    await expect(page.getByText("No posts match these filters")).toBeVisible();
    await button("Reset filters").click();
    await expect(page.locator(".agenda-row")).toHaveCount(20);
    await button("Language").click();
    await expect(search).toHaveAttribute("placeholder", "Buscar publicaciones o canales");
    await capture("calendar-mobile", 390);
    await page.setViewportSize({ width: 1400, height: 950 });
    await page.locator('a[href="#calendar/blocked"]').click();
    await expect(page.locator(".agenda-row").first()).toContainText("Cuenta en pausa");
    await capture("blocked-es", 1440);
    await button("Idioma").click();
    await api("pause_account", { accountId, paused: false, requestId: randomUUID() });
    await page.reload();
    await expect(alert).toHaveCount(0);
    await button("Schedule in bulk").click();
    const modal = page.getByRole("dialog");
    await modal.getByRole("checkbox").nth(0).check();
    await modal.getByRole("checkbox").nth(1).check();
    const times = modal.locator('input[type="datetime-local"]');
    const first = new Date(Date.now() + 72 * 3600000);
    first.setUTCHours(13, 15, 0, 0);
    await times.first().fill(first.toISOString().slice(0, 16));
    await modal.getByLabel("Time between posts").selectOption("30");
    await modal.getByRole("button", { name: "Apply interval" }).click();
    await expect(times.nth(1)).toHaveValue(first.toISOString().slice(0, 11) + "13:45");
    await capture("batch", 1280);
    await modal.getByRole("button", { name: "Review (2)" }).click();
    await expect(modal.getByRole("button", { name: "Confirm (2)" })).toBeEnabled();
    await modal.getByRole("button", { name: "Confirm (2)" }).click();
    await expect(modal).toHaveCount(0);
    await page.getByRole("link", { name: "Media library" }).click();
    await expect(page.locator(".media-tile")).toHaveCount(6);
    await search.fill("DUSK");
    await expect(page.locator(".media-tile")).toHaveCount(1);
    await expect(page.locator(".media-tile")).toContainText("dusk.jpg");
    await page.getByLabel("Format", { exact: true }).selectOption("video");
    await expect(page.getByText("No files match these filters")).toBeVisible();
    await button("Reset filters").click();
    await expect(page.locator(".media-tile")).toHaveCount(6);
    await page.getByLabel("Sort by").selectOption("largest");
    await capture("library", 1440);
    await capture("library-mobile", 360);
    await page.setViewportSize({ width: 1400, height: 900 });
    const invalid = await page.request.post(root + "/api/session", {
      headers: { Origin: root, "Content-Type": "application/json" },
      data: "null",
    });
    expect(invalid.status()).toBe(400);
    const refused = await page.request.post(root + "/api/session", {
      headers: { Origin: root },
      data: { action: "login", email, password: secret() },
    });
    expect(refused.status()).toBe(401);
    for (let i = 0; i < 2; i++) {
      const second = await fetch(root + "/api/session", {
        method: "POST",
        headers: { Origin: root, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "login", email, password }),
      });
      expect(second.status).toBe(200);
    }
    await page.getByRole("link", { name: "Settings" }).click();
    await button("Sessions").click();
    await expect(page.locator(".session-entry")).toHaveCount(3);
    page.once("dialog", (dialog) => dialog.accept());
    await button("Sign out other sessions").click();
    await expect(page.locator(".session-entry")).toHaveCount(1);
    await button("Access history").click();
    await page.getByLabel("Access type").selectOption("session");
    await expect(page.getByText("Password sign-in")).toHaveCount(2);
    await capture("audit", 1440);
    await page.getByLabel("Result", { exact: true }).selectOption("error");
    await expect(page.locator(".audit-entry")).toHaveCount(1);
    await expect(page.locator(".audit-entry")).toContainText("Failed sign-in");
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
