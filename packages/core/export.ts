import type { Brand } from "../contracts/index";
import { pool } from "../db/index";
import { brandFor, requireScope, ensure, type Actor } from "./security";

const sections = {
  account: `SELECT a.id,a.network,a.state FROM social_accounts a`,
  media: `SELECT a.id,a.name,a.mime,a.size_bytes::float8 AS "sizeBytes",a.sha256,a.width,a.height,a.duration_ms AS "durationMs",a.created_at AS "createdAt" FROM media_assets a`,
  post: `SELECT a.id,a.status,a.revision,a.timezone,a.scheduled_at AS "scheduledAt",a.created_at AS "createdAt",
    a.updated_at AS "updatedAt",r.content,
    coalesce((SELECT jsonb_agg(jsonb_build_object('accountId',t.account_id,'state',t.state,'publishedAt',t.published_at,'attempts',t.attempt) ORDER BY t.account_id)
      FROM post_targets t WHERE t.post_id=a.id AND t.revision=a.revision),'[]') AS targets
    FROM posts a JOIN post_revisions r ON r.post_id=a.id AND r.revision=a.revision`,
} as const;

// Backpressure keeps memory bounded. Never hold a PostgreSQL connection while the client is idle.
// Include only local authored content and identifiers. Network profiles, observations, provider IDs,
// transport checkpoints and signed URLs are deliberately absent.
export async function* exportBrand(actor: Actor, brand: Brand, check: () => Promise<void>) {
  requireScope(actor, "admin");
  ensure(!actor.brandId || actor.brandId === brand.id, "forbidden", 403);
  const started = new Date().toISOString();
  const write = (value: unknown) => JSON.stringify(value) + "\n";
  yield write({ type: "brand", version: 1, started, brand });
  const totals = { account: 0, media: 0, post: 0 };
  for (const name of Object.keys(sections) as (keyof typeof sections)[]) {
    let cursor: string | undefined;
    const filter = name === "media" ? "AND a.status='ready'" : "";
    do {
      await check();
      const { rows } = await pool().query(
        `${sections[name]} WHERE a.workspace_id=$1 AND a.brand_id=$2 AND a.created_at<=$3 AND ($4::uuid IS NULL OR a.id>$4)
     ${filter} ORDER BY a.id LIMIT 25`,
        [actor.workspaceId, brand.id, started, cursor],
      );
      for (const record of rows) {
        yield write({ type: name, record });
        totals[name]++;
      }
      cursor = rows.length === 25 ? rows[rows.length - 1].id : undefined;
    } while (cursor);
  }
  yield write({ type: "end", totals });
}
export async function* exportWorkspace(actor: Actor, check: () => Promise<void>) {
  requireScope(actor, "admin");
  ensure(
    actor.kind === "session" && actor.role === "owner" && !actor.brandId && !actor.accountIds,
    "forbidden",
    403,
  );
  await check();
  const id = actor.workspaceId;
  const workspace = await pool().query(
    `SELECT w.id,w.name,w.created_at AS "createdAt",c.plan,c.cadence,c.status
    FROM workspaces w JOIN cloud_workspaces c ON w.id=c.workspace_id WHERE w.id=$1 AND c.closing_at IS NULL`,
    [id],
  );
  ensure(workspace.rowCount, "workspace_unavailable", 403);
  const brands = await pool().query("SELECT id FROM brands WHERE workspace_id=$1 ORDER BY id", [id]);
  yield JSON.stringify({ type: "workspace", version: 1, record: workspace.rows[0] }) + "\n";
  for (const item of brands.rows) {
    await check();
    const brand = await brandFor(pool(), actor, item.id);
    yield* exportBrand(actor, brand, check);
  }
  yield JSON.stringify({ type: "workspace_end", brands: brands.rowCount }) + "\n";
}
