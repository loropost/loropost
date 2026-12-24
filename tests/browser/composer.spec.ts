import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { postcards } from "../../packages/core/postcards";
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
    await modal.getByLabel("First comment", { exact: true }).fill("Full guide on our site");
    await button("Destinations · 0").click();
    await expect(modal.getByRole("complementary", { name: "Destinations" })).toBeFocused();
    await modal.getByRole("button", { name: /Lagoon Photo/ }).click();
    await modal.getByRole("button", { name: /Lagoon Films/ }).click();
    const film = modal.getByRole("region", { name: "Lagoon Films" });
    await modal.getByRole("button", { name: /Customize · Lagoon Films/ }).click();
    await film.getByLabel("Title", { exact: true }).fill("Longer edition");
    await film.getByLabel("Caption", { exact: true }).fill("Video edition");
    await film.getByText("Tags, category and language").click();
    await film.getByLabel("Tags", { exact: true }).fill("island, travel, island");
    await film.getByLabel("Category").selectOption("19");
    await film.getByLabel("Notify subscribers").uncheck();
    await film.getByLabel("Visibility").selectOption("unlisted");
    await film.getByLabel("Made for kids").selectOption("false");
    await film.getByLabel("Contains altered or synthetic content").selectOption("true");
    await button("Done").click();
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
    await modal.getByRole("button", { name: /Customize · Lagoon Films/ }).click();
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
    await expect(film.getByLabel("Caption", { exact: true })).toBeDisabled();
    writes.resolve();
    await expect(modal.locator(".preview")).toHaveCount(2);
    const preview = modal.locator(".preview").filter({ hasText: "Lagoon Films" });
    await expect(preview).toContainText("Longer edition");
    await expect(preview).toContainText("Video edition");
    await expect(preview).toContainText("Visibility · Unlisted");
    await expect(preview).toContainText("Made for kids · No");
    await expect(preview).toContainText("Contains altered or synthetic content · Yes");
    await expect(preview).toContainText("Full guide on our site");
    await expect(preview).toContainText("island, travel");
    await expect(modal.locator(".preview-media img")).toHaveCount(2);
    await noOverflow();
    await page.screenshot({ path: ".local/composer-review-mobile.png" });
    await modal.locator(".jump-timing").click();
    await expect(modal.getByRole("complementary", { name: "When to publish" })).toBeInViewport();
    await page.setViewportSize({ width: 1024, height: 740 });
    await page.screenshot({ path: ".local/composer-review.png" });
    await noOverflow();
    await page.setViewportSize({ width: 390, height: 844 });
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
    expect(scheduled.content.firstComment).toBe("Full guide on our site");
    expect(scheduled.content.targets[1]).toMatchObject({
      title: "Longer edition",
      tags: ["island", "travel"],
      category: "19",
      notifySubscribers: false,
    });
    await button("Reschedule").click();
    await expect(fold).toHaveValue("later");
    await expect(modal.locator(".instant")).toContainText(day + " 01:30");
    await modal.locator('input[type="datetime-local"]').fill(day + "T04:00");
    // A slow refresh must not leave the buttons working on the previous revision.
    await page.route("**/api/v1/get_post_results", async (route) => {
      await new Promise((done) => setTimeout(done, 700));
      await route.continue().catch(() => {});
    });
    await button("Confirm").click();
    await expect.poll(async () => (await calendar(brandId)).revision).toBe(2);
    await expect(button("Cancel schedule")).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
    await button("Cancel schedule").click();
    await expect.poll(async () => (await calendar(brandId)).status).toBe("cancelled");
    await page.unroute("**/api/v1/get_post_results");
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

test("four destinations keep a compact shared editor and independent channel settings", async ({
  page,
}) => {
  const app = await standalone();
  const accounts = [
    { name: "Luna", network: "youtube", handle: "@luna.studio" },
    { name: "Island Trails | Travel Journal", network: "tiktok" },
    { name: "Camp North", network: "youtube", handle: "@campnorth" },
    { name: "@palm.atlas", network: "instagram" },
  ].map((item) => ({ ...item, id: randomUUID(), state: "active", avatarVersion: "test" }));
  const dialog = page.getByRole("dialog");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const capture = async (name: string) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: ".local/composer-" + name + ".png", animations: "disabled" });
  };
  const geometry = async () => {
    const layout = await dialog.evaluate((el) => {
      const footer = el.querySelector(".composer-footer")!.getBoundingClientRect();
      const bounds = el.getBoundingClientRect();
      const overflow = [
        el,
        ...el.querySelectorAll(
          ".composer-controls,.composer-frame,.composer-body,.composer-paper,.composer-destinations,.composer-footer,.destination-list,.composer-timing,.preview,.variant,.media-drop",
        ),
      ]
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.className);
      return {
        overflow,
        visible:
          footer.top >= bounds.top && footer.bottom <= Math.min(window.innerHeight, bounds.bottom) + 1,
        height: el.scrollHeight - el.clientHeight,
      };
    });
    expect(layout).toEqual({ overflow: [], visible: true, height: 0 });
  };
  const customize = (name: string) =>
    dialog.getByRole("button", { name: new RegExp("^Personalizar · " + name) });
  try {
    const call = async (path: string, data: unknown) => {
      const result = await page.request.post(root + path, { data, headers: { Origin: root } });
      expect(result.ok()).toBe(true);
    };
    await call("/api/session", {
      action: "setup",
      email: "owner@example.invalid",
      password: secret(),
      code: app.setupCode,
    });
    await call("/api/v1/create_brand", {
      name: "Palm Studio",
      timezone: "Europe/Madrid",
      simulated: false,
      requestId: randomUUID(),
    });
    const photos = await Promise.all(
      (await postcards()).slice(0, 4).map((image) => sharp(image).resize(96).webp().toBuffer()),
    );
    await page.route("**/api/v1/list_accounts", (route) =>
      route.fulfill({ json: { items: accounts } }),
    );
    await page.route("**/api/connect/avatar?*", (route) => {
      const id = new URL(route.request().url()).searchParams.get("accountId");
      return route.fulfill({
        contentType: "image/webp",
        body: photos[accounts.findIndex((account) => account.id === id)],
      });
    });
    await page.route("**/api/v1/get_creator_info", (route) =>
      route.fulfill({ json: { mode: "inbox" } }),
    );
    await page.setViewportSize({ width: 861, height: 884 });
    await page.goto("/#connections");
    await page.getByRole("button", { name: "Language", exact: true }).click();
    await page.getByRole("button", { name: "Nueva publicación", exact: true }).click();
    await expect(dialog.locator(".destination-photo img")).toHaveCount(4);
    await expect
      .poll(() =>
        dialog
          .locator(".destination-photo img")
          .evaluateAll((images) => images.every((img) => (img as HTMLImageElement).naturalWidth > 0)),
      )
      .toBe(true);
    await capture("start");
    const shared = dialog.locator(".shared-content");
    const caption = shared.getByLabel("Texto", { exact: true });
    const before = (await caption.boundingBox())!.y;
    await caption.fill("Una escapada a la costa al amanecer.");
    await shared.getByLabel("Título", { exact: true }).fill("Los colores del norte");
    for (const account of accounts)
      await dialog.locator(".destination-toggle").filter({ hasText: account.name }).click();
    await expect(dialog.locator(".destination-toggle[aria-pressed=true]")).toHaveCount(4);
    await expect(dialog.locator(".destination-edit.pending")).toHaveCount(2);
    expect((await caption.boundingBox())!.y).toBe(before);
    await geometry();
    await capture("four");
    await customize("Luna").click();
    const settings = dialog.locator(".variant");
    await settings.getByLabel("Visibilidad").selectOption("unlisted");
    await settings.getByLabel("Creado para niños").selectOption("false");
    await settings.getByLabel("Contiene material alterado o sintético").selectOption("true");
    await settings.getByLabel("Título", { exact: true }).fill("Una historia al amanecer");
    await expect(dialog.locator(".destination-edit.pending")).toHaveCount(1);
    await geometry();
    await capture("channel");
    await customize("Camp North").click();
    await expect(settings.getByLabel("Visibilidad")).toHaveValue("");
    await settings.getByLabel("Visibilidad").selectOption("private");
    await settings.getByLabel("Creado para niños").selectOption("true");
    await settings.getByLabel("Contiene material alterado o sintético").selectOption("false");
    await settings.getByLabel("Texto", { exact: true }).fill("Un nuevo camino");
    await expect(dialog.locator(".destination-edit.pending")).toHaveCount(0);
    await customize("Island Trails").click();
    await expect(settings).toContainText("Tendrás que abrir TikTok");
    await customize("@palm").click();
    await expect(settings.getByRole("button", { name: "Portada" })).toBeVisible();
    await customize("Luna").click();
    await expect(settings.getByLabel("Visibilidad")).toHaveValue("unlisted");
    await expect(settings.getByLabel("Título", { exact: true })).toHaveValue(
      "Una historia al amanecer",
    );
    await dialog.getByRole("button", { name: "Listo" }).click();
    await expect(caption).toHaveValue("Una escapada a la costa al amanecer.");
    for (const [width, height] of [
      [1440, 920],
      [1024, 690],
      [768, 760],
      [390, 844],
      [320, 620],
    ]) {
      await page.setViewportSize({ width, height });
      await geometry();
      if ([1440, 390, 320].includes(width)) await capture("shared-" + width);
      await customize("Camp North").click();
      await expect(settings.getByLabel("Visibilidad")).toHaveValue("private");
      await expect(settings.getByLabel("Texto", { exact: true })).toHaveValue("Un nuevo camino");
      await geometry();
      if (width === 390) await capture("channel-mobile");
      await dialog.getByRole("button", { name: "Listo" }).click();
    }
    await page.setViewportSize({ width: 1280, height: 768 });
    page.once("dialog", (prompt) => prompt.accept());
    await page.keyboard.press("Escape");
    await page.getByRole("switch", { name: "Modo oscuro" }).click();
    await page.getByRole("button", { name: "Nueva publicación", exact: true }).click();
    await dialog.getByRole("button", { name: /^Luna ·/ }).click();
    await dialog.getByRole("button", { name: /^Island Trails/ }).click();
    await capture("dark");
    // Drop a real file into the isolated media pipeline. No provider is contacted.
    const dataTransfer = await page.evaluateHandle(
      (bytes) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(bytes)], "island.jpg", { type: "image/jpeg" }));
        return transfer;
      },
      Array.from(await sharp(photos[0]).resize(720).jpeg().toBuffer()),
    );
    await dialog.locator(".media-drop").dispatchEvent("drop", { dataTransfer });
    await dataTransfer.dispose();
    await expect(dialog.locator(".media-order img")).toHaveCount(1, { timeout: 25000 });
    await dialog.getByRole("button", { name: "Biblioteca", exact: true }).click();
    await expect(dialog.locator(".media-tile[aria-pressed=true]")).toHaveCount(1);
    await geometry();
    await dialog.getByRole("button", { name: /^Continuar/ }).click();
    await expect(dialog.locator(".destination-toggle[aria-pressed=true]")).toHaveCount(2);
    const saved = { postId: randomUUID(), revision: 1 };
    await page.route("**/api/v1/create_draft", (route) => route.fulfill({ json: saved }));
    await page.route("**/api/v1/preview_post", (route) =>
      route.fulfill({
        json: {
          ...saved,
          valid: false,
          creatorMode: "inbox",
          variants: accounts.slice(0, 2).map((item) => ({
            accountId: item.id,
            network: item.network,
            account: item.name,
            mediaIds: [],
            title: "",
            text: "A new story",
          })),
          issues: [{ accountId: accounts[0].id, code: "video_disclosures_required" }],
          warnings: [{ accountId: accounts[1].id, code: "access_expiring" }],
        },
      }),
    );
    await dialog.getByRole("button", { name: "Revisar", exact: true }).click();
    await expect(dialog.locator(".preview.has-issues")).toContainText("Luna");
    await expect(dialog.locator(".preview .warning")).toHaveCount(1);
    await expect(dialog.locator(".preview .destination-photo img")).toHaveCount(2);
    await expect(dialog.locator(".composer-footer .primary")).toBeDisabled();
    await expect(dialog.getByRole("checkbox")).toBeDisabled();
    await geometry();
    await capture("review-dark");
    await page.setViewportSize({ width: 320, height: 620 });
    await geometry();
    await dialog.getByRole("button", { name: "Editar · Luna" }).click();
    await expect(settings.getByLabel("Visibilidad")).toHaveValue("");
    await expect(dialog.locator(".destination-toggle[aria-pressed=true]")).toHaveCount(2);
    await geometry();
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
