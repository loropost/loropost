import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { root, secret, standalone } from "./standalone";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
test("opt-in example, scoped metrics, export, batch review and brand switching", async ({ page }) => {
  const app = await standalone();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const capture = async (name: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
    });
    await page.mouse.move(0, 0);
    await page.screenshot({ path: ".local/" + name + ".png", animations: "disabled", fullPage: false });
  };
  const noOverflow = async () =>
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBeTruthy();
  try {
    await page.goto("/");
    await page.getByLabel("Email address").fill("lea@example.invalid");
    const password = secret();
    await page.locator("input[name=password]").fill(password);
    await page.locator("input[name=code]").fill(app.setupCode);
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await page.getByPlaceholder("Senda Studio").fill("Palm Atlas");
    const sample = page.getByRole("checkbox", { name: /Start with four/ });
    await expect(sample).not.toBeChecked();
    await sample.check();
    await page.getByRole("button", { name: "Create brand" }).click();
    await expect(page.getByText("Last light in the bay")).toBeVisible();
    await expect(page.locator(".post-row img")).toHaveCount(6);
    await expect(page.locator(".account-line")).toHaveCount(4);
    expect(
      await page
        .locator(".post-row img")
        .first()
        .evaluate(async (image: HTMLImageElement) => {
          await image.decode();
          return image.naturalWidth;
        }),
    ).toBe(720);
    await expect(page.locator(".metric.scheduled strong")).toHaveText("6");
    await expect(page.locator(".metric.scheduled small")).toContainText("16");
    await expect(page.locator(".metric.delivered strong")).toHaveText("10");
    await page.setViewportSize({ width: 1440, height: 1040 });
    await capture("overview");
    await page.getByRole("button", { name: "Language" }).click();
    await expect(page.getByRole("link", { name: /Calendario/ })).toBeVisible();
    await capture("overview-es");
    await page.getByRole("button", { name: "Idioma" }).click();
    await expect(page.getByRole("link", { name: /Calendar/ })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow();
    await capture("overview-mobile");
    await page.locator(".feature-card").scrollIntoViewIfNeeded();
    await expect(page.locator(".feature-card")).toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.setViewportSize({ width: 1440, height: 940 });
    const rejected = await page.request.post(root + "/api/v1/create_brand", {
      headers: { Origin: root },
      data: {
        requestId: randomUUID(),
        name: "Other",
        timezone: "UTC",
        simulated: false,
        examples: true,
      },
    });
    expect(rejected.status()).toBe(422);
    execFileSync(process.execPath, ["--import", "tsx", "scripts/demo.ts"], { env: app.env });
    expect((await app.db.query("SELECT count(*)::int AS brands FROM brands")).rows[0].brands).toBe(1);
    await page.getByRole("link", { name: "Analytics" }).click();
    await expect(page.locator(".ins-stat")).toHaveCount(10);
    await capture("insights");
    await page.getByRole("button", { name: "Instagram", exact: true }).click();
    await expect(page.locator(".chart .ins-band")).toHaveCount(30);
    await page.locator(".ins-tabs").getByRole("button", { name: "Posts" }).click();
    await expect(page.locator(".ranking")).toHaveCount(11);
    await page.locator(".ins-tabs").getByRole("button", { name: "Channels" }).click();
    await page.getByRole("button", { name: "90 days" }).click();
    await expect(page.locator(".chart circle")).toHaveCount(90);
    const event = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const csv = await readFile(await (await event).path(), "utf8");
    expect(csv.split("\r\n")).toHaveLength(361);
    // The mark at the start lets spreadsheets read accents.
    expect(csv.startsWith("\uFEFFperiod,timezone,source,")).toBeTruthy();
    await app.db.query(
      "DELETE FROM metric_samples WHERE period=current_date-3 AND remote_id='' AND source='demo'",
    );
    await page.getByRole("button", { name: "7 days" }).click();
    await expect(page.locator(".chart circle")).toHaveCount(6);
    await expect(page.locator('.chart path[fill="none"]')).toHaveCount(2);
    await expect(page.getByText(/Gaps are left blank/)).toBeVisible();
    await page.locator(".ins-tabs").getByRole("button", { name: "Overview" }).click();
    await page.locator(".ins-gallery button").first().click();
    await expect(page.getByRole("heading", { name: "Post metrics" })).toBeVisible();
    await page.getByRole("link", { name: "Settings" }).click();
    const brandEvent = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download brand data" }).click();
    const exportFile = await readFile(await (await brandEvent).path(), "utf8");
    expect(JSON.parse(exportFile.trim().split("\n").at(-1)!)).toEqual({
      type: "end",
      totals: { post: 20, account: 4, media: 6 },
    });
    await page.getByRole("button", { name: "System health" }).click();
    await expect(page.locator(".provider-health")).toHaveCount(4);
    await expect(page.locator(".health-summary")).toContainText("Verified originals");
    await expect(
      page.getByText("Workers with delivery enabled").locator("..").locator("dd"),
    ).toHaveText("1");
    await capture("health");
    await page.setViewportSize({ width: 360, height: 800 });
    await noOverflow();
    await page.setViewportSize({ width: 1440, height: 940 });
    await page.getByRole("link", { name: /Calendar/ }).click();
    await expect(page.locator(".event").first()).toBeVisible();
    await capture("planner");
    await page.getByRole("button", { name: "Schedule in bulk" }).click();
    const popup = page.getByRole("dialog");
    await expect(popup.getByRole("checkbox")).toHaveCount(3);
    await popup.getByRole("checkbox").nth(0).check();
    await popup.getByRole("checkbox").nth(1).check();
    await popup.getByRole("button", { name: /Review/ }).click();
    await expect(popup.getByText(/already a post/)).toBeVisible();
    await expect(popup.getByRole("button", { name: /Confirm/ })).toBeDisabled();
    await popup.getByRole("checkbox", { name: /Allow the posts/ }).check();
    await capture("batch");
    await popup.getByRole("button", { name: /Confirm/ }).click();
    await expect(popup).toHaveCount(0);
    expect(
      (await app.db.query("SELECT count(*)::int AS drafts FROM posts WHERE status='draft'")).rows[0]
        .drafts,
    ).toEqual(1);
    await page.getByRole("button", { name: "Schedule in bulk" }).click();
    await popup.getByRole("button", { name: "Import CSV" }).click();
    const planned = new Date(Date.now() + 72 * 3600000).toISOString().slice(0, 16) + "Z";
    const countScheduled = async () =>
      (await app.db.query("SELECT count(*)::int AS scheduled FROM posts WHERE status='scheduled'"))
        .rows[0].scheduled;
    const before = await countScheduled();
    await popup.locator("input[type=file]").setInputFiles({
      name: "batch.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        `title,text,publishAt,timezone\nBeach,"An early start!",${planned},UTC\nBirds,"Island, water and birds",,`,
      ),
    });
    await popup.getByRole("button", { name: "Review file" }).click();
    await expect(popup.getByRole("alert")).toBeVisible();
    await popup.getByRole("checkbox").first().check();
    await popup.getByRole("button", { name: "Review file" }).click();
    await expect(popup.getByRole("button", { name: "Create drafts (2)" })).toBeEnabled();
    await popup.locator("details").last().locator("summary").click();
    await expect(popup.getByText("Island, water and birds")).toBeVisible();
    await capture("csv-review");
    await page.setViewportSize({ width: 360, height: 800 });
    await popup.evaluate((dialog) => dialog.scrollTo(0, 0));
    expect(await popup.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBeTruthy();
    await capture("csv-mobile");
    await page.setViewportSize({ width: 1440, height: 940 });
    await popup.getByRole("button", { name: "Create drafts (2)" }).click();
    await expect(popup.getByText(/Nothing has been scheduled/)).toBeVisible();
    await expect(popup.getByRole("checkbox")).toHaveCount(3);
    await expect(popup.getByRole("checkbox", { checked: true })).toHaveCount(1);
    expect(await countScheduled()).toBe(before);
    await popup.getByRole("button", { name: "Review (1)" }).click();
    await expect(popup.getByText("Beach")).toBeVisible();
    await expect(popup.getByText("Birds")).toHaveCount(0);
    await popup.getByRole("button", { name: "Confirm (1)" }).click();
    await expect(popup).toHaveCount(0);
    expect(await countScheduled()).toBe(before + 1);
    const scheduled = await app.db.query(
      "SELECT scheduled_at FROM posts p JOIN post_revisions r ON p.id=r.post_id AND p.revision=r.revision WHERE r.content->>'title'='Beach'",
    );
    expect(scheduled.rows[0].scheduled_at.toISOString()).toBe(new Date(planned).toISOString());
    await page.getByRole("button", { name: "Switch brand" }).click();
    await page.getByRole("button", { name: "New brand" }).click();
    await page.getByPlaceholder("Senda Studio").fill("Empty Studio");
    await page.getByRole("button", { name: "Create brand" }).click();
    await expect(page.locator(".brand-button")).toContainText("Empty Studio");
    await expect(page.locator(".account-line")).toHaveCount(0);
    await expect(page.locator(".post-row")).toHaveCount(0);
    const previous = (await page.context().cookies()).find(
      (cookie) => cookie.name === "loropost",
    )!.value;
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByLabel("Current password").fill(password);
    const nextPassword = secret();
    await page.getByLabel("New password", { exact: true }).fill(nextPassword);
    await page.getByLabel("Repeat new password").fill(nextPassword);
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText(/Password changed/)).toBeVisible();
    const previousSession = await fetch(root + "/api/session", {
      headers: { cookie: "loropost=" + previous },
    });
    expect(previousSession.status).toBe(401);
    expect((await page.request.get(root + "/api/session")).status()).toBe(200);
    expect(errors).toEqual([]);
  } catch (error) {
    if (!page.isClosed()) await capture("tour-failure").catch(() => {});
    throw error;
  } finally {
    await app.close();
  }
});
