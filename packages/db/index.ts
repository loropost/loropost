import pg, { type PoolClient, type QueryResultRow } from "pg";
export type Db = Pick<PoolClient, "query">;
const globals = globalThis as typeof globalThis & { loroPool?: pg.Pool };
export function pool() {
  if (!process.env.DATABASE_URL) throw new Error("Missing DATABASE_URL");
  if (!globals.loroPool) {
    const size = Number(process.env.DB_POOL_SIZE || 8);
    if (!Number.isInteger(size) || size < 1 || size > 64) throw new Error("Invalid pool size");
    globals.loroPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: size,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      statement_timeout: 15000,
      idle_in_transaction_session_timeout: 30000,
      application_name: "loropost",
      options: "-c timezone=UTC",
    });
    globals.loroPool.on("error", () => console.error("Database connection closed"));
  }
  return globals.loroPool;
}
export async function transaction<T>(work: (db: PoolClient) => Promise<T>) {
  const db = await pool().connect();
  // The pool only listens to idle connections. Without this, a connection that the server closes
  // between two queries stops the whole process. The next query reports the failure.
  let closed = false,
    open = false;
  const lost = () => void (closed = true);
  db.on("error", lost);
  try {
    await db.query("BEGIN");
    open = true;
    const result = await work(db);
    // PostgreSQL answers COMMIT with a ROLLBACK tag when a caught statement
    // error left the transaction aborted. Never run a deferred action on it.
    const committed = await db.query("COMMIT");
    open = false;
    if (committed.command !== "COMMIT") throw new Error("Transaction did not commit");
    return result;
  } catch (error) {
    if (open && !closed) await db.query("ROLLBACK").catch(lost);
    throw error;
  } finally {
    db.off("error", lost);
    db.release(closed);
  }
}
export async function first<T extends QueryResultRow = pg.QueryResultRow>(
  db: Db,
  sql: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  return (await db.query<T>(sql, params)).rows[0];
}
export async function closeDb() {
  const existing = globals.loroPool;
  delete globals.loroPool;
  await existing?.end();
}
