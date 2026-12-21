import type { NextRequest } from "next/server";
import { z } from "zod";
import { audit, authenticate, brandFor, ensure, limit, requireScope } from "@loro/core/security";
import { pool } from "@loro/db/index";
import { access, cookieName, failure } from "../../../../server/http";
import { exportBrand } from "@loro/core/export";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, context: { params: Promise<{ brandId: string }> }) {
  try {
    const site = request.headers.get("sec-fetch-site");
    ensure(!site || site === "same-origin" || site === "none", "invalid_origin", 403);
    const actor = await access(request, "web");
    requireScope(actor, "admin");
    const brand = await brandFor(pool(), actor, z.uuid().parse((await context.params).brandId));
    await limit("brand-export:" + actor.userId, 6);
    await audit(pool(), actor, "export_brand", brand.id);
    const token = request.cookies.get(cookieName())?.value;
    const records = exportBrand(actor, brand, async () => {
      request.signal.throwIfAborted();
      const session = await authenticate(token, "web");
      requireScope(session, "admin");
      ensure(session.workspaceId === actor.workspaceId, "forbidden", 403);
    });
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await records.next();
          if (done) controller.close();
          else controller.enqueue(encoder.encode(value));
        } catch {
          await audit(pool(), actor, "export_brand", brand.id, "incomplete").catch(() => {});
          controller.error(new Error("Export interrupted"));
        }
      },
      async cancel() {
        await records.return(undefined);
      },
    });
    return new Response(stream, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="loropost-${brand.id}.ndjson"`,
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return failure(error);
  }
}
