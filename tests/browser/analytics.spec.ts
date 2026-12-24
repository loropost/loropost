import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { standalone, secret } from "./standalone";

test("analytics filters by platform then channel, compares dates and inspects posts", async ({
  page,
  request,
}) => {
  const app = await standalone();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const channel = page.getByRole("combobox", { name: "Canal", exact: true });
  const capture = async (name: string, width = 1440, height = 1020) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo(0, 0);
    });
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: ".local/analytics-" + name + ".png",
      animations: "disabled",
      fullPage: width < 600 && !name.endsWith("-narrow"),
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  };
  try {
    await page.goto("/");
    await page.getByLabel("Email address").fill("lea@example.invalid");
    await page.locator("input[name=password]").fill(secret());
    await page.locator("input[name=code]").fill(app.setupCode);
    await button("Create").click();
    await page.getByPlaceholder("Senda Studio").fill("Palm Atlas");
    await page.getByRole("checkbox", { name: /Start with four/ }).check();
    await button("Create brand").click();
    await expect(page.locator(".post-row img")).toHaveCount(6);
    await page.getByRole("link", { name: "Analytics" }).click();
    // Ten totals: five counters and five derived figures. YouTube keeps its own line.
    await expect(page.locator(".ins-stat")).toHaveCount(10);
    await expect(page.locator(".ins-tube").first()).toContainText("YouTube");
    await expect(page.locator(".ins-from").first()).toHaveText("Instagram, Facebook, and TikTok");
    await expect(page.locator(".ins-band")).toHaveCount(30);
    await expect(page.locator(".ins-platforms tbody tr")).toHaveCount(4);
    await expect(page.locator(".ins-gallery")).toHaveCount(2);
    await expect(page.locator(".ins-gallery").first().locator("img")).toHaveCount(5);
    await capture("docs", 1440, 940);
    await capture("en-wide", 1440, 960);
    await capture("en-narrow", 408, 804);
    await button("Language").click();
    await expect(channel).toBeVisible();
    await capture("es-wide", 1440, 960);
    await capture("es-narrow", 408, 804);
    await capture("light", 1440, 2300);
    await page.getByRole("switch", { name: "Modo oscuro" }).click();
    await capture("dark", 1440, 2300);
    await capture("mobile", 390, 844);
    await capture("narrow", 320, 720);
    await capture("tablet", 1024, 976);
    await page.setViewportSize({ width: 1440, height: 1040 });
    const heading = page.locator(".ins-trend h2");
    await page.locator(".ins-stat").filter({ hasText: "Comentarios" }).click();
    await expect(heading).toHaveText("Comentarios por día");
    await button("Semana").click();
    await expect(heading).toHaveText("Comentarios por semana");
    await expect(page.locator(".ins-band")).not.toHaveCount(30);
    await button("Lo ganado en estas fechas").click();
    await expect(page.locator(".ins-stat").filter({ hasText: "Vistas al día" })).toBeVisible();
    await page.getByRole("slider").focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".ins-tooltip")).toBeVisible();
    await capture("gained", 1440, 1040);
    await button("Lo publicado en estas fechas").click();
    await button("7 días").click();
    await button("Día").click();
    await expect(page.locator(".ins-band")).toHaveCount(7);
    await button("Periodo anterior").click();
    await expect(button("Periodo siguiente")).toBeEnabled();
    await button("Periodo siguiente").click();
    await expect(button("Periodo siguiente")).toBeDisabled();
    await button("30 días").click();
    // YouTube on its own uses the main figure and has no interaction rate.
    await button("YouTube").click();
    await expect(page.locator(".ins-stat")).toHaveCount(9);
    await expect(page.locator(".ins-tube")).toHaveCount(0);
    await expect(page.locator(".ins-from")).toHaveCount(0);
    await button("Todas las plataformas").click();
    await page.locator(".ins-platforms").getByRole("button", { name: "@palmatlas" }).click();
    await expect(channel.locator("option:checked")).toContainText("@palmatlas");
    await button("Todas las plataformas").click();

    await button("Canales").click();
    await expect(page.locator(".ins-curve")).toHaveCount(4);
    await button("Instagram").click();
    await expect(channel.locator("option")).toHaveCount(2);
    await expect(page.locator(".ins-curve")).toHaveCount(1);
    await button("Gráfico de barras").click();
    await expect(page.locator(".ins-bar")).toHaveCount(30);
    await button("Gráfico de barras").click();
    const metric = page.getByLabel("Detalle de las métricas", { exact: true });
    await metric.selectOption("views");
    await page.getByRole("checkbox", { name: "Comparar con el periodo anterior" }).check();
    await expect(page.locator(".ins-curve")).toHaveCount(2);
    await button("7 días").click();
    await expect(page.locator(".chart circle")).toHaveCount(14);
    await expect(metric).toHaveValue("views");
    await button("30 días").click();
    await expect(page.locator(".chart circle")).toHaveCount(60);
    await capture("instagram");

    // A stored cover replaces the local file. It is only served inside its own brand and session.
    const cover = await sharp({
      create: { width: 90, height: 160, channels: 3, background: "#d13a78" },
    })
      .webp()
      .toBuffer();
    const { rows } = await app.db.query(
      `UPDATE remote_posts p SET thumbnail=$1,thumbnail_at=now() FROM social_accounts a
      WHERE a.id=p.account_id AND a.network='instagram' AND p.title='The island map'
      RETURNING p.brand_id AS "brandId",p.account_id AS "accountId",p.remote_id AS "remoteId"`,
      [cover],
    );
    const address = (values: object) =>
      "/api/posts/thumbnail?" + new URLSearchParams({ ...rows[0], ...values });
    const stored = await page.request.get(address({}));
    expect(stored.headers()["content-type"]).toBe("image/webp");
    expect((await stored.body()).equals(cover)).toBe(true);
    expect((await page.request.get(address({ remoteId: "other" }))).status()).toBe(404);
    expect((await page.request.get(address({ brandId: randomUUID() }))).status()).toBe(404);
    expect((await request.get(address({}))).status()).toBe(401);
    await page.reload();
    await button("Instagram").click();
    await button("Publicaciones").click();
    await expect(page.locator(".ranking")).toHaveCount(11);
    await expect(page.locator(".ranking img")).toHaveCount(11);
    await expect(page.locator('.ranking img[src^="/api/posts/thumbnail"]')).toHaveJSProperty(
      "naturalWidth",
      90,
    );
    await capture("posts");
    await capture("posts-mobile", 390, 844);
    await page.setViewportSize({ width: 1440, height: 1040 });
    await page.getByLabel("Ordenar por").selectOption("date");
    await expect(page.locator(".ranking").first()).toContainText("Finding the old lighthouse");
    await page.getByLabel("Buscar publicaciones o canales").fill("island map");
    await expect(page.locator(".ranking")).toHaveCount(1);
    const event = page.waitForEvent("download");
    await button("Exportar CSV").click();
    const csv = await readFile(await (await event).path(), "utf8");
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv).toContain("@palmatlas");
    expect(csv).not.toContain("Palm Atlas Films");
    await page.locator(".ranking").first().click();
    await expect(page.getByRole("heading", { name: "Métricas de publicación" })).toBeVisible();
    await expect(page.locator(".ins-post-head")).toContainText("The island map");
    await capture("detail");
    await button("Volver · Publicaciones").click();
    await expect(page.locator(".ranking")).toHaveCount(1);
    await button("Borrar búsqueda").click();
    await page.getByLabel("Formato", { exact: true }).selectOption("video");
    await expect(page.locator(".ranking")).toHaveCount(0);
    await button("Limpiar filtros").click();
    await button("Canales").click();
    await button("Elegir fechas").click();
    const from = page.getByLabel("Desde", { exact: true });
    await from.fill(await page.getByLabel("Hasta", { exact: true }).inputValue());
    await button("Aplicar fechas").click();
    await expect(page.locator(".ins-snapshot>div")).toHaveCount(4);
    await app.db
      .query(`WITH fresh AS (INSERT INTO social_accounts(workspace_id,brand_id,network,remote_id,name,last_synced_at)
    SELECT workspace_id,brand_id,network,'more','@other',now() FROM social_accounts WHERE network='instagram' RETURNING *)
   INSERT INTO metric_samples(workspace_id,brand_id,account_id,metric,period,value,source)
    SELECT workspace_id,brand_id,id,'followers',current_date,495,'demo' FROM fresh`);
    await page.reload();
    await button("Canales").click();
    await button("Instagram").click();
    await expect(channel.locator("option")).toHaveCount(3);
    await expect(page.locator(".ins-stat")).toHaveCount(2);
    await channel.selectOption({ label: "@other" });
    await expect(page.locator(".ins-stat")).toHaveCount(1);
    await expect(page.locator(".ins-stat")).toContainText("495");
    await button("Resumen").click();
    await expect(page.locator(".ins-trend .empty")).toBeVisible();
    await button("TikTok").click();
    await expect(channel).toHaveValue("");
    await expect(channel.locator("option")).toHaveCount(2);
    await expect(page.locator(".ins-platforms")).toContainText("@palm.trails");
    await button("Todas las plataformas").click();
    await expect(channel.locator("option")).toHaveCount(6);
    await button("Nueva publicación").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
