import pg from "pg";
import { spawn, execFileSync } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { hashPassword, nonce } from "../../packages/core/security";
import { storage, bucket, getObject, removeObject } from "../../packages/core/storage";
import { type Manifest, decodeFile, encryptStream, finishArchive, openArchive } from "./archive";

type Asset = {
  id: string;
  workspace_id: string;
  object_key: string;
  preview_key: string;
  mime: string;
  sha256: string;
  size_bytes: string;
};
const assets =
  "SELECT id,workspace_id,object_key,preview_key,mime,sha256,size_bytes FROM media_assets WHERE status='ready' ORDER BY id";
export function services() {
  const database = new URL(process.env.DATABASE_URL || "");
  const s3 = new URL(process.env.S3_ENDPOINT || "");
  if (
    database.hostname !== "127.0.0.1" ||
    database.port !== "55438" ||
    database.search ||
    database.username !== "loropost" ||
    !/^\/loropost(_(test|recovery)_[a-f0-9]{16})?$/.test(database.pathname) ||
    s3.origin !== "http://127.0.0.1:18333" ||
    bucket() !== "loropost"
  )
    throw new Error("This recovery tool only operates on the local Compose services.");
  return database;
}
function postgres(command: "pg_dump" | "pg_restore", database: string, args: string[]) {
  const child = spawn(
    "docker",
    ["compose", "exec", "-T", "db", command, "-U", "loropost", "-d", database, ...args],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  // Never echo raw database object names, connection details or SQL into CI logs.
  child.stderr.resume();
  const done = once(child, "close").then(([code]) => {
    if (code !== 0) throw new Error(command + " failed");
  });
  return { child, done };
}
export async function backup(base: string, key: Buffer) {
  const source = services();
  await mkdir(base, { recursive: true, mode: 0o700 });
  const archive = await mkdtemp(join(base, "snapshot-"));
  const client = new pg.Client({ connectionString: source.href });
  await client.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapshot = (await client.query("SELECT pg_export_snapshot() AS id")).rows[0].id;
    const rows = (await client.query<Asset>(assets)).rows;
    const { child, done } = postgres("pg_dump", source.pathname.slice(1), [
      "--format=custom",
      "--no-owner",
      "--no-acl",
      "--snapshot=" + snapshot,
    ]);
    child.stdin.end();
    const [database] = await Promise.all([encryptStream(child.stdout, archive, key), done]);
    await client.query("COMMIT");
    const index: Manifest = {
      format: 1,
      database,
      objects: [],
      assets: rows.length,
      takenAt: new Date().toISOString(),
    };
    for (const row of rows) {
      for (const name of new Set([row.object_key, row.preview_key])) {
        if (!name?.startsWith("verified/" + row.workspace_id + "/" + row.id + "/"))
          throw new Error("Unexpected media location");
        const file = await getObject(name);
        if (!file.Body) throw new Error("Stored object unavailable");
        const entry = await encryptStream(file.Body as Readable, archive, key);
        if (
          name === row.object_key &&
          (entry.sha256 !== row.sha256 || entry.bytes !== Number(row.size_bytes))
        )
          throw new Error("Stored source failed integrity check");
        index.objects.push({ key: name, entry });
      }
    }
    await finishArchive(archive, index, key);
    return { archive, assets: index.assets, objects: index.objects.length };
  } finally {
    await client.end();
  }
}

async function sanitize(db: pg.Client) {
  // External alerts go first, so the changes below cannot notify anyone from a copy.
  await db.query(`BEGIN;
 DO $$ BEGIN
   IF to_regclass('recurrences') IS NOT NULL THEN
     DELETE FROM webhooks;
     UPDATE recurrences SET state='paused',next_at=NULL,last_error='restored' WHERE state='active';
     -- The next check only records what a feed contains, because the copy may miss published entries.
     UPDATE rss_feeds SET state='paused',lease_until=NULL,last_error='restored',checked_at=NULL,etag=NULL,modified=NULL;
     UPDATE posts SET queue_slot=NULL WHERE queue_slot IS NOT NULL;
   END IF;
 END $$;
 UPDATE workspaces SET paused=true;
 UPDATE users SET password_hash='disabled.';
 UPDATE access_grants SET revoked_at=now(),fingerprint='revoked-'||gen_random_uuid()::text;
 UPDATE approvals SET invalidated_at=now() WHERE invalidated_at IS NULL;
 DELETE FROM request_keys;
 DELETE FROM media_staging;
 DELETE FROM auth_flows;
 DO $$ BEGIN
   IF to_regclass('mcp_refresh_tokens') IS NOT NULL THEN DELETE FROM mcp_refresh_tokens; END IF;
 END $$;
 DELETE FROM authenticators;
 DELETE FROM pending_revocations;
 DELETE FROM rate_limits;
 DELETE FROM worker_heartbeats;
 DELETE FROM webhook_events;
 UPDATE post_targets SET state=CASE WHEN state IN('sending','processing') THEN 'uncertain' WHEN state='queued' THEN 'cancelled' ELSE state END,
 error_code=CASE WHEN state IN('queued','sending','processing') THEN 'restored' ELSE error_code END,
 checkpoint=NULL,run_at=NULL,lease_id=NULL,lease_until=NULL,native_at=NULL;
 UPDATE posts SET status='cancelled' WHERE status='scheduled' AND NOT EXISTS(SELECT 1 FROM post_targets t WHERE t.post_id=posts.id AND t.revision=posts.revision AND t.state NOT IN ('cancelled','draft'));
 DO $purge$
 BEGIN
   IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='post_targets' AND column_name='remote_erased_at') THEN
     UPDATE post_targets t SET remote_url=NULL,remote_id=NULL,remote_checked_at=NULL,remote_erased_at=CASE WHEN t.state='published' THEN now() END
       FROM brands b WHERE b.id=t.brand_id AND NOT b.simulated;
     UPDATE social_accounts SET sync_lease_id=NULL,sync_lease_until=NULL,profile_checked_at=NULL,next_sync_at=coalesce(next_sync_at,now());
   ELSE
     UPDATE post_targets t SET remote_url=NULL,remote_id=CASE WHEN t.state='published' THEN 'removed-'||t.id::text END
       FROM brands b WHERE b.id=t.brand_id AND NOT b.simulated;
   END IF;
 END $purge$;
 DELETE FROM metric_samples WHERE source!='demo';
 DO $$ BEGIN
   IF to_regclass('remote_posts') IS NOT NULL THEN
     DELETE FROM remote_posts p USING brands b WHERE b.id=p.brand_id AND NOT b.simulated;
     UPDATE social_accounts a SET posts_from=NULL,posts_checked_at=NULL FROM brands b WHERE b.id=a.brand_id AND NOT b.simulated;
   END IF;
 END $$;
 UPDATE social_accounts a SET state='disconnected',remote_id='removed-'||a.id::text,name='Disconnected',grant_id=NULL,sync_error=NULL,next_sync_at=NULL,last_synced_at=NULL FROM brands b WHERE b.id=a.brand_id AND NOT b.simulated;
 DELETE FROM oauth_grants;
 DO $$ BEGIN
   IF to_regclass('alerts') IS NOT NULL THEN DELETE FROM alerts; END IF;
 END $$;
 UPDATE media_assets SET lease_id=NULL,lease_until=NULL,purge_incoming_at=NULL;
 UPDATE media_assets SET status='deleted',name='deleted',object_key='discarded/'||id::text,preview_key=NULL,sha256=NULL WHERE status!='ready';
 COMMIT;`);
}

export async function restore(
  archive: string,
  key: Buffer,
  options: { verifyOnly: boolean; excludedIds?: string[]; workingDirectory: string },
) {
  const source = services();
  const index = await openArchive(archive, key);
  const name = "loropost_recovery_" + randomBytes(8).toString("hex");
  const admin = new pg.Client({ connectionString: source.href });
  const target = new URL(source);
  target.pathname = "/" + name;
  const db = new pg.Client({ connectionString: target.href });
  await mkdir(options.workingDirectory, { recursive: true, mode: 0o700 });
  const temp = await mkdtemp(join(options.workingDirectory, "restore-"));
  const uploaded: string[] = [];
  let created = false,
    connected = false,
    complete = false;
  try {
    await admin.connect();
    const excluded = new Set(options.excludedIds);
    const original = await admin.query("SELECT to_regclass('public.media_assets') AS table_name");
    if (original.rows[0].table_name) {
      const removed = await admin.query(
        "SELECT id FROM media_assets WHERE status IN ('deleted','deleting')",
      );
      for (const row of removed.rows) excluded.add(row.id);
    }
    const ledger = await admin.query("SELECT to_regclass('public.erased_posts') AS table_name");
    if (ledger.rows[0].table_name) {
      const removed = await admin.query("SELECT id FROM erased_posts");
      for (const row of removed.rows) excluded.add(row.id);
    }
    const databaseFile = join(temp, "database");
    // Authenticate the entire archive member before allowing pg_restore to read any of it.
    await decodeFile(archive, index.database, key, databaseFile);
    await admin.query("CREATE DATABASE " + name + " TEMPLATE template0");
    created = true;
    const { child, done } = postgres("pg_restore", name, [
      "--no-owner",
      "--no-acl",
      "--single-transaction",
      "--exit-on-error",
    ]);
    child.stdout.resume();
    await Promise.all([pipeline(createReadStream(databaseFile), child.stdin), done]);
    await unlink(databaseFile);
    execFileSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
      env: { ...process.env, DATABASE_URL: target.href },
      stdio: "ignore",
    });
    await db.connect();
    connected = true;
    await sanitize(db);
    if (excluded.size)
      await db.query(
        `WITH erased AS (
      DELETE FROM posts WHERE id=ANY($1::uuid[]) RETURNING id,workspace_id
    ) INSERT INTO erased_posts(id,workspace_id) SELECT id,workspace_id FROM erased ON CONFLICT DO NOTHING`,
        [[...excluded]],
      );
    const rows = (await db.query<Asset>(assets)).rows;
    if (rows.length !== index.assets) throw new Error("Asset manifest mismatch");
    const entries = new Map(index.objects.map((item) => [item.key, item.entry]));
    let restored = 0;
    for (const row of rows) {
      if (excluded.has(row.id)) {
        await db.query(
          "UPDATE media_assets SET status='deleted',name='deleted',object_key='discarded/'||id::text,preview_key=NULL,sha256=NULL WHERE id=$1",
          [row.id],
        );
        continue;
      }
      const names = new Map<string, string>();
      for (const original of new Set([row.object_key, row.preview_key])) {
        const entry = entries.get(original);
        if (!entry) throw new Error("Missing file in archive");
        const primary = original === row.object_key;
        if (primary && (entry.sha256 !== row.sha256 || entry.bytes !== Number(row.size_bytes)))
          throw new Error("Backup media mismatch");
        const path = join(temp, "asset");
        await decodeFile(archive, entry, key, path);
        const destination = `verified/${row.workspace_id}/${row.id}/${randomUUID()}${primary ? "" : ".jpg"}`;
        uploaded.push(destination);
        await storage().send(
          new PutObjectCommand({
            Bucket: bucket(),
            Key: destination,
            Body: createReadStream(path),
            ContentLength: entry.bytes,
            ContentType: primary ? row.mime : "image/jpeg",
          }),
          { abortSignal: AbortSignal.timeout(120000) },
        );
        await unlink(path);
        const stored = await getObject(destination);
        if (!stored.Body || stored.ContentLength !== entry.bytes)
          throw new Error("Storage verification failed");
        const check = createHash("sha256");
        for await (const chunk of stored.Body as Readable) check.update(chunk);
        if (check.digest("hex") !== entry.sha256) throw new Error("Media verification failed");
        names.set(original, destination);
      }
      await db.query("UPDATE media_assets SET object_key=$2,preview_key=$3 WHERE id=$1", [
        row.id,
        names.get(row.object_key),
        names.get(row.preview_key),
      ]);
      restored++;
    }
    const health = (
      await db.query(`SELECT
      (SELECT count(*)::int FROM posts) AS posts,
      (SELECT count(*)::int FROM workspaces WHERE NOT paused) AS active,
      (SELECT count(*)::int FROM post_targets WHERE state IN ('sending','queued','processing')) AS pending,
      (SELECT count(*)::int FROM access_grants WHERE revoked_at IS NULL) AS access,
      (SELECT count(*)::int FROM oauth_grants) AS credentials,
      (SELECT count(*)::int FROM approvals WHERE invalidated_at IS NULL) AS approvals`)
    ).rows[0];
    if (health.active + health.pending + health.access + health.credentials + health.approvals !== 0)
      throw new Error("Recovery did not start in quarantine");
    let passwordFile: string | undefined;
    if (!options.verifyOnly) {
      const password = nonce();
      const changed = await db.query(
        "UPDATE users SET password_hash=$1 WHERE id=(SELECT owner_id FROM installation)",
        [await hashPassword(password)],
      );
      if (changed.rowCount) {
        passwordFile = join(options.workingDirectory, name + ".key");
        await writeFile(passwordFile, password + "\n", { flag: "wx", mode: 0o600 });
      }
    }
    complete = true;
    return {
      passwordFile,
      database: options.verifyOnly ? undefined : name,
      restored,
      excluded: rows.length - restored,
      verifiedObjects: uploaded.length,
      ...health,
    };
  } finally {
    try {
      if (connected) await db.end();
      if (created && (!complete || options.verifyOnly)) {
        await admin.query("DROP DATABASE " + name + " WITH (FORCE)");
        for (const object of uploaded) await removeObject(object);
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
      await admin.end();
    }
  }
}
