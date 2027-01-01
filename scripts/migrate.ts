import { provisionRuntimeRoles } from "../packages/db/runtime-roles";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { closeDb, transaction } from "../packages/db/index";
const folder = new URL("../packages/db/migrations/", import.meta.url);
try {
  const mode = process.env.DEPLOYMENT_MODE ?? "self-hosted";
  if (!["cloud", "self-hosted"].includes(mode)) throw new Error("Invalid DEPLOYMENT_MODE");
  await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(534820041)");
    await db.query(
      "CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const applied = new Map(
      (await db.query<{ name: string; digest: string }>("SELECT name,digest FROM migrations")).rows.map(
        ({ name, digest }) => [name, digest],
      ),
    );
    for (const name of (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort()) {
      const sql = await readFile(new URL(name, folder), "utf8"),
        digest = createHash("sha256").update(sql).digest("hex");
      const prior = applied.get(name);
      if (prior !== undefined && prior !== digest) throw new Error("Migration changed: " + name);
      if (prior !== undefined) continue;
      await db.query(sql);
      await db.query("INSERT INTO migrations(name,digest) VALUES ($1,$2)", [name, digest]);
      console.info("Applied", name);
    }
    if (mode === "cloud") {
      await db.query("INSERT INTO cloud_installation(singleton) VALUES(true) ON CONFLICT DO NOTHING");
    } else if ((await db.query("SELECT 1 FROM cloud_installation LIMIT 1")).rowCount) {
      throw new Error("Set DEPLOYMENT_MODE=cloud to migrate a Cloud installation");
    }
    await provisionRuntimeRoles(db);
  });
} finally {
  await closeDb();
}
