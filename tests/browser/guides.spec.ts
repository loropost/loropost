import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { root, secret, standalone } from "./standalone";

const guides = "/api/connect/guides";
const origin = { Origin: root };
const networkNames = ["Instagram", "Facebook", "YouTube", "TikTok"];
async function begin(page: Page, code: string, simulated: boolean, withPolicy = false) {
  if (withPolicy) await page.goto("/?setup");
  const acceptedPolicy = withPolicy
    ? await page.locator("input[name=acceptedPolicy]").inputValue()
    : undefined;
  const session = await page.request.post(root + "/api/session", {
    headers: origin,
    data: { action: "setup", email: "owner@example.invalid", password: secret(), code, acceptedPolicy },
  });
  expect(session.status()).toBe(200);
  const brand = await page.request.post(root + "/api/v1/create_brand", {
    headers: origin,
    data: { name: "Palm Atlas", requestId: randomUUID(), timezone: "Europe/Madrid", simulated },
  });
  expect(brand.status()).toBe(200);
  await page.goto("/#connections");
  await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
}
async function capture(page: Page, label: string) {
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: ".local/" + label + ".png", animations: "disabled" });
}
test("owner can resume four provider guides, copy the exact callback, and keep demo actions separate", async ({
  page,
}) => {
  const app = await standalone();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  try {
    let authorizations = 0;
    page.on("request", (request) => {
      if (request.url().endsWith("/connect/start")) authorizations++;
    });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (value: string) => {
            document.body.dataset.clip = value;
          },
        },
      });
    });
    const denied = await page.request.post(guides, { headers: origin, data: {} });
    expect(denied.status()).toBe(401);
    await begin(page, app.setupCode, true);
    await expect(page.locator(".guide-tile")).toHaveCount(4);
    await capture(page, "guides");
    const check = await page.request.post(guides, { headers: origin, data: {} });
    expect(check.status()).toBe(200);
    expect(check.headers()["cache-control"]).toContain("no-store");
    expect((await check.json()).items).toHaveLength(4);
    expect(
      (
        await page.request.post(guides, { headers: { Origin: "https://other.invalid" }, data: {} })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.post(guides, { headers: origin, data: { network: "facebook", step: 6 } })
      ).status(),
    ).toBe(400);
    const dialog = page.getByRole("dialog");
    for (const name of networkNames) {
      const tile = page.getByRole("article", { name, exact: true });
      const network = name.toLowerCase();
      await tile.getByRole("button", { name: "Start guide · " + name }).click();
      await expect(dialog).toHaveAccessibleName("Setup guide for " + name);
      await expect(dialog).toContainText("Step 1 of 5");
      if (name === "Instagram") await capture(page, "guide-start");
      await dialog.getByRole("button", { name: "Create the app" }).click();
      await expect(dialog.getByRole("link", { name: "Open console" })).toHaveAttribute(
        "target",
        "_blank",
      );
      if (name === "YouTube") {
        await expect(dialog.getByRole("link", { name: "YouTube Analytics API" })).toBeVisible();
        await capture(page, "guide-google");
      }
      await dialog.getByRole("button", { name: "See URLs" }).click();
      const callback = root + "/api/connect/callback/" + network;
      await expect(dialog.getByText(callback, { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Copy · OAuth redirect URI" }).click();
      await expect(page.locator("body")).toHaveAttribute("data-clip", callback);
      if (name !== "YouTube") await expect(dialog).toContainText(root + "/api/webhooks/" + network);
      if (name === "Instagram") await capture(page, "guide-urls");
      await dialog.getByRole("button", { name: "Configure server" }).click();
      await expect(dialog).toContainText(network.toUpperCase() + "_CLIENT_SECRET");
      await dialog.getByRole("button", { name: "Railway", exact: true }).click();
      await expect(dialog.getByRole("link", { name: "Open Railway" })).toBeVisible();
      await expect(dialog.locator("input")).toHaveCount(0);
      if (name === "TikTok") {
        await capture(page, "guide-railway");
        await dialog.getByRole("button", { name: "Show more in this step" }).click();
        await expect
          .poll(() => dialog.locator(".guide-scroll").evaluate((el) => el.scrollTop))
          .toBeGreaterThan(50);
      }
      await dialog.getByRole("button", { name: "Review connection" }).click();
      await expect(dialog).toContainText("Review missing settings");
      await dialog.getByRole("button", { name: "Check again" }).click();
      await expect(dialog).toContainText("Server status updated");
      if (name === "Facebook") await capture(page, "guide-final");
      await dialog.getByRole("button", { name: "Back", exact: true }).click();
      await expect(dialog).toContainText("Saved");
      await page.keyboard.press("Escape");
      await expect(tile).toContainText("Step 4/5");
    }
    expect(authorizations).toBe(0);
    await page.reload();
    await page.getByRole("button", { name: "Language" }).click();
    await expect(page.getByRole("heading", { name: "Guías de configuración" })).toBeVisible();
    await capture(page, "guias-es");
    await page.getByRole("button", { name: "Continuar guía · Instagram" }).click();
    await expect(dialog).toContainText("Paso 4 de 5");
    await dialog.getByRole("button", { name: /^3\. URL/ }).click();
    await expect(dialog).toContainText("instagram_business_content_publish");
    for (const width of [1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 635 : 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const overflow = await dialog.evaluate((node) =>
        [
          node,
          ...node.querySelectorAll(".guide-scroll,.guide-layout,.guide-main,.guide-footer,.guide-rail"),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
      );
      expect(overflow, "overflow at width " + width).toEqual([]);
      if (width === 390 || width === 320) await capture(page, "guia-" + width);
    }
    await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "guias-mobile");
    await page.getByRole("button", { name: "Añadir simulada · Facebook" }).click();
    await expect(dialog.locator("select[name=behavior]")).toBeVisible();
    expect(authorizations).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});

test("disconnect removes an account from destinations and preserves existing drafts", async ({
  page,
}) => {
  const app = await standalone();
  try {
    await begin(page, app.setupCode, true);
    await page.getByRole("button", { name: "Add simulated account · YouTube" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill("Lagoon Films");
    await dialog.getByRole("button", { name: "Add account" }).click();
    const row = page.locator(".connection-row");
    await expect(row).toContainText("Lagoon Films");
    await page.getByRole("button", { name: "New post", exact: true }).click();
    await dialog.getByPlaceholder("Give your post a title").fill("Morning swim");
    await dialog.getByRole("button", { name: /Lagoon Films/ }).click();
    await dialog.getByRole("button", { name: "Save draft" }).click();
    await expect(dialog).toHaveCount(0);
    page.once("dialog", async (confirmation) => {
      expect(confirmation.message()).toContain("YouTube · Lagoon Films");
      await confirmation.dismiss();
    });
    const disconnect = row.getByRole("button", { name: "Disconnect" });
    await disconnect.click();
    await expect(row).toContainText("Lagoon Films");
    page.once("dialog", (confirmation) => confirmation.accept());
    await disconnect.click();
    await expect(page.getByRole("status")).toHaveText("Account disconnected");
    await expect(row).toHaveCount(0);
    await expect(page.getByText("Add a destination before creating your first post.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Add a destination before creating your first post.")).toBeVisible();
    await page.getByRole("link", { name: "Overview" }).click();
    await expect(page.getByText("No accounts connected")).toBeVisible();
    await page.locator(".metric.drafts").click();
    await page.locator(".post-row").filter({ hasText: "Morning swim" }).click();
    await dialog.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(dialog.getByPlaceholder("Give your post a title")).toHaveValue("Morning swim");
    await dialog.getByRole("button", { name: /Disconnected/ }).click();
    await expect(dialog.locator(".variant")).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("the guide waits for an explicit handoff and only offers real brands", async ({ page }) => {
  const app = await standalone(false, false, { localYouTube: true });
  try {
    const starts: { brandId: string; network: string }[] = [];
    await page.route("**/api/connect/start", async (route) => {
      starts.push(route.request().postDataJSON());
      const response = await route.fetch({ maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const url = new URL((await response.json()).url);
      expect(url.origin).toBe("https://accounts.google.com");
      expect(url.searchParams.get("redirect_uri")).toBe(root + "/api/connect/callback/youtube");
      expect(url.searchParams.get("client_id")).toBe("local-only.example.invalid");
      expect(url.searchParams.has("client_secret")).toBe(false);
      await route.fulfill({ json: { url: root + "/?return=mock#home" } });
    });
    await begin(page, app.setupCode, true, true);
    await page.getByRole("button", { name: "Review guide · YouTube" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Step 5 of 5")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Connect YouTube" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Create a live brand" }).click();
    await dialog.locator("input[name=name]").fill("Ocean Avenue");
    await dialog.getByRole("button", { name: "Create brand" }).click();
    const target = dialog.getByRole("combobox", { name: "Connect to this brand" });
    await expect(target.locator("option:checked")).toHaveText("Ocean Avenue");
    await expect(target).not.toContainText("Palm Atlas");
    const brandId = await target.inputValue();
    expect(starts).toHaveLength(0);
    await dialog.getByRole("button", { name: "Connect YouTube" }).click();
    await page.waitForURL("**/?return=mock#home");
    await expect(page.getByRole("button", { name: "Switch brand" })).toContainText("Ocean Avenue");
    expect(starts).toEqual([{ brandId, network: "youtube" }]);
    expect(await page.evaluate(() => localStorage.getItem("brandId"))).toBe(brandId);
    expect((await app.db.query("SELECT 1 FROM social_accounts")).rowCount).toBe(0);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await app.close();
  }
});

test("Cloud ignores client overrides, has no server guides and keeps the normal connections page", async ({
  page,
}) => {
  const app = await standalone(false, false, { mode: "cloud", localYouTube: true });
  try {
    const path = guides + "?mode=self-hosted";
    expect((await page.request.post(path, { headers: origin, data: {} })).status()).toBe(404);
    let requests = 0;
    page.on("request", (r) => {
      if (r.url().includes(guides)) requests++;
    });
    await page.addInitScript(() => localStorage.setItem("DEPLOYMENT_MODE", "self-hosted"));
    await begin(page, app.setupCode, false, true);
    for (const [name, href] of [
      ["Request data deletion", "https://studio.example.invalid/remove"],
      ["YouTube Terms of Service", "https://www.youtube.com/t/terms"],
      ["Google Privacy Policy", "https://policies.google.com/privacy"],
      ["Manage Google permissions", "https://myaccount.google.com/connections"],
    ]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    }
    await expect(page.locator(".connection-grid .connection")).toHaveCount(4);
    await expect(page.locator(".guide-shelf")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Server setup required");
    await expect(
      page
        .locator(".connection")
        .filter({ hasText: "YouTube" })
        .getByRole("button", { name: "Connect" }),
    ).toBeEnabled();
    await expect(
      page.locator(".connection").filter({ hasText: "Instagram" }).getByRole("button"),
    ).toBeDisabled();
    await page.getByRole("switch", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(requests).toBe(0);
    for (const data of [{}, { network: "instagram", step: 3 }]) {
      const result = await page.request.post(path, {
        headers: { ...origin, "X-Deployment-Mode": "self-hosted" },
        data,
      });
      expect(result.status()).toBe(404);
      expect(await result.text()).not.toContain("LIVE_PROVIDERS");
    }
    expect((await app.db.query("SELECT 1 FROM provider_guide_progress")).rowCount).toBe(0);
  } finally {
    await app.close();
  }
});
