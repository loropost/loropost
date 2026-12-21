import { test, expect } from "@playwright/test";
import { standalone, root } from "./standalone";

test("the public website is separate from the owner, API and MCP on the same server", async ({
  page,
  request,
}) => {
  const app = await standalone(false, true);
  const site = app.env.PUBLIC_SITE_URL;
  try {
    const response = await page.goto(site + "/");
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-security-policy"]).toContain("script-src 'none'");
    expect(response?.headers()["cache-control"]).toContain("public");
    expect(response?.headers()["set-cookie"]).toBeUndefined();
    await expect(page.locator("h1")).toHaveText("Four channels. One calendar.");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", site + "/");
    await expect(page.locator(".app-link")).toHaveAttribute("href", root + "/");
    expect(await page.locator("script").count()).toBe(0);
    const pictures = page.locator("picture:visible img");
    await page.evaluate(() => document.fonts.ready);
    await expect
      .poll(() => page.locator(".parrot").evaluate((node) => (node as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await page.screenshot({ path: ".local/website-wide.png" });
    await page.screenshot({ path: ".local/website-full.png", fullPage: true });
    for (const name of ["calendar", "analytics", "home"]) {
      await page.locator('label[for="screen-' + name + '"]').click();
      await expect(pictures).toHaveAttribute("src", "/website/" + name + "-en-wide.png");
      await expect(pictures).toHaveJSProperty("naturalWidth", 1440);
    }
    await page.locator(".language").click();
    await expect(page).toHaveURL(site + "/es");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.locator("h1")).toHaveText("Cuatro redes. Un calendario.");
    await expect(page.locator('link[hreflang="en"]')).toHaveAttribute("href", site + "/");
    await expect(pictures).toHaveJSProperty("naturalWidth", 1440);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: ".local/website-es.png" });
    for (const width of [1120, 900, 768, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await expect(pictures).toHaveJSProperty("naturalWidth", width <= 620 ? 408 : 1440);
      if (width === 390 || width === 768 || width === 320)
        await page.screenshot({
          path: ".local/website-" + (width === 390 ? "mobile" : width) + ".png",
        });
    }
    await page.locator('label[for="screen-calendar"]').click();
    await expect(pictures).toHaveJSProperty("naturalWidth", 408);
    await page.keyboard.press("ArrowRight");
    await expect(pictures).toHaveAttribute("src", "/website/analytics-es-wide.png");
    await page.locator("summary").first().click();
    await expect(page.locator("details p").first()).toBeVisible();
    expect(await page.context().cookies()).toEqual([]);
    expect(await (await request.get(site + "/robots.txt")).text()).toContain(
      "Sitemap: " + site + "/sitemap.xml",
    );
    expect(await (await request.get(site + "/sitemap.xml")).text()).toContain(
      "<loc>" + site + "/es</loc>",
    );
    expect((await request.head(site + "/es")).status()).toBe(200);
    expect((await request.get(site + "/licenses.txt")).status()).toBe(200);
    for (const path of [
      "/api/session",
      "/api/health",
      "/mcp",
      "/.well-known/oauth-authorization-server",
      "/_next/image",
      "/website/private.txt",
      "/privacy",
      "/es/terms",
    ]) {
      const closed = await request.get(site + path, {
        headers: { "X-Forwarded-Host": new URL(root).host },
      });
      expect(closed.status(), path).toBe(404);
      expect(closed.headers()["set-cookie"]).toBeUndefined();
    }
    expect((await request.post(site + "/api/session")).status()).toBe(405);
    const session = await request.get(root + "/api/session", {
      headers: { "X-Forwarded-Host": new URL(site).host },
    });
    expect(await session.json()).toEqual({ setup: true });
    expect(session.headers()["cache-control"]).toContain("no-store");
    expect((await request.get(root + "/")).headers()["x-robots-tag"]).toContain("noindex");
  } finally {
    await app.close();
  }
});

test("the private YouTube operator can publish both policies without exposing the dashboard", async ({
  page,
  request,
}) => {
  const app = await standalone(false, true, { publicYouTubePolicies: true });
  const site = app.env.PUBLIC_SITE_URL;
  try {
    const sitemap = await (await request.get(site + "/sitemap.xml")).text();
    for (const prefix of ["", "/es"]) {
      await page.goto(site + (prefix || "/"));
      for (const path of ["/privacy", "/terms"]) {
        const link = page.locator(`footer a[href="${prefix}${path}"]`);
        await expect(link).toBeVisible();
        const response = await page.goto(site + prefix + path);
        expect(response?.status()).toBe(200);
        expect(response?.headers()["set-cookie"]).toBeUndefined();
        expect(response?.headers()["content-security-policy"]).toContain("script-src 'none'");
        expect(sitemap).toContain(`<loc>${site}${prefix}${path}</loc>`);
        await expect(page.locator("h1")).toHaveText(await link.innerText());
        await expect(page.locator(".mast")).toContainText("Studio & Team");
        await expect(page.locator("article")).not.toContainText("TikTok");
        await expect(page.locator("article")).not.toContainText("Instagram");
        await expect(page.locator('a[href="mailto:contact@example.invalid"]').first()).toBeVisible();
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          "href",
          site + prefix + path,
        );
        await expect(page.locator(".language")).toHaveAttribute("href", (prefix ? "" : "/es") + path);
        if (path === "/privacy") {
          await page.locator('a[href="#deletion"]').click();
          await expect(page.locator("#deletion h2")).toBeInViewport();
          await expect(page.locator('a[href*="security.google.com/"]')).toBeVisible();
        } else await expect(page.locator('a[href="https://www.youtube.com/t/terms"]')).toBeVisible();
        for (const width of [320, 768, 1330]) {
          await page.setViewportSize({ width, height: 820 });
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            width,
          );
        }
        expect((await request.head(site + prefix + path)).status()).toBe(200);
        expect((await request.post(site + prefix + path)).status()).toBe(405);
      }
    }
    expect(await page.context().cookies()).toEqual([]);
    expect((await request.get(site + "/privacy/other")).status()).toBe(404);
    expect((await request.get(site + "/api/session")).status()).toBe(404);
  } finally {
    await app.close();
  }
});

test("Instagram and TikTok policies preserve the YouTube and deletion links in both languages", async ({
  page,
}) => {
  const app = await standalone(false, true, {
    publicYouTubePolicies: true,
    publicTikTokInboxPolicy: true,
    publicInstagramPolicy: true,
    publicFacebookPolicy: true,
  });
  try {
    for (const language of ["es", "en"]) {
      const es = language === "es";
      for (const pageName of ["privacy", "terms"]) {
        const privacy = pageName === "privacy";
        const path = (es ? "/es/" : "/") + pageName;
        const response = await page.goto(app.env.PUBLIC_SITE_URL + path);
        expect(response?.status()).toBe(200);
        expect(response?.headers()["set-cookie"]).toBeUndefined();
        await expect(page.locator(".mast")).toContainText("YouTube · TikTok · Instagram · Facebook");
        await page.locator('a[href="#facebook"]').click();
        await expect(page.locator("#facebook h2")).toBeInViewport();
        await expect(page.locator("#facebook")).toContainText(
          es
            ? privacy
              ? "mensajes privados"
              : "eliminar publicaciones"
            : privacy
              ? "private messages"
              : "deleting Page posts",
        );
        await expect(page.locator("#facebook a")).toHaveAttribute(
          "href",
          privacy ? "https://www.facebook.com/privacy/policy/" : "https://www.facebook.com/terms.php",
        );
        await page.locator('a[href="#instagram"]').click();
        await expect(page.locator("#instagram h2")).toBeInViewport();
        await expect(page.locator("#instagram")).toContainText(
          es ? (privacy ? "mensajes privados" : "perfil") : privacy ? "private messaging" : "profile",
        );
        await expect(page.locator("#instagram a")).toHaveAttribute(
          "href",
          privacy
            ? "https://privacycenter.instagram.com/policy/"
            : "https://help.instagram.com/581066165581870",
        );
        await page.locator('a[href="#tiktok"]').click();
        await expect(page.locator("#tiktok h2")).toBeInViewport();
        await expect(page.locator("#tiktok")).toContainText(es ? "bandeja de TikTok" : "TikTok inbox");
        await expect(page.locator("#tiktok a").first()).toHaveAttribute(
          "href",
          "https://www.tiktok.com/legal/page/eea/" +
            (privacy ? "privacy-policy" : "terms-of-service") +
            "/" +
            language,
        );
        if (privacy) {
          await page.locator('a[href="#deletion"]').click();
          await expect(page.locator("#deletion h2")).toBeInViewport();
          await expect(page.locator("#deletion")).toContainText("TikTok");
          await expect(page.locator("#deletion")).toContainText("Instagram");
          await expect(page.locator("#deletion")).toContainText("Facebook");
          await expect(page.locator('#deletion a[href*="security.google.com/"]')).toBeVisible();
        } else await expect(page.locator('a[href="https://www.youtube.com/t/terms"]')).toBeVisible();
        for (const width of [320, 768, 1330]) {
          await page.setViewportSize({ width, height: 820 });
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            width,
          );
        }
      }
    }
    expect(await page.context().cookies()).toEqual([]);
  } finally {
    await app.close();
  }
});
