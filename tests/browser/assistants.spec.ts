import { test, expect, type Page } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { root, secret, standalone } from "./standalone";
import { assistants } from "../../apps/web/assistants";

async function setupOwner(page: Page, setupCode: string) {
  const post = async (path: string, data: unknown) =>
    page.request.post(root + path, { headers: { Origin: root }, data });
  expect(
    (
      await post("/api/session", {
        action: "setup",
        email: "owner@example.invalid",
        password: secret(),
        code: setupCode,
      })
    ).ok(),
  ).toBe(true);
  const created = await post("/api/v1/create_brand", {
    requestId: randomUUID(),
    name: "Palm Atlas",
    timezone: "Europe/Madrid",
    simulated: true,
  });
  const { id: brandId } = await created.json();
  return brandId;
}

const front = "https://studio.example.invalid";
async function interceptProviders(page: Page) {
  // Serve the isolated dashboard at an intercepted HTTPS origin. Neither provider receives traffic.
  await page.route(front + "/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const response = await page.request.fetch(root + url.pathname + url.search, {
      method: req.method(),
      headers: { Origin: root, "Content-Type": req.headers()["content-type"] ?? "application/json" },
      data: req.postDataBuffer() ?? undefined,
      maxRedirects: 0,
    });
    await route.fulfill({ response });
  });
  await page
    .context()
    .route(/^https:\/\/(claude\.ai|chatgpt\.com)\//, (route) =>
      route.fulfill({ body: "Test provider", contentType: "text/plain" }),
    );
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          if (document.body.dataset.blockCopy) throw new DOMException("Blocked", "NotAllowedError");
          document.body.dataset.clip = value;
        },
      },
    }),
  );
}

async function launch(page: Page, name: string) {
  const opened = page.waitForEvent("popup");
  await page.getByRole("link", { name }).click();
  const popup = await opened;
  await popup.waitForLoadState("domcontentloaded");
  const url = new URL(popup.url());
  await popup.close();
  return url;
}

test("API & MCP in the sidebar opens the correct setup for each assistant and asks for consent", async ({
  page,
  context,
}) => {
  const app = await standalone();
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.name));
  try {
    const brandId = await setupOwner(page, app.setupCode);
    const server = await (
      await page.request.get(root + "/.well-known/oauth-authorization-server")
    ).json();
    expect(server).toMatchObject({
      issuer: root,
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      grant_types_supported: ["authorization_code", "refresh_token"],
    });
    expect(server.scopes_supported).toContain("offline_access");
    const resource = await (
      await page.request.get(root + "/.well-known/oauth-protected-resource/mcp")
    ).json();
    expect(resource.resource).toBe(root + "/mcp");
    expect(resource.scopes_supported).not.toContain("offline_access");
    await page.goto("/#settings");
    await expect(page.getByRole("button", { name: /API & MCP/ })).toHaveCount(0);
    const link = page.getByRole("navigation").getByRole("link", { name: "API & MCP" });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveURL(root + "/#access");
    await expect(page.getByRole("button", { name: "Connect to Claude" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Connect to ChatGPT" })).toBeDisabled();
    await page.getByRole("button", { name: "Create key" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.locator("input[name=label]").fill("Claude");
    await dialog.getByRole("button", { name: "Create key" }).click();
    await expect(dialog.locator("code.secret")).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
    await interceptProviders(page);
    await page.goto(front + "/#access");
    await expect(page.getByRole("article")).toHaveCount(2);
    await expect(page.locator(".assistant-linked")).toHaveCount(0);
    await page.getByRole("button", { name: "Language", exact: true }).click();
    await expect(page.getByRole("heading", { name: "API y MCP" })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: ".local/access-es.png", animations: "disabled", fullPage: true });
    const claude = await launch(page, "Conectar con Claude");
    expect(claude.origin + claude.pathname).toBe("https://claude.ai/customize/connectors");
    expect(Object.fromEntries(claude.searchParams)).toEqual({
      modal: "add-custom-connector",
      connectorName: "LoroPost",
      connectorUrl: front + "/mcp",
    });
    await expect(page.getByRole("link", { name: "Conectar con ChatGPT" })).toHaveCount(0);
    const setup = page.getByRole("button", { name: "Configurar ChatGPT a mano" });
    await setup.click();
    await expect(dialog).toHaveAccessibleName("Configurar ChatGPT a mano");
    expect(context.pages()).toHaveLength(1);
    await expect(dialog.getByText("LoroPost", { exact: true })).toBeVisible();
    await expect(dialog.getByText("OAuth (CIMD)")).toBeVisible();
    await expect(dialog.locator("code")).toHaveText(front + "/mcp");
    await expect(dialog.getByText(/Añadir servidor MCP personalizado/)).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-clip", front + "/mcp");
    await expect(dialog.getByRole("status")).toContainText("Copiado");
    await page.screenshot({ path: ".local/chatgpt-setup.png", animations: "disabled" });
    const chatgpt = await launch(page, "Abrir catálogo de complementos");
    expect(chatgpt.href).toBe("https://chatgpt.com/plugins");
    await expect(dialog).toBeVisible();
    await dialog.getByText("¿No aparece el formulario?").click();
    await expect(dialog.getByText(/Configuración → Aplicaciones → Crear/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".assistant-linked")).toHaveCount(0);
    await page.getByRole("switch", { name: "Modo oscuro" }).click();
    await page.evaluate(() => {
      document.body.dataset.blockCopy = "true";
      delete document.body.dataset.clip;
    });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.getByRole("button", { name: "Espacio de trabajo" }).click();
      const mobile = page.getByRole("navigation").getByRole("link", { name: "API y MCP" });
      await expect(mobile).toBeVisible();
      await mobile.click();
      await expect(mobile).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      if (width === 390)
        await page.screenshot({
          path: ".local/access-mobile.png",
          fullPage: true,
          animations: "disabled",
        });
      await setup.click();
      await expect(dialog.getByRole("status")).toContainText("Copia manualmente");
      await expect(dialog.locator("code")).toHaveText(front + "/mcp");
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (width === 390)
        await page.screenshot({ path: ".local/chatgpt-mobile.png", animations: "disabled" });
      if (width === 320) {
        await page.evaluate(() => delete document.body.dataset.blockCopy);
        await dialog.getByRole("button", { name: "Copiar · MCP" }).click();
        await expect(dialog.getByRole("status")).toContainText("Copiado");
        await expect(page.locator("body")).toHaveAttribute("data-clip", front + "/mcp");
      }
      await dialog.getByRole("button", { name: "Cerrar" }).click();
    }
    await page.setViewportSize({ width: 1100, height: 835 });
    const auth = new URLSearchParams({
      client_id: assistants.chatgpt.clientId,
      redirect_uri: assistants.chatgpt.redirect,
      resource: root + "/mcp",
      state: secret(),
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(secret()).digest("base64url"),
      scope: "read analytics draft schedule publish offline_access",
    });
    await page.goto(root + "/oauth/authorize?" + auth.toString());
    await expect(dialog.getByText("ChatGPT", { exact: true })).toBeVisible();
    await expect(dialog.locator("select")).toHaveValue(brandId);
    await expect(dialog.getByRole("checkbox")).toHaveCount(5);
    await expect(dialog.locator("input:checked")).toHaveCount(1);
    await expect(dialog.getByLabel("Read accounts and posts")).toBeChecked();
    await dialog.getByLabel("Read accounts and posts").uncheck();
    await expect(dialog.getByRole("button", { name: "Allow" })).toBeDisabled();
    await dialog.getByLabel("Analytics").check();
    await expect(dialog.getByRole("button", { name: "Allow" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Deny" }).click();
    await page.waitForURL(assistants.chatgpt.redirect + "**");
    const refused = new URL(page.url());
    expect(refused.searchParams.get("error")).toBe("access_denied");
    expect(refused.searchParams.get("iss")).toBe(root);
    expect(refused.searchParams.has("code")).toBe(false);
    expect(failures).toEqual([]);
  } finally {
    await app.close();
  }
});

test("ChatGPT opens the configured listing directly and waits for a brand grant", async ({ page }) => {
  const id = "plugin_asdk_app_example";
  const app = await standalone(false, false, { chatgptPluginId: id });
  try {
    const brandId = await setupOwner(page, app.setupCode);
    await interceptProviders(page);
    await page.goto(front + "/#access");
    const card = page.getByRole("article", { name: "ChatGPT" });
    await expect(card.getByRole("link", { name: "Connect to ChatGPT" })).toBeVisible();
    await expect(card.getByRole("button")).toHaveCount(0);
    await page.getByRole("button", { name: "Language", exact: true }).click();
    const listing = await launch(page, "Conectar con ChatGPT");
    expect(listing.href).toBe("https://chatgpt.com/plugins/" + id);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-clip");
    await expect(card.getByRole("status")).toContainText("Termina la conexión en ChatGPT");
    await expect(card.locator(".assistant-linked")).toHaveCount(0);
    await page.screenshot({ path: ".local/chatgpt-direct.png", animations: "disabled" });
    // Simulate the other tab finishing OAuth, then returning to this dashboard.
    await app.db.query(
      `INSERT INTO access_grants(workspace_id,user_id,label,kind,fingerprint,scopes,brand_id,audience,expires_at,mcp_client,refresh_until)
       SELECT workspace_id,user_id,'ChatGPT','oauth',$1,ARRAY['read'],$2,'mcp',now()+interval '1 hour','chatgpt',now()+interval '30 days'
       FROM access_grants WHERE kind='session' LIMIT 1`,
      [secret(), brandId],
    );
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(card.locator(".assistant-linked")).toHaveText("Conectado");
    await expect(card.getByRole("status")).toHaveCount(0);
    await expect(card.getByRole("link", { name: "Volver a conectar con ChatGPT" })).toHaveAttribute(
      "href",
      listing.href,
    );
    await expect(page.locator(".assistant-card.claude .assistant-linked")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
