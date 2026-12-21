import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { standalone, secret, root } from "./standalone";

test("mobile composer protects pending media, reviews the persisted variants and schedules the requested occurrence", async ({
  page,
}) => {
  const app = await standalone();
  const uploads = Promise.withResolvers<void>();
  const writes = Promise.withResolvers<void>();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const owner = async (path: string, data: unknown) => {
    const response = await page.request.post(root + path, { data, headers: { Origin: root } });
    expect(response.ok(), path).toBeTruthy();
    return response.json();
  };
  const button = (name: string) => page.getByRole("dialog").getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  const noOverflow = async () => {
    expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
      true,
    );
  };
  const calendar = async (brandId: string) =>
    (await owner("/api/v1/get_calendar", { brandId })).items[0];
  try {
    await owner("/api/session", {
      action: "setup",
      email: "owner@example.invalid",
      password: secret(),
      code: app.setupCode,
    });
    const { id: brandId } = await owner("/api/v1/create_brand", {
      name: "Lagoon",
      timezone: "Europe/Madrid",
      simulated: true,
      requestId: randomUUID(),
    });
    for (const [name, network] of [
      ["Lagoon Photo", "instagram"],
      ["Lagoon Films", "youtube"],
    ])
      await owner("/api/v1/add_simulated_account", {
        brandId,
        requestId: randomUUID(),
        name,
        network,
        behavior: "success",
      });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByRole("button", { name: "New post" }).first().click();
    const title = page.getByPlaceholder("Give your post a title");
    await title.fill("Island diary");
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toMatch(/unsaved changes/);
      await dialog.dismiss();
    });
    await page.keyboard.press("Escape");
    await expect(title).toHaveValue("Island diary");
    await page.getByPlaceholder("What would you like to share?").fill("A shared caption");
    await modal.getByRole("button", { name: /Lagoon Photo/ }).click();
    await modal.getByRole("button", { name: /Lagoon Films/ }).click();
    const film = modal.locator("details.variant").filter({ hasText: "Lagoon Films" });
    await film.locator("summary").click();
    await film.locator("input").fill("Longer edition");
    await film.locator("textarea").fill("Video edition");
    await film.getByLabel("Visibility").selectOption("unlisted");
    await film.getByLabel("Made for kids").selectOption("false");
    await film.getByLabel("Contains altered or synthetic content").selectOption("true");
    const buffer = await sharp({
      create: { width: 720, height: 720, channels: 3, background: "#1a9473" },
    })
      .jpeg()
      .toBuffer();
    await page.route("**/api/v1/complete_upload", async (route) => {
      await uploads.promise;
      await route.continue();
    });
    await modal
      .locator('input[type="file"]')
      .setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer });
    await expect(button("Review")).toBeDisabled();
    await expect(button("Save draft")).toBeDisabled();
    await expect(modal.getByText(/Wait for all files/)).toBeVisible();
    uploads.resolve();
    await expect(modal.locator(".media-order img")).toHaveCount(1, { timeout: 25000 });
    await expect(button("Review")).toBeEnabled();
    await noOverflow();
    await page.route("**/api/v1/create_draft", async (route) => {
      await writes.promise;
      await route.continue();
    });
    await button("Review").click();
    await expect(title).toBeDisabled();
    await expect(film.locator("textarea")).toBeDisabled();
    writes.resolve();
    await expect(modal.locator(".preview")).toHaveCount(2);
    const preview = modal.locator(".preview").filter({ hasText: "Lagoon Films" });
    await expect(preview).toContainText("Longer edition");
    await expect(preview).toContainText("Video edition");
    await expect(preview).toContainText("Visibility · Unlisted");
    await expect(preview).toContainText("Made for kids · No");
    await expect(preview).toContainText("Contains altered or synthetic content · Yes");
    await expect(modal.locator(".preview img")).toHaveCount(2);
    await noOverflow();
    const year = new Date().getUTCFullYear() + 1;
    const october = new Date(Date.UTC(year, 10, 0));
    october.setUTCDate(october.getUTCDate() - october.getUTCDay());
    const day = october.toISOString().slice(0, 10);
    await modal.locator('input[type="datetime-local"]').fill(day + "T02:30");
    const fold = modal.getByLabel("This time occurs twice.");
    await expect(fold).toBeVisible();
    await fold.selectOption("earlier");
    await expect(modal.locator(".instant")).toContainText(day + " 00:30");
    await fold.selectOption("later");
    await expect(modal.locator(".instant")).toContainText(day + " 01:30");
    await noOverflow();
    await modal.locator(".primary").filter({ hasText: "Schedule" }).click();
    await expect(button("Reschedule")).toBeVisible();
    await expect(modal).toContainText("Video edition");
    await expect(modal).toContainText("Longer edition");
    await expect(modal).toContainText("Visibility · Unlisted");
    await noOverflow();
    const scheduled = await calendar(brandId);
    expect(scheduled.scheduledAt).toBe(day + "T01:30:00.000Z");
    expect(scheduled.content.mediaIds).toHaveLength(1);
    expect(scheduled.content.targets[1].title).toBe("Longer edition");
    await button("Reschedule").click();
    await expect(fold).toHaveValue("later");
    await expect(modal.locator(".instant")).toContainText(day + " 01:30");
    await modal.locator('input[type="datetime-local"]').fill(day + "T04:00");
    await button("Confirm").click();
    await expect.poll(async () => (await calendar(brandId)).revision).toBe(2);
    await expect(button("Cancel schedule")).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await button("Cancel schedule").click();
    await expect.poll(async () => (await calendar(brandId)).status).toBe("cancelled");
    await expect(modal.locator(".delivery .state.cancelled")).toHaveCount(2);
    await button("Edit").click();
    await button("Review").click();
    await modal.locator(".segmented").getByText("Publish immediately").click();
    await modal.locator(".primary").filter({ hasText: "Publish immediately" }).click();
    await expect(modal.locator(".delivery .state.published")).toHaveCount(2, { timeout: 20000 });
    const result = await calendar(brandId);
    expect(result.revision).toBe(3);
    expect(
      (
        await app.db.query(
          "SELECT count(*)::int AS receipts, sum(requests)::int AS sends FROM simulation_receipts",
        )
      ).rows[0],
    ).toEqual({ receipts: 2, sends: 2 });
    expect(errors).toEqual([]);
  } catch (error) {
    await page.screenshot({ path: ".local/composer-failure.png" });
    throw error;
  } finally {
    uploads.resolve();
    writes.resolve();
    await app.close();
  }
});
