import { execFileSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { strict as assert } from "node:assert";
import { setTimeout as delay } from "node:timers/promises";

// Rehearse the portable stack on an isolated Docker network. No production
// .env, provider keys, ports, database volumes or cloud APIs are used.
const key = () => randomBytes(32).toString("base64url");
const tag = process.env.LOROPOST_TEST_TAG || "local";
assert(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$/.test(tag));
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
      env: { ...process.env, LOROPOST_TAG: tag, LOROPOST_PORT: "0", LOROPOST_SECRETS: directory },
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
  write("destination.env", {
    DATABASE_URL: url("postgres", admin).replace("@db:", "@destination:"),
    CLOUD_WEB_DB_PASSWORD: key(),
    CLOUD_WORKER_DB_PASSWORD: key(),
  });
  save(
    "test.yaml",
    `services:
  db: &temporary-db
    image: ${db[1]}
    env_file: ${JSON.stringify(path("db.env"))}
    tmpfs:
      - /var/lib/postgresql:rw,size=384m
    healthcheck:
      test: ["CMD", "pg_isready", "-U", "postgres", "-d", "loropost"]
      interval: 1s
      timeout: 5s
      retries: 25
  destination:
    <<: *temporary-db
  reprovision:
    image: loropost-worker:${tag}
    pull_policy: never
    profiles: [restore]
    env_file: ${JSON.stringify(path("destination.env"))}
    environment:
      DEPLOYMENT_MODE: cloud
    command: ["node", "--import", "tsx", "scripts/migrate.ts"]
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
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
  const sql = (statement, service = "db") =>
    compose(
      "exec",
      "-T",
      service,
      "psql",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
      "-U",
      "postgres",
      "-d",
      "loropost",
      "-c",
      statement,
    ).trim();
  // Two matching clusters are insufficient if both used stale images.
  const migrations = "packages/db/migrations";
  const expected = readdirSync(migrations)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map(
      (name) =>
        name +
        ":" +
        createHash("sha256")
          .update(readFileSync(join(migrations, name)))
          .digest("hex"),
    )
    .join("\n");
  assert.equal(sql("SELECT name||':'||digest FROM migrations ORDER BY name"), expected);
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
  stage = "least-privilege cleanup and closure";
  compose("stop", "web", "worker");
  sql(`SET LOCAL ROLE loro_web;
    INSERT INTO workspaces(name,paused) VALUES('Closing sample',true);
    INSERT INTO users(email,password_hash) VALUES('fixture@example.invalid','passwordless');
    INSERT INTO memberships(workspace_id,user_id,role) SELECT w.id,u.id,'owner' FROM workspaces w CROSS JOIN users u;
    INSERT INTO cloud_identities(user_id,provider,subject) SELECT id,'email','fixture' FROM users;
    INSERT INTO cloud_workspaces(workspace_id,status,closing_at) SELECT id,'ended',now() FROM workspaces;
    INSERT INTO audit_events(workspace_id,action,outcome) SELECT id,'close_workspace','success' FROM workspaces;`);
  compose(
    "run",
    "--rm",
    "--no-deps",
    "worker",
    "node",
    "--import",
    "tsx",
    "--input-type=module",
    "-e",
    `import {closeWorkspace} from "./apps/worker/closure.ts";
     import {cleanup,prune} from "./apps/worker/retention.ts";
     import {housekeepCloud} from "./packages/core/cloud/mail.ts";
     import {expireProviderData} from "./packages/providers/tokens.ts";
     import {closeDb} from "./packages/db/index.ts";
     try {
       await cleanup(); await prune(); await housekeepCloud(); await expireProviderData();
       if(!await closeWorkspace()) throw new Error("Missing closure");
     } finally {await closeDb();}`,
  );
  assert.equal(sql("SELECT count(*) FROM users"), "0");
  assert.equal(sql("SELECT count(*) FROM cloud_identities"), "0");
  assert.equal(sql("SELECT count(*) FROM cloud_erased"), "1");
  stage = "freeze and synthetic recovery inventory";
  sql(`WITH staging AS (INSERT INTO workspaces(name,paused) VALUES('Recovery sample',true) RETURNING id)
    INSERT INTO cloud_workspaces(workspace_id,status,suspended_at) SELECT id,'internal',now() FROM staging;
    INSERT INTO cloud_events(id) VALUES('sample_received');
    INSERT INTO cloud_usage(workspace_id,item_id,month,kind,bytes)
      SELECT workspace_id,gen_random_uuid(),current_date,'delivery',128 FROM cloud_workspaces;
    INSERT INTO cloud_provider_slots(network,subject,slot_at,spent,confirmed)
      VALUES('youtube','synthetic',now(),true,true);`);
  const inventory = `SELECT
    (SELECT string_agg(name||digest,',' ORDER BY name) FROM migrations),
    (SELECT registered_at FROM cloud_installation),
    (SELECT workspace_id FROM cloud_erased),
    (SELECT id FROM cloud_events),
    (SELECT item_id||'/'||bytes FROM cloud_usage),
    (SELECT id FROM cloud_provider_slots WHERE spent AND confirmed),
    (SELECT workspace_id FROM cloud_workspaces WHERE suspended_at IS NOT NULL AND NOT workspace_available(workspace_id,true))`;
  const source = sql(inventory);
  assert(source.split("|").length === 7 && source.split("|").every(Boolean));
  stage = "custom PostgreSQL archive to a separate empty cluster";
  assert.equal(sql("SELECT to_regclass('public.migrations') IS NULL", "destination"), "t");
  compose(
    "exec",
    "-T",
    "db",
    "sh",
    "-ceu",
    `
    umask 077
    archive=/var/lib/postgresql/fixture.dump
    pg_dump --username=postgres --format=custom --no-owner --no-acl --file="$archive" loropost
    PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --host=destination --username=postgres --exit-on-error --single-transaction --no-owner --no-acl --dbname=loropost "$archive"
  `,
  );
  assert.equal(sql(inventory, "destination"), source);
  stage = "destination credentials and least privilege";
  assert.equal(
    sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('loro_web','loro_worker')", "destination"),
    "0",
  );
  compose("run", "--rm", "--no-deps", "reprovision");
  assert.equal(sql(inventory, "destination"), source);
  const permissions = `SELECT
    has_table_privilege('loro_web','cloud_provider_slots','INSERT')
    AND has_table_privilege('loro_worker','cloud_provider_slots','DELETE')
    AND NOT has_table_privilege('loro_worker','cloud_identities','SELECT')
    AND NOT has_column_privilege('loro_worker','cloud_workspaces','status','UPDATE')
    AND NOT has_column_privilege('loro_worker','memberships','role','UPDATE')
    AND NOT has_table_privilege('loro_worker','access_grants','INSERT')
    AND NOT has_column_privilege('loro_worker','users','email','UPDATE')
    AND NOT has_column_privilege('loro_worker','auth_flows','data','SELECT')
    AND NOT has_table_privilege('loro_worker','creator_reviews','INSERT')
    AND NOT has_table_privilege('loro_web','worker_heartbeats','INSERT')
    AND NOT has_table_privilege('loro_web','cloud_erased','DELETE')
    AND NOT has_table_privilege('loro_web','migrations','UPDATE')
    AND NOT has_schema_privilege('loro_worker','public','CREATE')
    AND NOT has_schema_privilege('loro_web','public','CREATE')`;
  for (const service of ["db", "destination"]) assert.equal(sql(permissions, service), "t");
  assert.equal(sql("SELECT count(*) FROM installation", "destination"), "0");
  console.log(
    "Portable stack passed. Closed access, no delivery, separate origins, database restored to a fresh cluster, matching inventories and restricted roles on both clusters.",
  );
} catch {
  console.error("Cloud rehearsal stopped at " + stage + ". No secrets or service logs are printed.");
  process.exitCode = 1;
} finally {
  if (started) {
    try {
      compose("--profile", "restore", "down", "--timeout", "15");
    } catch {
      console.error("Check temporary compose project " + project);
      process.exitCode = 1;
    }
  }
  rmSync(directory, { recursive: true, force: true });
}
