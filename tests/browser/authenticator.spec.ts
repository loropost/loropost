import { test, expect } from "@playwright/test";
import { TOTP, Secret } from "otpauth";
import { root, secret, standalone } from "./standalone";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

test("the owner can enroll locally, sign in with a single recovery code and remove the authenticator", async ({
  page,
}) => {
  const app = await standalone();
  try {
    const email = "operator@example.invalid";
    const password = secret();
    const post = async (path: string, data: unknown) =>
      page.request.post(root + path, { data, headers: { Origin: root } });
    expect(
      (await post("/api/session", { action: "setup", email, password, code: app.setupCode })).status(),
    ).toBe(200);
    expect(
      (
        await post("/api/v1/create_brand", {
          requestId: randomUUID(),
          name: "Secure demo",
          timezone: "UTC",
          simulated: true,
        })
      ).status(),
    ).toBe(200);
    const another = await fetch(root + "/api/session", {
      method: "POST",
      headers: { origin: root, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "login", email, password }),
    });
    expect(another.status).toBe(200);
    const cookie = another.headers.get("set-cookie")!.split(";")[0];
    expect(
      (await page.context().cookies())
        .filter((item) => item.name.startsWith("loropost"))
        .map(({ name, httpOnly, sameSite }) => [name, httpOnly, sameSite])
        .sort(),
    ).toEqual([
      ["loropost", true, "Lax"],
      ["loropost-browser", true, "Strict"],
    ]);
    // Anonymous visitors cannot make the server resize pictures.
    const optimizer = await fetch(root + "/_next/image?url=%2Fwebsite%2Fhome-en-wide.png&w=3840&q=75");
    expect(optimizer.status).toBe(404);
    await page.goto("/#settings");
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await expect(page.locator(".session-entry")).toHaveCount(2);
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator(".session-entry").getByRole("button", { name: "Sign out" }).click();
    await expect(page.locator(".session-entry")).toHaveCount(1);
    expect((await fetch(root + "/api/session", { headers: { cookie } })).status).toBe(401);
    expect((await page.request.get(root + "/api/session")).status()).toBe(200);
    await page.getByRole("button", { name: "Brand", exact: true }).click();
    const modal = page.getByRole("dialog");
    await page.getByRole("button", { name: "Set up authenticator" }).click();
    await modal.getByLabel("Current password").fill(password);
    await modal.getByRole("button", { name: "Continue" }).click();
    const qr = modal.getByRole("img", { name: "Authenticator setup QR code" });
    await expect(qr).toBeVisible();
    expect(
      await qr.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return image.src.startsWith("data:image/svg+xml;base64,") && image.naturalWidth > 0;
      }),
    ).toBe(true);
    await modal.getByText("Enter a setup key manually").click();
    const value = await modal.locator("code").innerText();
    const generator = new TOTP({ secret: Secret.fromBase32(value.trim()) });
    await modal.getByLabel("Six-digit code").fill(generator.generate());
    await modal.getByRole("button", { name: "Turn on two-step verification" }).click();
    await expect(modal.locator(".factor-codes code")).toHaveCount(10);
    const event = page.waitForEvent("download");
    await modal.getByRole("button", { name: "Download codes" }).click();
    const file = await event;
    const recovery = (await readFile(await file.path(), "utf8")).trim().split("\n");
    expect(recovery.length).toBe(10);
    await file.delete();
    await modal.getByRole("button", { name: "I saved the codes" }).click();
    await expect(page.getByText("Authenticator connected")).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByLabel("Email address").fill(email);
    await page.locator("input[name=password]").fill(password);
    const login = page.getByRole("button", { name: "Sign in", exact: true });
    await login.click();
    await page.getByLabel("Authenticator or recovery code").fill(recovery[0]);
    await login.click();
    await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByText("Recovery codes remaining · 9")).toBeVisible();
    const label = "Turn off two-step verification";
    await page.getByRole("button", { name: label }).click();
    await modal.getByLabel("Current password").fill(password);
    await modal.getByLabel("Authenticator or recovery code").fill(recovery[1]);
    await modal.getByRole("button", { name: label }).click();
    await expect(page.getByRole("button", { name: "Set up authenticator" })).toBeVisible();
    const result = await post("/api/security", { action: "status" });
    expect((await result.json()).enabled).toBe(false);
  } finally {
    await app.close();
  }
});
