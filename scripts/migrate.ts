import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { closeDb, transaction } from "../packages/db/index";
const folder = new URL("../packages/db/migrations/", import.meta.url);
try {
  await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(534820041)");
    await db.query(
      "CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY,digest text NOT NULL,applied_at timestamptz NOT NULL DEFAULT now())",
    );
    for (const name of (await readdir(folder)).filter((name) => name.endsWith(".sql")).sort()) {
      const sql = await readFile(new URL(name, folder), "utf8"),
        digest = createHash("sha256").update(sql).digest("hex");
      const row = (await db.query("SELECT digest FROM migrations WHERE name=$1", [name])).rows[0];
      if (row && row.digest !== digest) throw new Error("Migration changed: " + name);
      if (row) continue;
      await db.query(sql);
      await db.query("INSERT INTO migrations(name,digest) VALUES ($1,$2)", [name, digest]);
      console.info("Applied", name);
    }
  });
} finally {
  await closeDb();
}
