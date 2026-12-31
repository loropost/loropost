import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { standalone, secret, root } from "./standalone";

test("queues, repeating posts, feeds, labels, alerts and comments work from the dashboard", async ({
  page,
}) => {
  const app = await standalone();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const owner = async (path: string, data: unknown) => {
    const response = await page.request.post(root + path, { data, headers: { Origin: root } });
    expect(response.ok(), path).toBeTruthy();
    return response.json();
  };
  const modal = page.getByRole("dialog");
  const main = page.getByRole("main");
  const capture = async (name: string) => {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      name,
    ).toBe(true);
    await page.screenshot({ path: ".local/automation-" + name + ".png" });
  };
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
    const accounts: { id: string }[] = [];
    for (const [name, network, behavior] of [
      ["Lagoon Photo", "instagram", "success"],
      ["Lagoon Page", "facebook", "fail_once"],
    ])
      accounts.push(
        await owner("/api/v1/add_simulated_account", {
          brandId,
          requestId: randomUUID(),
          name,
          network,
          behavior,
        }),
      );
    const post = async (text: string, account: number) =>
      (
        await owner("/api/v1/create_draft", {
          brandId,
          requestId: randomUUID(),
          content: { title: text, text, mediaIds: [], targets: [{ accountId: accounts[account].id }] },
        })
      ).postId as string;
    for (const [index, text] of ["Sunrise guide", "Tide table"].entries())
      await owner("/api/v1/publish_now", {
        brandId,
        postId: await post(text, index),
        revision: 1,
        requestId: randomUUID(),
      });

    // A failed delivery is visible without looking for it.
    await expect
      .poll(async () => (await owner("/api/v1/list_alerts", { brandId })).items.length)
      .toBe(1);
    await page.goto("/");
    const alerts = page.getByRole("region", { name: "Alerts" });
    await expect(alerts).toContainText("Could not publish");
    await expect(alerts).toContainText("Tide table");
    await capture("home");
    await alerts.getByRole("button", { name: "Mark as read" }).click();
    await expect(alerts).toHaveCount(0);

    await page.getByRole("link", { name: "Automation" }).click();
    await main.getByRole("button", { name: "New queue" }).click();
    await modal.getByRole("textbox", { name: "Name", exact: true }).fill("Evenings");
    await modal.getByRole("button", { name: "Sunday" }).click();
    await modal.getByLabel("Time 1").fill("20:15");
    await modal.getByRole("button", { name: "Add time" }).click();
    await modal.getByLabel("Time 2").fill("07:30");
    await modal.getByLabel("Random delay").selectOption("30");
    await capture("queue-form");
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    const queue = main.getByRole("article", { name: "Evenings" });
    await expect(queue).toContainText("Mon, Tue, Wed, Thu, Fri, Sat · 07:30, 20:15 · Europe/Madrid");
    await expect(queue).toContainText("Next free slot");

    await main.getByRole("button", { name: "Labels" }).click();
    await main.getByRole("button", { name: "New label" }).click();
    await modal.getByRole("textbox", { name: "Name", exact: true }).fill("Series");
    await modal.getByRole("button", { name: "Violet" }).click();
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(main.getByRole("article", { name: "Series" })).toBeVisible();

    // The composer offers the queue next to an exact time.
    await main.getByRole("button", { name: "New post" }).click();
    await page.getByPlaceholder("Give your post a title").fill("Harbour walk");
    await page.getByPlaceholder("What would you like to share?").fill("Five stops");
    await modal.getByRole("button", { name: /Lagoon Photo/ }).click();
    await modal.getByRole("button", { name: "Review" }).click();
    await modal
      .getByRole("combobox", { name: "When", exact: true })
      .selectOption({ label: "Queue · Evenings" });
    await expect(modal).toContainText("Next free slot");
    // Losing the list of queues must not turn the choice into an exact time.
    const offline = page.waitForEvent("requestfailed", (request) =>
      request.url().endsWith("/list_queues"),
    );
    await page.route("**/api/v1/list_queues", (route) => route.abort());
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await offline;
    await expect(modal.getByRole("combobox", { name: "When", exact: true })).toHaveValue(/.+/);
    await expect(modal).toContainText("Next free slot");
    await page.unroute("**/api/v1/list_queues");
    await capture("composer-queue");
    await modal.getByRole("button", { name: "Schedule", exact: true }).last().click();
    const detail = page.getByRole("dialog", { name: "Post details" });
    await expect(detail).toContainText("Harbour walk");
    await detail.getByRole("button", { name: "Labels" }).click();
    await detail.getByRole("button", { name: "Series" }).click();
    await expect(detail.getByRole("button", { name: "Series" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await detail.getByRole("button", { name: "Done" }).click();
    await detail.getByRole("button", { name: "Repeat" }).click();
    const repeat = page.getByRole("dialog", { name: "Repeat" });
    // Escape closes one dialog at a time.
    await repeat.getByLabel("Frequency").press("Escape");
    await expect(repeat).toHaveCount(0);
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: "Repeat" }).click();
    await repeat.getByRole("button", { name: "Thursday" }).click();
    await repeat.getByLabel("Time", { exact: true }).fill("11:45");
    await repeat.getByLabel("Frequency").selectOption("2");
    await capture("repeat-form");
    // The series exists although its answer was lost. Trying again must not create another one.
    await page.route("**/api/v1/save_recurrence", async (route) => {
      await route.fetch();
      await route.abort();
    });
    await repeat.getByRole("button", { name: "Approve and repeat" }).click();
    await expect(repeat.getByRole("alert")).toContainText("Could not connect");
    await expect(repeat).toContainText("This post already repeats · Mon, Thu · 11:45");
    await page.unroute("**/api/v1/save_recurrence");
    await repeat.getByRole("button", { name: "Approve and repeat" }).click();
    await expect(repeat).toHaveCount(0);
    expect((await owner("/api/v1/list_recurrences", { brandId })).items).toHaveLength(1);
    await capture("detail");
    await detail.getByRole("button", { name: "Close" }).click();

    await main.getByRole("button", { name: "Repeating" }).click();
    const series = main.getByRole("article", { name: "Harbour walk" });
    await expect(series).toContainText("Mon, Thu · 11:45 · Europe/Madrid · Every 2 weeks");
    await series.getByRole("button", { name: /Pause/ }).click();
    await expect(series).toContainText("Paused");
    await capture("repeating");

    await main.getByRole("button", { name: "RSS" }).click();
    await main.getByRole("button", { name: "Add feed" }).click();
    await modal.getByRole("textbox", { name: "Name", exact: true }).fill("Blog");
    await modal.getByLabel("Feed address").fill("https://192.168.1.20/feed");
    await modal.getByLabel("Lagoon Photo").check();
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "public https://" })).toBeVisible();
    await app.stopWorker();
    await modal.getByLabel("Feed address").fill("https://blog.loropost.com/feed.xml");
    await modal.getByLabel("What to do with new entries").selectOption({ label: "Queue · Evenings" });
    await expect(modal).toContainText("published without review");
    await capture("feed-form");
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(main.getByRole("article", { name: "Blog" })).toContainText("Queue · Evenings");

    await main.getByRole("button", { name: "External alerts" }).click();
    await main.getByRole("button", { name: "Add destination" }).click();
    await modal.getByRole("textbox", { name: "Name", exact: true }).fill("Server");
    await modal.getByLabel("Service").selectOption("json");
    await modal.getByLabel("Webhook address").fill("https://hooks.loropost.com/private-path");
    await capture("webhook-form");
    await modal.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modal.locator("code")).toHaveText(/^whsec_/);
    await modal.getByRole("button", { name: "Done" }).click();
    const hook = main.getByRole("article", { name: "Server" });
    await expect(hook).toContainText("hooks.loropost.com");
    await expect(hook).not.toContainText("private-path");
    await capture("webhooks");

    await page.getByRole("link", { name: "Calendar" }).click();
    await main.getByRole("button", { name: "List" }).click();
    await main.getByLabel("Label").selectOption({ label: "Series" });
    // The last slot of the month may have passed, even while the list still shows this month.
    const queued = await owner("/api/v1/get_calendar", { brandId, search: "Harbour walk" });
    expect(queued.items).toHaveLength(1);
    const scheduledAt = queued.items[0].scheduledAt;
    const month = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Madrid",
      month: "long",
      year: "numeric",
    }).format(new Date(scheduledAt));
    const heading = main.locator(".calendar .section-head h2");
    if ((await heading.innerText()) !== month)
      await main.getByRole("button", { name: "Next", exact: true }).click();
    await expect(heading).toHaveText(month);
    await expect(main.locator(".agenda-row")).toHaveCount(1);
    await expect(main.locator(".agenda-row")).toContainText("Harbour walk");
    await expect(main.locator(".agenda-row time")).toHaveAttribute("datetime", scheduledAt);
    await main.getByRole("button", { name: "All dates", exact: true }).click();
    await expect(main.locator(".agenda-row")).toHaveCount(1);
    await expect(main.locator(".agenda-row time")).toHaveAttribute("datetime", scheduledAt);
    await capture("calendar");

    await page.getByRole("link", { name: "Comments" }).click();
    const comment = main.getByRole("article").first();
    await expect(comment).toContainText("Where was this taken?");
    await comment.getByRole("button", { name: "Reply" }).click();
    await comment.getByLabel("Public reply").fill("At the old harbour.");
    await capture("comments");
    await comment.getByRole("button", { name: "Publish reply" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Reply published" })).toBeVisible();

    // The same screens in Spanish on a phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Language" }).click();
    await page.goto("/#automation");
    await expect(main.getByRole("heading", { name: "Automatización" })).toBeVisible();
    await expect(main.getByRole("article", { name: "Evenings" })).toBeVisible();
    await capture("mobile-queues");
    await main.getByRole("button", { name: "Avisos externos" }).click();
    await expect(main.getByRole("article", { name: "Server" })).toBeVisible();
    await capture("mobile-webhooks");
    await page.goto("/#comments");
    await expect(main.getByRole("article").first()).toBeVisible();
    await capture("mobile-comments");
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
