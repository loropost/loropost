import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import pg from "pg";
import { S3Client, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { mkdirSync } from "node:fs";
export const root = "http://127.0.0.1:3411";
export const secret = () => randomBytes(32).toString("base64url");
export async function standalone() {
  const database = new URL(process.env.DATABASE_URL || "");
  const endpoint = new URL(process.env.S3_ENDPOINT || "");
  if (
    !["localhost", "127.0.0.1"].includes(database.hostname) ||
    !["localhost", "127.0.0.1"].includes(endpoint.hostname) ||
    process.env.LIVE_PROVIDERS
  )
    throw new Error("Local services required for browser tests");
  const name = "loropost_test_" + randomBytes(8).toString("hex");
  const admin = new pg.Client({ connectionString: database.href });
  await admin.connect();
  await admin.query("CREATE DATABASE " + name);
  database.pathname = "/" + name;
  const db = new pg.Pool({ connectionString: database.href });
  const setupCode = secret();
  const env = {
    ...process.env,
    NODE_ENV: "production" as const,
    NEXT_TELEMETRY_DISABLED: "1",
    APP_URL: root,
    DATABASE_URL: database.href,
    TOKEN_KEYS: "1:" + secret(),
    BOOTSTRAP_HASH: createHash("sha256").update(setupCode).digest("hex"),
    DEMO_ENABLED: "true",
    LIVE_PROVIDERS: "",
    MCP_CLIENTS: JSON.stringify({ studio: ["http://127.0.0.1:4137/callback"] }),
  };
  mkdirSync(".local", { mode: 0o700, recursive: true });
  let worker: ChildProcess | undefined, web: ChildProcess | undefined;
  const startWorker = async () => {
    worker = spawn(process.execPath, ["--import", "tsx", "apps/worker/main.ts"], {
      env,
      stdio: ["ignore", "ignore", "inherit"],
    });
    for (let attempt = 0; attempt < 80; attempt++) {
      if ((await db.query("SELECT 1 FROM worker_heartbeats")).rowCount) return;
      await delay(150);
    }
    throw new Error("Worker not ready");
  };
  async function stop(child?: ChildProcess) {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const done = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 7000);
    await done;
    clearTimeout(timer);
  }
  const stopWorker = async () => stop(worker);
  async function close() {
    await stopWorker();
    await stop(web);
    const s3 = new S3Client({
      endpoint: endpoint.origin,
      region: process.env.S3_REGION,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY!,
        secretAccessKey: process.env.S3_SECRET_KEY!,
      },
    });
    const rows = (
      await db
        .query("SELECT workspace_id,id,object_key,preview_key FROM media_assets")
        .catch(() => ({ rows: [] }))
    ).rows;
    for (const row of rows)
      for (const Key of [
        row.object_key,
        row.preview_key,
        `incoming/${row.workspace_id}/${row.id}`,
      ].filter(Boolean)) {
        await s3.send(new DeleteObjectCommand({ Bucket: process.env.S3_BUCKET, Key })).catch(() => {});
      }
    s3.destroy();
    await db.end();
    await admin.query("DROP DATABASE " + name);
    await admin.end();
  }
  try {
    execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], { env });
    web = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "apps/web", "-H", "127.0.0.1", "-p", "3411"],
      { env, stdio: ["ignore", "ignore", "inherit"] },
    );
    for (let attempt = 0; attempt < 100; attempt++) {
      if (web.exitCode !== null) throw new Error("Server startup failed");
      if (
        await fetch(root + "/api/health")
          .then((res) => res.ok)
          .catch(() => false)
      )
        break;
      await delay(150);
    }
    await startWorker();
    return { setupCode, db, startWorker, stopWorker, close, env };
  } catch (error) {
    await close();
    throw error;
  }
}
