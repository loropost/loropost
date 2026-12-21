import { test, expect } from "@playwright/test";
import { root, secret, standalone } from "./standalone";

test("the configured operator pages require an explicit acceptance of the current text", async ({
  page,
  browser,
}) => {
  const app = await standalone(true);
  try {
    const owner = {
      email: "policy@example.invalid",
      password: secret(),
      code: app.setupCode,
      action: "setup",
    };
    for (const payload of [owner, { ...owner, acceptedPolicy: "0".repeat(64) }]) {
      const response = await page.request.post(root + "/api/session", {
        data: payload,
        headers: { Origin: root },
      });
      expect(response.status()).toBe(422);
      expect((await response.json()).error).toBe("policy_consent_required");
    }
    const staticPage = await browser.newPage({ javaScriptEnabled: false, locale: "en-GB" });
    try {
      await staticPage.goto(root);
      await expect(staticPage.getByRole("switch", { name: "Dark mode" })).toBeDisabled();
      await expect(staticPage.getByRole("button", { name: "Español" })).toBeDisabled();
      const form = staticPage.locator("form");
      await expect(form).toHaveAttribute("method", "post");
      await expect(form).toHaveAttribute("action", "/api/session");
      await expect(form.locator("input[name=password]")).toBeDisabled();
      await expect(form.locator("input[name=code]")).toBeDisabled();
      await expect(form.getByRole("button", { name: "Create", exact: true })).toBeDisabled();
      const notice = form.locator("noscript p");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText("Enable JavaScript to sign in securely.");
    } finally {
      await staticPage.close();
    }
    await page.goto("/");
    for (const [name, path] of [
      ["Privacy policy", "privacy"],
      ["Terms of use", "terms"],
      ["Request data deletion", "remove"],
    ]) {
      await expect(page.getByRole("link", { name })).toHaveAttribute(
        "href",
        "https://studio.example.invalid/" + path,
      );
    }
    await page.getByLabel("Email address").fill(owner.email);
    await page.locator("input[name=password]").fill(owner.password);
    await page.locator("input[name=code]").fill(owner.code);
    const agree = page.getByRole("checkbox", { name: /I agree to the privacy/ });
    await expect(agree).not.toBeChecked();
    const create = page.getByRole("button", { name: "Create", exact: true });
    await expect(create).toBeDisabled();
    expect((await app.db.query("SELECT 1 FROM users")).rowCount).toBe(0);
    await agree.check();
    await expect(create).toBeEnabled();
    await agree.uncheck();
    await expect(create).toBeDisabled();
    await agree.check();
    const completion = page.waitForResponse(
      (response) => response.url() === root + "/api/session" && response.request().method() === "POST",
    );
    await create.click();
    expect((await completion).status()).toBe(200);
    await expect(page).toHaveURL(root + "/");
    await expect(page.getByPlaceholder("Senda Studio")).toBeVisible();
    expect((await app.db.query("SELECT 1 FROM policy_acceptances")).rowCount).toBe(1);
  } finally {
    await app.close();
  }
});
