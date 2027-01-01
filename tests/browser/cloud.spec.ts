import { test, expect } from "@playwright/test";
import { cloudHeaders, standalone, root } from "./standalone";

test("Cloud public pages show actual availability, clear prices and both languages without app access", async ({
  page,
  request,
}) => {
  const app = await standalone(true, true, { mode: "cloud" });
  const site = app.env.PUBLIC_SITE_URL;
  try {
    for (const path of ["/", "/es"]) {
      const es = path === "/es";
      const response = await page.goto(site + path);
      expect(response?.status()).toBe(200);
      expect(response?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
      expect(response?.headers()["set-cookie"]).toBeUndefined();
      await expect(page.locator("script")).toHaveCount(0);
      await expect(page.locator(".cloud-tiers article")).toHaveCount(3);
      await expect(page.locator(".cloud-tiers")).toContainText(es ? "16,90 €" : "€16.90");
      await expect(page.locator("#pricing")).toContainText(
        es ? "registro todavía está cerrado" : "Registration is still closed",
      );
      await expect(page.locator(".cloud-networks .soon")).toHaveCount(5);
      await expect(page.locator(".cloud-networks")).toContainText("LinkedIn");
      await expect(page.locator("#faq")).toContainText("Elastic License 2.0");
      await expect(page.locator(".cloud-offers .button")).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: ".local/cloud-site-" + (es ? "es" : "en") + ".png" });
      await page
        .locator("#pricing")
        .screenshot({ path: ".local/cloud-prices-" + (es ? "es" : "en") + ".png" });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
        true,
      );
      for (const name of [
        "terms",
        "privacy",
        "help",
        "processing",
        "deletion",
        "legal",
        "acceptable",
      ]) {
        const slug = (es ? "/es/" : "/") + name;
        const res = await page.goto(site + slug);
        expect(res?.status()).toBe(200);
        expect(res?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
        await expect(page.locator("html")).toHaveAttribute("lang", es ? "es" : "en");
        await expect(page.locator("link[rel=canonical]")).toHaveAttribute("href", site + slug);
        await expect(page.locator("article section")).not.toHaveCount(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        if (name === "legal")
          await expect(page.locator(".mast")).toContainText(es ? "En preparación" : "Prelaunch");
        if (name === "privacy" || name === "deletion") {
          const google = "https://security.google.com/settings/security/permissions";
          await expect(page.locator(`article a[href="${google}"]`)).toBeVisible();
          const section = page.locator("article #youtube");
          if (name === "privacy") {
            for (const href of [
              "https://policies.google.com/privacy",
              "https://developers.google.com/terms/api-services-user-data-policy",
              "https://www.youtube.com/t/terms",
              es ? "/es/deletion" : "/deletion",
            ])
              await expect(section.locator(`a[href="${href}"]`)).toBeVisible();
            await expect(section).toContainText(es ? "29 días" : "29 days");
            await expect(section).toContainText(es ? "uso limitado" : "Limited Use");
          } else {
            for (const days of [7, 30])
              await expect(section).toContainText(days + (es ? " días naturales" : " calendar days"));
            await expect(section).toContainText("YouTube Studio");
          }
        }
      }
      await page.setViewportSize({ width: 375, height: 790 });
    }
    expect((await request.get(site + "/api/cloud/auth")).status()).toBe(404);
    expect((await request.get(site + "/mcp")).status()).toBe(404);
    const sitemap = await request.get(site + "/sitemap.xml");
    expect(await sitemap.text()).toContain("/es/privacy");
    expect(sitemap.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    expect(await (await request.get(site + "/robots.txt")).text()).not.toContain("Sitemap:");
  } finally {
    await app.close();
  }
});

test("Cloud account, plans and recovery offer work in both languages and fit a phone", async ({
  page,
}) => {
  const app = await standalone(true, false, { mode: "cloud" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  try {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sign in to LoroPost" })).toBeVisible();
    await expect(page.getByText("Registration is closed.", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: /Apple|Google/ })).toHaveCount(0);
    await page.screenshot({ path: ".local/cloud-sign-in.png" });
    await app.signInCloud(page);
    await page.goto("/?cloud=operator");
    await expect(page.getByRole("heading", { name: "Service status" })).toBeVisible();
    await expect(page.getByText("Paid workspaces")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Publishing capacity" })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: /YouTube uploads/ })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: /LinkedIn posts/ })).toBeVisible();
    await page.goto("/?cloud=privacy");
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: /Download all brands/ }).click();
    expect((await download).suggestedFilename()).toMatch(/\.ndjson$/);
    await page.goto("/?cloud=team");
    await expect(page.getByRole("heading", { name: "People with access" })).toBeVisible();
    await page.getByLabel("New workspace with a separate subscription").fill("Atlas");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByRole("heading", { name: "Choose a plan for this workspace" })).toBeVisible();
    await page.screenshot({ path: ".local/cloud-plans.png", fullPage: true });
    await page.getByRole("button", { name: "Yearly · 2 months free" }).click();
    await expect(page.getByText("€799", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Choose Pro" }).click();
    await expect(page.getByRole("dialog")).toContainText("3-day trial");
    await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("heading", { name: "80% off your first month" })).toBeVisible();
    await page.getByRole("button", { name: "Keep the 3 days" }).click();
    await page.getByRole("button", { name: "View first-month discount" }).click();
    await page.getByRole("button", { name: "Use discount" }).click();
    await page.getByRole("button", { name: "Español" }).click();
    await page.setViewportSize({ width: 375, height: 790 });
    await expect(page.getByRole("heading", { name: "Elige un plan para este espacio" })).toBeVisible();
    await expect(page.getByText("3,38 €", { exact: true })).toBeVisible();
    await page.screenshot({ path: ".local/cloud-mobile.png", fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.getByRole("button", { name: "Elegir Creador" }).click();
    await expect(page.getByRole("dialog")).toContainText("Paga hoy");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(
      (
        await page.request.post(root + "/api/v1/list_brands", {
          headers: await cloudHeaders(page),
          data: {},
        })
      ).status(),
    ).toBe(402);
    // Prepare a local reservation only. Closing it must never contact Stripe.
    const reserved = await app.db
      .query(`INSERT INTO cloud_checkouts(id,workspace_id,owner_id,price,offer,expires_at)
      SELECT gen_random_uuid(),c.workspace_id,m.user_id,'price_cam','recovery',now()+interval '1 hour' FROM cloud_workspaces c JOIN memberships m USING(workspace_id)
      WHERE m.role='owner' AND c.status='pending' RETURNING id`);
    expect(reserved.rowCount).toBe(1);
    await page.goto("/?cloud=cancelled");
    await expect(page.getByRole("button", { name: "Retomar el pago" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cerrar el pago pendiente" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const check = await page.request.post(root + "/api/cloud/billing/status", {
      headers: await cloudHeaders(page),
      data: { checkoutId: reserved.rows[0].id },
    });
    expect(await check.json()).toEqual({ enabled: false, pending: true });
    // No remote response is available. The UI must not promise a cancellation
    // or a new checkout before Stripe can prove that it is safe.
    await app.db.query(
      "UPDATE cloud_checkouts SET requested_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE id=$1",
      [reserved.rows[0].id],
    );
    await page.goto("/?cloud=billing");
    await expect(page.getByText("Si sigue pendiente", { exact: false })).toBeVisible();
    await expect(page.getByText(reserved.rows[0].id)).toBeVisible();
    await expect(page.getByRole("button", { name: "Cerrar el pago pendiente" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retomar el pago" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await app.db.query(
      "UPDATE cloud_checkouts SET requested_at=NULL,expires_at=now()+interval '1 hour' WHERE id=$1",
      [reserved.rows[0].id],
    );
    await page.goto("/?cloud=billing");
    await page.getByRole("button", { name: "Cerrar el pago pendiente" }).click();
    await expect(page.getByRole("heading", { name: "80 % de descuento el primer mes" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retomar el pago" })).toHaveCount(0);
    await page.getByRole("button", { name: "Equipo", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Personas con acceso" })).toBeVisible();
    await app.db.query(
      "UPDATE cloud_workspaces SET status='active',contract_id=gen_random_uuid(),paid_until=now()+interval '1 day' WHERE status='pending'",
    );
    await page.goto("/?cloud=withdraw");
    await expect(page.getByRole("button", { name: "Confirmar desistimiento" })).toBeVisible();
    await page.getByLabel("Nombre y apellidos").fill("Persona de prueba");
    await page.getByRole("button", { name: "Confirmar desistimiento" }).click();
    await expect(page.getByText(/Yo, Persona de prueba/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});

test("Cloud distinguishes disabled delivery from a stopped worker in both languages", async ({
  page,
}) => {
  const app = await standalone(true, false, { mode: "cloud", localTikTok: true, directTikTok: true });
  try {
    await app.signInCloud(page);
    await page.getByPlaceholder("Senda Studio").fill("Test studio");
    await page.getByRole("button", { name: /Live accounts/ }).click();
    await page.getByRole("button", { name: "Create brand" }).click();
    const notice = page.locator(".delivery-notice");
    await expect(notice).toContainText("The service is running. Publishing is disabled");
    await page.getByRole("link", { name: "Connections" }).click();
    await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Language" }).click();
    await expect(notice).toContainText("El servicio está activo. Los envíos están desactivados");
    await page.getByRole("link", { name: "Ajustes" }).click();
    await page.getByRole("button", { name: "Estado del sistema" }).click();
    await expect(page.locator(".health-summary")).toBeVisible();
    await expect(page.getByText(/Los envíos están desactivados para esta marca/)).toHaveCount(1);
    await app.stopWorker();
    await page.reload();
    await expect(notice).toContainText(
      "El procesamiento de archivos y los envíos no están disponibles",
    );
    await page.getByRole("button", { name: "Idioma" }).click();
    await expect(notice).toContainText("File processing and publishing are temporarily unavailable");
    await expect(notice).not.toContainText("Start the worker");
    await app.startWorker();
    await page.reload();
    await expect(notice).toContainText("The service is running. Publishing is disabled");
    expect((await app.db.query("SELECT count(*)::int AS n FROM post_targets")).rows[0].n).toBe(0);
  } finally {
    await app.close();
  }
});

test("Cloud blocks stale tabs after workspace changes, including checkout and full exports", async ({
  page,
}) => {
  const app = await standalone(true, false, { mode: "cloud" });
  const tab = await page.context().newPage();
  try {
    await app.signInCloud(page);
    await page.goto("/?cloud=team");
    await tab.goto("/?cloud=team");
    const previous = await cloudHeaders(tab);
    const before = (await (await page.request.get(root + "/api/cloud/team")).json()).current
      .workspaceId;
    await tab.getByLabel("Workspace name", { exact: true }).fill("Belongs to the original workspace");
    await page.getByLabel("New workspace with a separate subscription").fill("Atlas");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByRole("heading", { name: "Choose a plan for this workspace" })).toBeVisible();
    const current = await cloudHeaders(page);
    expect(current).not.toEqual(previous);
    await tab.getByRole("button", { name: "Save", exact: true }).click();
    await expect(tab.getByRole("main").getByRole("alert")).toContainText("changed in another tab");
    await expect(page.getByRole("heading", { name: "Atlas", exact: true })).toBeVisible();
    expect((await app.db.query("SELECT name FROM workspaces ORDER BY name")).rows).toEqual([
      { name: "Atlas" },
      { name: "Studio" },
    ]);
    const stale = async (path: string, data: object, headers: Record<string, string>) => {
      const response = await tab.request.post(root + path, { headers, data });
      expect(response.status()).toBe(409);
      expect((await response.json()).error).toBe("session_changed");
    };
    await stale(
      "/api/cloud/billing",
      { action: "dismiss", plan: "creator", cadence: "month" },
      previous,
    );
    await stale("/api/cloud/billing/status", { checkoutId: before }, previous);
    await stale("/api/cloud/team", { action: "rename", name: "Wrong workspace" }, { Origin: root });
    await stale("/api/v1/list_brands", {}, previous);
    expect((await app.db.query("SELECT id FROM cloud_checkouts")).rowCount).toBe(0);
    const exportUrl = root + "/api/export/workspace";
    expect((await tab.request.get(exportUrl + "?workspaceId=" + before)).status()).toBe(409);
    expect((await tab.request.get(exportUrl)).status()).toBe(409);
    await page.goto("/?cloud=privacy");
    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Sign out other sessions" }).click();
    await expect(page.getByText("Sessions signed out · 0")).toBeVisible();
    expect((await page.request.get(root + "/api/session")).status()).toBe(200);
  } finally {
    await tab.close();
    await app.close();
  }
});
