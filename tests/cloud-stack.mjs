import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { strict as assert } from "node:assert";
import { setTimeout as delay } from "node:timers/promises";

// Rehearse the portable stack on an isolated Docker network. No production
// .env, provider keys, ports, database volumes or cloud APIs are used.
const key = () => randomBytes(32).toString("base64url");
const project = "loropost-rehearsal-" + randomBytes(7).toString("hex");
const db = readFileSync("compose.yaml", "utf8").match(
  /image: (postgres:18-alpine@sha256:[a-f0-9]{64})/,
);
assert(db);
const directory = mkdtempSync(join(tmpdir(), "loropost-stack-"));
const path = (name) => join(directory, name);
const save = (name, data) => writeFileSync(path(name), data, { mode: 0o600, flag: "wx" });
const write = (name, settings) =>
  save(
    name,
    Object.entries(settings)
      .map(([k, v]) => k + "=" + v + "\n")
      .join(""),
  );
const admin = key(),
  web = key(),
  worker = key(),
  common = {
    CLOUD_REGISTRATION: "closed",
    DISABLE_DELIVERIES: "true",
    CLOUD_BILLING_MODE: "off",
    CLOUD_EMAIL: "false",
    LIVE_PROVIDERS: "",
    CLOUD_PUBLIC_PROVIDERS: "",
    APP_URL: "https://studio.example.org",
    S3_ENDPOINT: "https://storage.example.org",
    S3_FORCE_PATH_STYLE: "true",
    S3_REGION: "auto",
    S3_BUCKET: "sample",
    S3_ACCESS_KEY: key(),
    S3_SECRET_KEY: key(),
    S3_COPY_ON_VERIFY: "true",
    TOKEN_KEYS: "1:" + key(),
  };
const url = (name, password) => "postgres://" + name + ":" + password + "@db:5432/loropost";
const compose = (...args) =>
  execFileSync(
    "docker",
    [
      "compose",
      "--project-name",
      project,
      "--env-file",
      path("test.env"),
      "-f",
      resolve("infra/cloud/compose.yaml"),
      "-f",
      path("test.yaml"),
      ...args,
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 135000,
      env: { ...process.env, LOROPOST_TAG: "local", LOROPOST_PORT: "0", LOROPOST_SECRETS: directory },
    },
  );
let stage = "test configuration";
let started = false;
try {
  save("test.env", "");
  write("migrate.env", {
    DATABASE_URL: url("postgres", admin),
    CLOUD_WEB_DB_PASSWORD: web,
    CLOUD_WORKER_DB_PASSWORD: worker,
  });
  write("web.env", {
    ...common,
    DATABASE_URL: url("loro_web", web),
    PUBLIC_SITE_URL: "https://example.org",
    CLIENT_IP_HEADER: "x-real-ip",
    POLICY_VERSION: "local",
    PRIVACY_URL: "https://example.org/privacy",
    TERMS_URL: "https://example.org/terms",
    DATA_DELETION_URL: "https://example.org/deletion",
  });
  write("worker.env", { ...common, DATABASE_URL: url("loro_worker", worker), WORKER_CONCURRENCY: "1" });
  write("db.env", { POSTGRES_DB: "loropost", POSTGRES_PASSWORD: admin });
  save(
    "test.yaml",
    `services:
  db:
    image: ${db[1]}
    env_file: ${JSON.stringify(path("db.env"))}
    tmpfs:
      - /var/lib/postgresql:rw,size=384m
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres", "-d", "loropost"]
      interval: 1s
      timeout: 5s
      retries: 25
  migrate:
    depends_on:
      db:
        condition: service_healthy
networks:
  default:
    internal: true
`,
  );
  compose("config", "--quiet");
  stage = "private database and restricted runtimes";
  started = true;
  compose("up", "--no-build", "--wait", "--wait-timeout", "90");
  stage = "second migration";
  compose("run", "--rm", "--no-deps", "migrate");
  stage = "role and isolation checks";
  const sql = (statement) =>
    compose(
      "exec",
      "-T",
      "db",
      "psql",
      "-X",
      "-At",
      "-U",
      "postgres",
      "-d",
      "loropost",
      "-c",
      statement,
    ).trim();
  assert.equal(sql("SELECT count(*) FROM cloud_installation"), "1");
  assert.equal(sql("SELECT count(*) FROM installation"), "0");
  assert.equal(
    sql(
      "SELECT count(*) FROM worker_heartbeats WHERE NOT delivery_enabled AND NOT demo_enabled AND last_seen_at>now()-interval '30 seconds'",
    ),
    "1",
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_roles WHERE rolname IN ('loro_web','loro_worker') AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolbypassrls",
    ),
    "2",
  );
  assert.equal(sql("SELECT count(*) FROM users"), "0");
  stage = "closed web and worker checks";
  const check = await compose(
    "exec",
    "-T",
    "web",
    "node",
    "-e",
    `const http=require('node:http');
 const call=(host,path)=>new Promise((resolve,reject)=>http.get({host:'127.0.0.1',port:3410,path,headers:{Host:host}},res=>{let body='';res.on('data',d=>body+=d);res.on('end',()=>resolve([res.statusCode,body]));}).on('error',reject));
 (async()=>{const home=await call('studio.example.org','/'); const service=await call('studio.example.org','/api/session');
 const site=await call('example.org','/es/privacy');const api=await call('example.org','/api/session');
 console.log(JSON.stringify([home[0],home[1].includes('Registration is closed'),service[0],site[0],api[0]]))})();`,
  );
  assert.deepEqual(JSON.parse(check), [200, true, 401, 200, 404]);
  await delay(800);
  const logs = compose("logs", "--no-color", "worker");
  assert(logs.includes("LoroPost worker ready") && !logs.includes("Worker operation failed"));
  console.log(
    "Portable stack passed. Private database, repeat migrations, both restricted roles, no delivery, closed access and distinct public origin.",
  );
} catch {
  console.error("Cloud rehearsal stopped at " + stage + ". No secrets or service logs are printed.");
  process.exitCode = 1;
} finally {
  if (started) {
    try {
      compose("down", "--timeout", "15");
    } catch {
      console.error("Check temporary compose project " + project);
      process.exitCode = 1;
    }
  }
  rmSync(directory, { recursive: true, force: true });
}
