import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { postcards } from "../../packages/core/postcards";
import { digest, seal, unseal } from "../../packages/core/security";
import { cloudHeaders, root, secret, standalone } from "./standalone";

const guides = "/api/connect/guides";
const instagramInvites = "https://www.instagram.com/accounts/manage_access/";
const instagramSwitch = "https://www.instagram.com/accounts/convert_to_professional_account/";
const origin = { Origin: root };
const networkNames = ["Instagram", "Facebook", "YouTube", "TikTok", "LinkedIn"];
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
test("owner can resume five provider guides, copy the exact callback, and keep demo actions separate", async ({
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
    await expect(page.locator(".guide-tile")).toHaveCount(5);
    await capture(page, "guides");
    const check = await page.request.post(guides, { headers: origin, data: {} });
    expect(check.status()).toBe(200);
    expect(check.headers()["cache-control"]).toContain("no-store");
    expect((await check.json()).items).toHaveLength(5);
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
      if (name === "Instagram") {
        await capture(page, "guide-start");
        await dialog.getByText("How to switch to a professional account").click();
        await expect(dialog.getByRole("link", { name: "Open Instagram setup" })).toHaveAttribute(
          "href",
          instagramSwitch,
        );
        await expect(dialog.getByText("I’ve switched · Connect")).toHaveCount(0);
        await dialog.getByText("How to switch to a professional account").click();
      }
      await dialog.getByRole("button", { name: "Create the app" }).click();
      await expect(dialog.getByRole("link", { name: "Open console" })).toHaveAttribute(
        "target",
        "_blank",
      );
      if (name === "Instagram") {
        await expect(dialog).toContainText("Unified login");
        await expect(dialog).toContainText("business portfolio");
        await expect(dialog).toContainText("Permissions and features");
        await expect(dialog).toContainText("Tester invites");
        await expect(dialog).toContainText("-IG");
        const invites = dialog.getByRole("link", { name: "Open Instagram tester invites" });
        await expect(invites).toHaveAttribute("href", instagramInvites);
        await expect(invites).toHaveAttribute("rel", "noopener noreferrer");
      }
      if (name === "YouTube") {
        await expect(dialog.getByRole("link", { name: "Test users" })).toHaveAttribute(
          "href",
          "https://console.cloud.google.com/auth/audience",
        );
        await expect(dialog.getByRole("link", { name: "YouTube Analytics API" })).toBeVisible();
        await capture(page, "guide-google");
      }
      if (name === "Facebook") {
        await expect(dialog).toContainText("User access token");
        await expect(dialog).toContainText("pages_manage_posts");
        await expect(dialog).toContainText("Facebook Login for Business");
      }
      if (name === "TikTok") await expect(dialog).toContainText("Target users → Add account");
      if (name === "LinkedIn") await expect(dialog).toContainText("Community Management API");
      await dialog.getByRole("button", { name: "See URLs" }).click();
      const callback = root + "/api/connect/callback/" + network;
      await expect(dialog.getByText(callback, { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Copy · OAuth redirect URI" }).click();
      await expect(page.locator("body")).toHaveAttribute("data-clip", callback);
      if (name !== "YouTube" && name !== "LinkedIn")
        await expect(dialog).toContainText(
          root + "/api/webhooks/" + (network === "instagram" ? "facebook" : network),
        );
      if (name === "Instagram") {
        await expect(dialog).toContainText("instagram_manage_insights");
        await expect(dialog).not.toContainText("instagram_manage_messages");
        await capture(page, "guide-urls");
      }
      await dialog.getByRole("button", { name: "Configure server" }).click();
      await expect(dialog).toContainText(network.toUpperCase() + "_CLIENT_SECRET");
      if (name === "Instagram") await expect(dialog).toContainText("INSTAGRAM_CONFIG_ID");
      if (name === "Facebook") {
        await expect(dialog).toContainText("FACEBOOK_CONFIG_ID");
        await expect(dialog).toContainText("FACEBOOK_USE_INSTAGRAM_APP");
      }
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
      if (name === "Instagram") {
        await expect(dialog).toContainText("Continue with Instagram");
        await dialog.getByText("Trouble signing in?", { exact: true }).click();
        await expect(
          dialog.getByRole("link", { name: "Open Instagram tester invites" }),
        ).toHaveAttribute("href", instagramInvites);
      } else {
        await expect(dialog.locator(`a[href="${instagramInvites}"]`)).toHaveCount(0);
      }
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
    await dialog.getByRole("button", { name: /^2\./ }).click();
    await expect(dialog).toContainText("Invitaciones para evaluadores");
    await expect(dialog.getByRole("link", { name: "Abrir invitaciones de Instagram" })).toHaveAttribute(
      "href",
      instagramInvites,
    );
    await dialog.getByRole("button", { name: /^3\. URL/ }).click();
    await expect(dialog).toContainText("instagram_content_publish");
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
    await expect(dialog.getByRole("button", { name: /Customize · Disconnected/ })).toHaveCount(0);
    await dialog.getByRole("button", { name: /Disconnected/ }).click();
    await expect(dialog.locator(".destination-toggle")).toHaveCount(0);
    await expect(dialog.getByPlaceholder("Give your post a title")).toHaveValue("Morning swim");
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

test("an existing session reviews changed policies without logging out and can add more accounts", async ({
  page,
}) => {
  const app = await standalone(false, false, { localYouTube: true, localTikTok: true });
  try {
    await begin(page, app.setupCode, false, true);
    const { id, workspace_id } = (await app.db.query("SELECT id,workspace_id FROM brands")).rows[0];
    for (const network of ["youtube", "tiktok"])
      await app.db.query(
        `WITH added AS (
      INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes)
      VALUES($1,$2,$3,$4,'fixture','{}') RETURNING id)
      INSERT INTO social_accounts(workspace_id,brand_id,grant_id,network,remote_id,name,profile_checked_at,last_synced_at,next_sync_at)
      SELECT $1,$2,id,$3,$4,$4,now(),now(),now()+interval '1 day' FROM added`,
        [workspace_id, id, network, "First " + network],
      );
    await app.db.query("UPDATE policy_acceptances SET fingerprint=repeat('a',64)");
    await page.reload();
    const sessions = async () =>
      Number((await app.db.query("SELECT count(*) FROM policy_acceptances")).rows[0].count);
    const attempted: string[] = [];
    await page.route("**/api/connect/start", async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      if (response.status() !== 200) {
        await route.fulfill({ response });
        return;
      }
      const url = new URL((await response.json()).url);
      attempted.push(url.hostname);
      if (url.hostname === "accounts.google.com") {
        expect(url.searchParams.get("prompt")).toBe("select_account consent");
        expect(url.href).not.toContain("acceptedPolicy");
      }
      await route.fulfill({ json: { url: root + "/?return=" + attempted.length + "#connections" } });
    });
    const privacy = page.getByRole("dialog", { name: "Review updated policies" });
    await page.getByRole("button", { name: "Add account · YouTube" }).click();
    await expect(privacy).toBeVisible();
    await expect(privacy.getByRole("link")).toHaveCount(2);
    await expect(privacy.getByRole("button", { name: "Accept and continue" })).toBeDisabled();
    await page.keyboard.press("Escape");
    expect(await sessions()).toBe(1);
    expect(attempted).toEqual([]);
    await page
      .getByRole("article", { name: "YouTube" })
      .getByRole("button", { name: "Review guide" })
      .click();
    const guide = page.getByRole("dialog", { name: "Setup guide for YouTube" });
    await guide.getByRole("button", { name: "Review policies" }).click();
    await expect(privacy).toBeVisible();
    await expect(privacy.getByRole("checkbox")).not.toBeChecked();
    await privacy.getByRole("checkbox").check();
    await privacy.getByRole("button", { name: "Accept and continue" }).click();
    await page.waitForURL("**/?return=1#connections");
    expect(attempted).toEqual(["accounts.google.com"]);
    expect(await sessions()).toBe(2);
    await page.getByRole("button", { name: "Language" }).click();
    await page.setViewportSize({ width: 320, height: 680 });
    await page.getByRole("button", { name: "Añadir cuenta · TikTok" }).click();
    const tt = page.getByRole("dialog", { name: "Añadir otra cuenta de TikTok" });
    await expect(tt).toContainText("non_sandbox_target");
    await expect(tt).toContainText("Target users → Add account");
    await expect(tt.getByRole("link")).toHaveAttribute(
      "href",
      "https://developers.tiktok.com/portal/apps",
    );
    expect(await tt.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(attempted).toHaveLength(1);
    await tt.getByRole("button", { name: "Continuar a TikTok" }).click();
    await page.waitForURL("**/?return=2#connections");
    expect(attempted).toEqual(["accounts.google.com", "www.tiktok.com"]);
    expect((await app.db.query("SELECT id FROM social_accounts WHERE state='active'")).rowCount).toBe(
      2,
    );
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await app.close();
  }
});

test("Cloud ignores client overrides, has no server guides and keeps the normal connections page", async ({
  page,
}) => {
  const app = await standalone(false, false, {
    mode: "cloud",
    localYouTube: true,
    localInstagram: true,
  });
  try {
    const path = guides + "?mode=self-hosted";
    expect((await page.request.post(path, { headers: origin, data: {} })).status()).toBe(404);
    let requests = 0;
    page.on("request", (r) => {
      if (r.url().includes(guides)) requests++;
    });
    await page.addInitScript(() => localStorage.setItem("DEPLOYMENT_MODE", "self-hosted"));
    expect(
      (
        await page.request.post(root + "/api/session", {
          headers: origin,
          data: { action: "setup", code: app.setupCode },
        })
      ).status(),
    ).toBe(404);
    await app.signInCloud(page);
    const context = await cloudHeaders(page);
    const brand = await page.request.post(root + "/api/v1/create_brand", {
      headers: context,
      data: {
        name: "Palm Atlas",
        requestId: randomUUID(),
        timezone: "Europe/Madrid",
        simulated: false,
      },
    });
    expect(brand.status()).toBe(200);
    await page.goto("/?return=cloud#connections");
    await expect(page.getByRole("heading", { name: "Connections", exact: true })).toBeVisible();
    for (const [name, href] of [
      ["Request data deletion", "https://studio.example.invalid/remove"],
      ["YouTube Terms of Service", "https://www.youtube.com/t/terms"],
      ["Google Privacy Policy", "https://policies.google.com/privacy"],
      ["Manage Google permissions", "https://myaccount.google.com/connections"],
    ]) {
      await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
    }
    await expect(page.locator(".connection-grid .connection")).toHaveCount(5);
    await expect(page.locator(".guide-shelf")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("Server setup required");
    await expect(
      page
        .locator(".connection")
        .filter({ hasText: "YouTube" })
        .getByRole("button", { name: "Connect" }),
    ).toBeEnabled();
    await expect(
      page.locator(".connection").filter({ hasText: "Facebook" }).getByRole("button"),
    ).toBeDisabled();
    await page.getByRole("switch", { name: "Dark mode" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(requests).toBe(0);
    for (const data of [{}, { network: "instagram", step: 3 }]) {
      const result = await page.request.post(path, {
        headers: { ...context, "X-Deployment-Mode": "self-hosted" },
        data,
      });
      expect(result.status()).toBe(404);
      expect(await result.text()).not.toContain("LIVE_PROVIDERS");
    }
    expect((await app.db.query("SELECT 1 FROM provider_guide_progress")).rowCount).toBe(0);
    await page.route("**/api/connect/start", (route) =>
      route.fulfill({ json: { url: root + "/?return=cloud#connections" } }),
    );
    await page.locator(".connection").filter({ hasText: "Instagram" }).getByRole("button").click();
    await page.waitForURL("**/?return=cloud#connections");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(requests).toBe(0);
  } finally {
    await app.close();
  }
});

test("Cloud saves multiple Facebook Pages through one HTTP confirmation after a quota retry", async ({
  page,
}) => {
  const app = await standalone(true, false, { mode: "cloud", localFacebook: true });
  try {
    // Keep the worker away from the simulated credentials. Only the provider
    // exchange is a fixture. The browser, session, API and database are real.
    await app.stopWorker();
    await app.signInCloud(page);
    const headers = await cloudHeaders(page);
    const brand = await page.request.post(root + "/api/v1/create_brand", {
      headers,
      data: { name: "Atlas Studio", requestId: randomUUID(), timezone: "UTC", simulated: false },
    });
    expect(brand.status()).toBe(200);
    const { id: brandId } = await brand.json();
    const start = await page.request.post(root + "/api/connect/start", {
      headers,
      data: { brandId, network: "facebook" },
    });
    expect(start.status()).toBe(200);
    const state = new URL((await start.json()).url).searchParams.get("state")!;
    const pending = secret();
    const provider = (
      await app.db.query("SELECT data FROM auth_flows WHERE digest=$1 AND purpose='provider'", [
        digest(state),
      ])
    ).rows[0];
    const candidates = Array.from({ length: 250 }, (_, i) => ({
      id: "210987654321" + String(i).padStart(4, "0"),
      name: "Cafe " + String(i).padStart(3, "0"),
      auth: {
        token: secret(),
        subject: "demo",
        scopes: ["pages_show_list", "pages_manage_posts", "pages_read_engagement"],
        scopesVerified: true,
      },
    }));
    const savedKeys = process.env.TOKEN_KEYS;
    let sealed: string;
    try {
      process.env.TOKEN_KEYS = app.env.TOKEN_KEYS;
      const login = unseal<object>(provider.data.sealed, "flow:" + digest(state));
      sealed = seal(
        { ...login, startedAt: new Date().toISOString(), candidates },
        "flow:" + digest(pending),
      );
    } finally {
      if (savedKeys === undefined) delete process.env.TOKEN_KEYS;
      else process.env.TOKEN_KEYS = savedKeys;
    }
    await app.db.query(
      "UPDATE auth_flows SET digest=$1,purpose='selection',data=$2 WHERE digest=$3 AND purpose='provider'",
      [digest(pending), { sealed }, digest(state)],
    );
    const confirmations: string[][] = [];
    page.on("request", (r) => {
      if (r.url() === root + "/api/connect/confirm") confirmations.push(r.postDataJSON().identities);
    });
    await page.goto("/?pending=" + pending + "#connections");
    const dialog = page.getByRole("dialog", { name: "Choose Facebook Pages" });
    await dialog.getByRole("button", { name: "Select all new" }).click();
    await dialog.getByRole("button", { name: "Connect 250 Pages" }).click();
    await expect(dialog.getByRole("alert")).toContainText("No changes were saved");
    await expect(dialog.getByRole("alert")).toContainText(/add up to \d+ more Pages/);
    expect((await app.db.query("SELECT id FROM oauth_grants")).rowCount).toBe(0);
    await dialog.getByRole("button", { name: "Deselect all new" }).click();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    for (const index of [0, 249]) {
      await dialog.getByRole("searchbox").fill(candidates[index].id);
      await dialog.getByRole("checkbox", { name: new RegExp(candidates[index].name) }).check();
    }
    await dialog.getByRole("button", { name: "Review (2)" }).click();
    await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(2);
    await dialog.getByRole("button", { name: "Connect 2 Pages" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Facebook", exact: true }).locator(".connection-row"),
    ).toHaveCount(2);
    expect(confirmations).toEqual([
      candidates.map((x) => x.id),
      [candidates[0].id, candidates[249].id],
    ]);
    expect(
      (await app.db.query("SELECT id FROM oauth_grants WHERE brand_id=$1", [brandId])).rowCount,
    ).toBe(2);
    expect(
      (await app.db.query("SELECT digest FROM auth_flows WHERE digest=$1", [digest(pending)])).rowCount,
    ).toBe(0);
  } finally {
    await app.close();
  }
});

test("profile previews distinguish channels and group private thumbnails by platform", async ({
  page,
}) => {
  const app = await standalone(false, false, { localYouTube: true, localFacebook: true });
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.name));
  try {
    await begin(page, app.setupCode, false, true);
    const { id: brandId, workspace_id: workspaceId } = (
      await app.db.query("SELECT id,workspace_id FROM brands")
    ).rows[0];
    const photos = await Promise.all(
      (await postcards()).slice(0, 3).map((image) => sharp(image).resize(192).webp().toBuffer()),
    );
    const sample = {
      name: "Palm Atlas",
      id: "channel_A",
      handle: "@palmatlas",
      avatar: photos[0].toString("base64"),
    };
    const confirmation: (string | string[])[] = [];
    let quotaError = false;
    const pending = secret();
    const route = "/?pending=" + pending + "#connections";
    let response: {
      network: string;
      items: { name: string; id: string; handle?: string; avatar?: string; connection?: string }[];
    } = { network: "youtube", items: [sample] };
    await page.route("**/api/connect/choices", async (route) => route.fulfill({ json: response }));
    await page.route("**/api/connect/confirm", async (route) => {
      const body = route.request().postDataJSON();
      if (body.identities) {
        expect(body).toEqual({ pending, brandId, identities: body.identities });
        confirmation.push(body.identities);
        if (quotaError) return route.fulfill({ status: 409, json: { error: "accounts_quota" } });
        return route.fulfill({
          json: {
            accounts: body.identities.map((id: string) => ({
              accountId: randomUUID(),
              ...(id === "page_1" && { paused: true }),
            })),
          },
        });
      }
      expect(body).toEqual({ pending, brandId, identity: body.identity });
      confirmation.push(body.identity);
      await route.fulfill({ json: { accountId: randomUUID() } });
    });
    await page.getByRole("button", { name: "Language", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Conexiones", exact: true })).toBeVisible();
    await page.goto(route);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleName("Confirmar conexión");
    await expect(dialog.getByText(sample.handle)).toBeVisible();
    const photo = dialog.locator(".picker-portrait img");
    await expect(photo).toBeVisible();
    await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(192);
    await expect(dialog.getByText(sample.id)).toBeHidden();
    await expect(dialog.locator(".picker-destination")).toContainText("Palm Atlas");
    await capture(page, "profile-picker");
    await page.setViewportSize({ width: 320, height: 680 });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await dialog.getByText("Ver identificador").click();
    await expect(dialog.getByText(sample.id)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toHaveCount(0);
    expect(confirmation).toEqual([]);
    await page.goto(route);
    await dialog.getByRole("button", { name: "Conectar canal" }).click();
    await expect(dialog).toHaveCount(0);
    expect(confirmation).toEqual(["channel_A"]);
    const viewers = [
      ["youtube", "Palm Atlas", "@palmatlas"],
      ["youtube", "Palm Atlas Films", "@palmatlasfilms"],
      ["instagram", "@sunsetstudio", null],
      ["facebook", "OceanAvenue | Studio", null],
    ];
    for (const [index, [network, name, handle]] of viewers.entries()) {
      await app.db.query(
        `WITH added AS (
      INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes)
        VALUES($1,$2,$3,$4,'fixture','{}') RETURNING id)
        INSERT INTO social_accounts(workspace_id,brand_id,grant_id,network,remote_id,name,profile_handle,profile_image,profile_image_at,profile_checked_at,last_synced_at,next_sync_at)
        SELECT $1,$2,id,$3,$4,$5,$6,$7,CASE WHEN $7::bytea IS NOT NULL THEN now() END,now(),now(),now()+interval '1 day' FROM added`,
        [workspaceId, brandId, network, "profile" + index, name, handle, photos[index] ?? null],
      );
    }
    await page.setViewportSize({ width: 1440, height: 1040 });
    await page.reload();
    const groups = page.locator(".platform-group");
    await expect(groups).toHaveCount(3);
    const youtube = page.getByRole("region", { name: "YouTube", exact: true });
    await expect(youtube.locator(".connection-row")).toHaveCount(2);
    await expect(youtube).toContainText("@palmatlasfilms");
    await expect(
      page.getByRole("region", { name: "Facebook", exact: true }).locator(".account-portrait"),
    ).toHaveText("OA");
    const avatar = youtube.locator(".account-portrait img").first();
    await avatar.scrollIntoViewIfNeeded();
    await expect.poll(() => avatar.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(192);
    const src = await avatar.getAttribute("src");
    expect(src).toMatch(/^\/api\/connect\/avatar\?/);
    const url = new URL(src!, root);
    const stored = await page.request.get(url.href);
    expect(stored.status()).toBe(200);
    expect(stored.headers()["content-type"]).toBe("image/webp");
    expect(stored.headers()["cache-control"]).toContain("no-store");
    expect((await fetch(url)).status).toBe(401);
    const other = await page.request.post(root + "/api/v1/create_brand", {
      headers: origin,
      data: { name: "Other", requestId: randomUUID(), timezone: "UTC", simulated: false },
    });
    const wrongBrand = new URL(url);
    wrongBrand.searchParams.set("brandId", (await other.json()).id);
    expect((await page.request.get(wrongBrand.href)).status()).toBe(404);
    await capture(page, "profile-groups");
    await page.getByRole("switch", { name: "Modo oscuro" }).click();
    for (const width of [768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(groups).toHaveCount(3);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        await groups.evaluateAll((nodes) => nodes.every((el) => el.scrollWidth <= el.clientWidth + 1)),
      ).toBe(true);
      if (width === 390) await capture(page, "profile-groups-mobile");
    }
    await page.setViewportSize({ width: 390, height: 844 });
    response = {
      network: "facebook",
      items: Array.from({ length: 7 }, (_, i) => ({
        id: "page_" + i,
        name: "Ocean Avenue " + i,
        avatar: photos[i]?.toString("base64"),
        connection: [undefined, "paused", undefined, "other_brand", "active"][i],
      })),
    };
    await page.goto(route);
    await expect(dialog).toHaveAccessibleName("Elige páginas de Facebook");
    const connect = dialog.getByRole("button", { name: /^Conectar .*página/ });
    const box = (n: number) => dialog.getByRole("checkbox", { name: new RegExp("Ocean Avenue " + n) });
    const search = dialog.getByRole("searchbox");
    await expect(connect).toBeDisabled();
    await expect(dialog.getByRole("checkbox")).toHaveCount(7);
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(box(3)).toBeDisabled();
    await dialog.getByRole("button", { name: "Marcar todas las nuevas" }).click();
    await expect(connect).toHaveText("Conectar 4 páginas");
    for (const i of [1, 3, 4]) await expect(box(i)).not.toBeChecked();
    await dialog.getByRole("button", { name: "Desmarcar las nuevas" }).click();
    await expect(connect).toBeDisabled();
    await box(0).check();
    await expect(connect).toBeEnabled();
    await expect(connect).toHaveText("Conectar 1 página");
    await capture(page, "profile-pages");
    await search.fill("Avenue 2");
    await dialog.getByRole("button", { name: "Marcar nuevas visibles" }).click();
    await expect(connect).toHaveText("Conectar 2 páginas");
    await search.fill("missing");
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Revisar (2)" }).click();
    await expect(dialog.getByRole("checkbox")).toHaveCount(2);
    await expect(box(0)).toBeChecked();
    await expect(box(2)).toBeChecked();
    await dialog.getByRole("button", { name: "Borrar selección" }).click();
    await expect(connect).toBeDisabled();
    await box(1).check();
    await expect(dialog.getByText(/Se renovará el acceso/)).toBeVisible();
    await box(0).check();
    await box(2).check();
    quotaError = true;
    await connect.click();
    await expect(dialog.getByRole("alert")).toContainText("No se ha guardado ningún cambio");
    await expect(box(1)).toBeChecked();
    await box(0).uncheck();
    quotaError = false;
    await connect.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/Se han conectado 2 páginas.*pausa/)).toBeVisible();
    const expected = ["channel_A", ["page_1", "page_0", "page_2"], ["page_1", "page_2"]];
    expect(confirmation).toEqual(expected);
    const lookup = "¿Falta una página de Facebook?";
    await expect(page.getByText(lookup)).toBeVisible();
    const starts: unknown[] = [];
    await page.route("**/api/connect/start", async (route) => {
      starts.push(route.request().postDataJSON());
      const response = await route.fetch({ maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const url = new URL((await response.json()).url);
      expect(url.hostname).toBe("www.facebook.com");
      expect(url.href).not.toContain("2109876543212345");
      await route.fulfill({ json: { url: root + "/#connections" } });
    });
    await page.setViewportSize({ width: 320, height: 680 });
    await page.goto(route);
    await box(0).check();
    await dialog.getByText(lookup).click();
    await expect(dialog.getByText(/descarta esta selección/)).toBeVisible();
    await expect(connect).toBeDisabled();
    const input = dialog.getByRole("textbox", { name: "ID de la página de Facebook" });
    await input.fill("https://example.invalid");
    const find = dialog.getByRole("button", { name: "Buscar en Facebook" });
    await find.click();
    expect(starts).toEqual([]);
    await input.fill("2109876543212345");
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await find.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Facebook", exact: true })).toContainText(
      "OceanAvenue",
    );
    expect(starts).toEqual([{ brandId, network: "facebook", facebookPageId: "2109876543212345" }]);
    expect(confirmation).toEqual(expected);
    await app.db.query(
      "UPDATE social_accounts SET profile_image_at=now()-interval '30 days' WHERE id=$1",
      [url.searchParams.get("accountId")],
    );
    expect((await page.request.get(url.href)).status()).toBe(404);
    expect(failures).toEqual([]);
  } finally {
    await app.close();
  }
});

test("Instagram helps personal profiles switch, preserves the brand and waits for explicit sign-in", async ({
  page,
  context,
}) => {
  const app = await standalone(false, false, { localInstagram: true });
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.name));
  try {
    await begin(page, app.setupCode, false);
    const { id, workspace_id } = (await app.db.query("SELECT id,workspace_id FROM brands")).rows[0];
    const starts: unknown[] = [];
    await page.route("**/api/connect/start", async (route) => {
      starts.push(route.request().postDataJSON());
      const response = await route.fetch({ maxRedirects: 0 });
      expect(response.status()).toBe(200);
      const url = new URL((await response.json()).url);
      expect(url.origin + url.pathname).toBe("https://www.facebook.com/dialog/oauth");
      expect(url.searchParams.get("config_id")).toBe("87654321");
      expect(url.searchParams.get("redirect_uri")).toBe(root + "/api/connect/callback/instagram");
      await route.fulfill({ json: { url: root + "/?return=" + starts.length + "#connections" } });
    });
    // The local HTTP fixture cannot pass the guide’s public HTTPS check.
    await page.route("**/api/connect/guides", async (route) => {
      const response = await route.fetch();
      const report = await response.json();
      if (report.items) {
        report.https = true;
        report.items.find((item: { network: string }) => item.network === "instagram").canAuthorize =
          true;
      }
      await route.fulfill({ json: report });
    });
    await context.route(instagramSwitch, (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>Instagram fixture</p>" }),
    );
    await page.reload();
    const modal = page.getByRole("dialog", { name: "Connect Instagram", exact: true });
    const connect = page.getByRole("button", { name: "Connect · Instagram", exact: true });
    await connect.click();
    await expect(modal).toContainText("Palm Atlas");
    await expect(modal).toContainText("Professional dashboard");
    await modal.getByRole("button", { name: /^Personal/ }).click();
    await expect(modal).toContainText("pending follow requests");
    await expect(
      modal.getByRole("heading", { name: "Switch to a professional account" }),
    ).toBeFocused();
    const link = modal.getByRole("link", { name: "Open Instagram setup" });
    await expect(link).toHaveAttribute("href", instagramSwitch);
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    const opened = context.waitForEvent("page");
    await link.click();
    const external = await opened;
    await expect(external.getByText("Instagram fixture")).toBeVisible();
    await external.close();
    await expect(modal.getByRole("button", { name: "Browser" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await modal.getByRole("button", { name: "Back" }).click();
    await modal.getByText("Using a test app?").click();
    await expect(modal.getByRole("link", { name: "Check Instagram invites" })).toHaveAttribute(
      "href",
      instagramInvites,
    );
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    expect(starts).toEqual([]);
    await page
      .getByRole("article", { name: "Instagram" })
      .getByRole("button", { name: "Review guide" })
      .click();
    const tour = page.getByRole("dialog", { name: "Setup guide for Instagram" });
    await tour.getByRole("button", { name: "Connect Instagram" }).click();
    await expect(modal).toContainText("Palm Atlas");
    await page.keyboard.press("Escape");
    await expect(tour).toBeVisible();
    expect(starts).toHaveLength(0);
    await tour.getByRole("button", { name: "Connect Instagram" }).click();
    await modal.getByRole("button", { name: /^Professional/ }).click();
    await page.waitForURL("**/?return=1#connections");
    await expect(connect).toBeVisible();
    expect(starts).toEqual([{ brandId: id, network: "instagram" }]);
    await app.db.query(
      `WITH added AS (
        INSERT INTO oauth_grants(workspace_id,brand_id,provider,identity,credentials,scopes)
        VALUES($1,$2,'instagram','existing','fixture','{}') RETURNING id)
        INSERT INTO social_accounts(workspace_id,brand_id,grant_id,network,remote_id,name,profile_checked_at,last_synced_at,next_sync_at)
        SELECT $1,$2,id,'instagram','existing','Palm Atlas',now(),now(),now()+interval '1 day' FROM added`,
      [workspace_id, id],
    );
    await page.reload();
    await page.getByRole("button", { name: "Language", exact: true }).click();
    const add = page.getByRole("button", { name: "Añadir cuenta · Instagram" });
    const dialog = page.getByRole("dialog", { name: "Conectar Instagram", exact: true });
    await add.click();
    await expect(dialog.getByRole("button", { name: /^Personal/ })).toBeVisible();
    await capture(page, "ig-assistant");
    await dialog.getByRole("button", { name: /^Personal/ }).click();
    await expect(dialog).toContainText("pasará a ser público");
    await capture(page, "ig-switch");
    await page.keyboard.press("Escape");
    await page.getByRole("switch", { name: "Modo oscuro" }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await add.click();
    await dialog.getByRole("button", { name: /^Personal/ }).click();
    await expect(dialog.getByRole("button", { name: "App móvil" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(dialog).toContainText("Tipo de cuenta y herramientas");
    await capture(page, "ig-switch-mobile");
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      for (const device of ["Navegador", "App móvil"]) {
        await dialog.getByRole("button", { name: device }).click();
        expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
    }
    await dialog.getByText("¿No encuentras la opción?").click();
    await expect(dialog).toContainText("Editar perfil");
    expect(starts).toHaveLength(1);
    await dialog.getByRole("button", { name: "Ya es profesional · Conectar" }).click();
    await page.waitForURL("**/?return=2#connections");
    await expect(add).toBeVisible();
    await expect(page.getByRole("region", { name: "Instagram", exact: true })).toContainText(
      "Palm Atlas",
    );
    expect(starts).toEqual(Array(2).fill({ brandId: id, network: "instagram" }));
    expect((await app.db.query("SELECT 1 FROM social_accounts WHERE state='active'")).rowCount).toBe(1);
    expect(failures).toEqual([]);
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    await context.unrouteAll({ behavior: "wait" });
    await app.close();
  }
});
