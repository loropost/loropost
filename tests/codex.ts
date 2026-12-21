// Optional, offline Codex app-server interoperability check. No agent turn or model request.
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { standalone, root, secret } from "./browser/standalone";

async function check(token: string) {
  const home = await mkdtemp(resolve(".local/codex-test-"));
  const config = `[mcp_servers.loropost]
url = "${root}/mcp"
bearer_token_env_var = "LOROPOST_MCP_TOKEN"
`;
  await writeFile(join(home, "config.toml"), config, { mode: 0o600 });
  const app = spawn("codex", ["app-server"], {
    cwd: home,
    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR,
      HOME: home,
      CODEX_HOME: home,
      LOROPOST_MCP_TOKEN: token,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  app.stderr.resume();
  app.stdin.on("error", () => {});
  app.on("error", () => console.error("Could not run the Codex app-server"));
  const lines = createInterface({ input: app.stdout });
  const pending = new Map<number, (value: any) => void>();
  app.once("close", () => {
    for (const settle of pending.values()) settle({ error: { code: "app_server_closed" } });
  });
  let id = 0;
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    if (!message.method && message.id) pending.get(message.id)?.(message);
  });
  function send(data: unknown) {
    app.stdin.write(JSON.stringify(data) + "\n");
  }
  async function invoke(method: string, params: unknown) {
    const key = ++id;
    return new Promise<any>((accept, reject) => {
      const timer = setTimeout(() => reject(new Error(method + " timed out")), 20000);
      pending.set(key, (message) => {
        pending.delete(key);
        clearTimeout(timer);
        if (message.error) reject(new Error(method + " rejected with code " + message.error.code));
        else accept(message.result);
      });
      send({ id: key, method, params });
    });
  }
  try {
    await invoke("initialize", {
      clientInfo: { name: "loropost_test", version: "0.1.0" },
      capabilities: { experimentalApi: true },
    });
    send({ method: "initialized" });
    const inventory = await invoke("mcpServerStatus/list", {
      serverName: "loropost",
      detail: "toolsAndAuthOnly",
    });
    const entry = inventory.data.find((item: { name: string }) => item.name === "loropost");
    assert(entry, "LoroPost server is missing");
    const tools = Object.keys(entry.tools);
    assert(tools.includes("list_brands") && tools.includes("get_calendar"));
    assert(
      !tools.includes("schedule_post") &&
        !tools.includes("publish_now") &&
        !tools.includes("create_access"),
    );
    console.info("Codex discovered", tools.length, "read-only tools");
    // A transient connection context is required by the app-server tool RPC.
    const context = await invoke("thread/start", { ephemeral: true, cwd: home, sandbox: "read-only" });
    const result = await invoke("mcpServer/tool/call", {
      threadId: context.thread.id,
      server: "loropost",
      tool: "list_brands",
      arguments: {},
    });
    assert(!result.isError);
    const items = result.structuredContent?.items ?? JSON.parse(result.content[0].text).items;
    assert.equal(items.length, 1);
    assert.equal(items[0].name, "Client fixture");
    console.info("Codex retrieved the single authorized brand");
  } finally {
    lines.close();
    const exit = app.pid && app.exitCode === null && !app.signalCode ? once(app, "exit") : undefined;
    app.stdin.end();
    const timer = setTimeout(() => app.kill("SIGKILL"), 4000);
    await exit;
    clearTimeout(timer);
    await rm(home, { recursive: true, force: true });
  }
}
const version = spawnSync("codex", ["--version"], { encoding: "utf8", timeout: 5000 });
if (version.error || version.status !== 0)
  throw new Error("Install Codex CLI on PATH to run this optional test.");
console.info(version.stdout.trim());
const test = await standalone();
try {
  let session = "";
  async function post(path: string, body: unknown) {
    const response = await fetch(root + path, {
      method: "POST",
      headers: { origin: root, "Content-Type": "application/json", cookie: session },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(path + " returned " + response.status);
    const fresh = response.headers.get("set-cookie");
    if (fresh) session = fresh.split(";")[0];
    return response.json();
  }
  await post("/api/session", {
    action: "setup",
    email: "owner@example.invalid",
    password: secret(),
    code: test.setupCode,
  });
  const brand = await post("/api/v1/create_brand", {
    requestId: randomUUID(),
    name: "Client fixture",
    timezone: "UTC",
    simulated: true,
  });
  const access = await post("/api/v1/create_access", {
    label: "Isolated Codex",
    audience: "mcp",
    brandId: brand.id,
    scopes: ["read"],
    days: 1,
  });
  await check(access.token);
} finally {
  await test.close();
}
