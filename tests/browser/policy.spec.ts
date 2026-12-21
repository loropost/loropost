import { test, expect } from "@playwright/test";
import { root, secret, standalone } from "./standalone";

test("the configured operator pages require an explicit acceptance of the current text", async ({
  page,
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
    await create.click();
    expect((await app.db.query("SELECT 1 FROM users")).rowCount).toBe(0);
    await agree.check();
    await create.click();
    await expect(page.getByPlaceholder("Senda Studio")).toBeVisible();
    expect((await app.db.query("SELECT 1 FROM policy_acceptances")).rowCount).toBe(1);
  } finally {
    await app.close();
  }
});
