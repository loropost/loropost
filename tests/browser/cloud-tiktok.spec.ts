import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cloudHeaders, root, standalone } from "./standalone";
import type { Content } from "../../packages/contracts/index";

// This is a local UX test. The browser receives a fictional creator profile
// and preview. No account is linked or authorized. No post is submitted.
// The integration suite separately exercises server-side review and delivery.
test("Cloud TikTok Direct Post requires a human privacy choice, disclosure and fresh consent", async ({
  page,
}) => {
  const app = await standalone(true, false, { mode: "cloud", directTikTok: true });
  const creator = {
    name: "Senda Studio",
    network: "tiktok",
    handle: "@senda.example",
    state: "active",
    id: randomUUID(),
  };
  const dialog = page.getByRole("dialog");
  const actions = dialog.locator(".composer-footer");
  const settings = dialog.locator(".creator-fields");
  const capture = async (label: string) => {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: ".local/tiktok-review-" + label + ".png", animations: "disabled" });
  };
  const saved = { postId: randomUUID(), revision: 1 };
  let content: Content | undefined;
  let approvals = 0;
  try {
    await app.signInCloud(page);
    const brand = await page.request.post(root + "/api/v1/create_brand", {
      headers: await cloudHeaders(page),
      data: {
        name: "Senda Studio",
        timezone: "Europe/Madrid",
        simulated: false,
        requestId: randomUUID(),
      },
    });
    expect(brand.ok()).toBe(true);
    await page.route("**/api/v1/list_accounts", (route) =>
      route.fulfill({ json: { items: [creator] } }),
    );
    await page.route("**/api/v1/get_creator_info", (route) =>
      route.fulfill({
        json: {
          mode: "direct",
          nickname: "Senda Studio",
          username: "senda.example",
          options: ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"],
          comments: true,
          duet: false,
          stitch: true,
          maxDuration: 60,
        },
      }),
    );
    await page.route(/\/api\/v1\/(create|update)_draft$/, (route) => {
      content = route.request().postDataJSON().content;
      return route.fulfill({ json: saved });
    });
    await page.route("**/api/v1/preview_post", (route) =>
      route.fulfill({
        json: {
          ...saved,
          valid: true,
          creatorMode: "direct",
          usage: { sends: 1, transferBytes: bytes.length },
          variants: [
            {
              network: "tiktok",
              account: "Senda Studio · @senda.example",
              text: content?.text,
              mediaIds: content?.mediaIds,
              ...content?.targets[0],
            },
          ],
          issues: [],
          warnings: [],
        },
      }),
    );
    await page.route(/\/api\/v1\/(schedule_post|publish_now|enqueue_posts)$/, (route) => {
      approvals++;
      return route.abort();
    });
    await page.goto("/");
    await page.getByRole("button", { name: "New post", exact: true }).first().click();
    await page
      .getByPlaceholder("What would you like to share?")
      .fill("First light on the coast. #sunrise");
    const bytes =
      process.env.LORO_REHEARSAL === "1"
        ? readFileSync(".local/loropost-review-sample.mp4")
        : execFileSync(
            "ffmpeg",
            [
              "-loglevel",
              "error",
              "-f",
              "lavfi",
              "-i",
              "testsrc2=s=360x640:r=24:d=4",
              "-c:v",
              "libx264",
              "-pix_fmt",
              "yuv420p",
              "-movflags",
              "frag_keyframe+empty_moov",
              "-f",
              "mp4",
              "pipe:1",
            ],
            { maxBuffer: 4000000 },
          );
    await dialog
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: "sunrise.mp4", mimeType: "video/mp4", buffer: bytes });
    await expect(dialog.locator(".media-order img")).toHaveCount(1, { timeout: 30000 });
    await dialog.locator(".destination-toggle").filter({ hasText: creator.name }).click();
    await expect(dialog.locator(".destination-edit.pending")).toHaveCount(1);
    await dialog.getByRole("button", { name: /Customize · Senda Studio/ }).click();
    await expect(settings).toContainText("@senda.example");
    const visibility = settings.getByRole("combobox");
    const permission = (name: RegExp) => settings.getByRole("checkbox", { name });
    await expect(visibility).toHaveValue("");
    await expect(settings.locator("input:checked")).toHaveCount(0);
    await expect(permission(/Allow Duet/)).toBeDisabled();
    await capture("choices");
    await permission(/Disclose commercial/).check();
    await expect(actions.getByRole("button", { name: "Review" })).toBeDisabled();
    await expect(settings).toContainText("Choose your brand");
    await permission(/Branded content/).check();
    await expect(visibility.locator('option[value="SELF_ONLY"]')).toBeDisabled();
    await visibility.selectOption("PUBLIC_TO_EVERYONE");
    await expect(settings).toContainText("paid partnership");
    await permission(/Promoting my/).check();
    await expect(settings).toContainText("paid partnership");
    await capture("disclosure");
    await permission(/Branded content/).uncheck();
    await visibility.selectOption("SELF_ONLY");
    await expect(permission(/Branded content/)).toBeDisabled();
    await expect(settings).toContainText("promotional content");
    await permission(/Disclose commercial/).uncheck();
    await expect(dialog.locator(".destination-edit.pending")).toHaveCount(0);
    await actions.getByRole("button", { name: "Review" }).click();
    await expect(dialog.locator(".preview")).toContainText("Only me");
    await expect(dialog.getByRole("link", { name: "Music Usage Confirmation" })).toHaveAttribute(
      "href",
      /^https:\/\/www\.tiktok\.com\//,
    );
    await expect(dialog.getByRole("link", { name: "Branded Content Policy" })).toHaveCount(0);
    const approve = dialog.getByRole("checkbox", { name: /authorize direct publication/ });
    const commit = actions.locator(".primary");
    await expect(commit).toBeDisabled();
    const video = dialog.locator("video");
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
    await video.evaluate(async (v: HTMLVideoElement) => {
      v.muted = true;
      await v.play();
    });
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
    await video.evaluate((v: HTMLVideoElement) => v.pause());
    await capture("preview");
    await approve.check();
    await expect(commit).toBeEnabled();
    await capture("consent");
    await actions.getByRole("button", { name: "Back" }).click();
    await actions.getByRole("button", { name: "Review" }).click();
    await expect(approve).not.toBeChecked();
    await expect(commit).toBeDisabled();
    await page.setViewportSize({ width: 390, height: 844 });
    await approve.scrollIntoViewIfNeeded();
    await capture("mobile");
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(approvals).toBe(0);
    expect((await app.db.query("SELECT count(*)::int AS n FROM post_targets")).rows[0].n).toBe(0);
  } finally {
    await app.close();
  }
});
