import type { NextRequest } from "next/server";
import { z } from "zod";
import { cloud } from "@loro/core/deployment";
import {
  audit,
  authenticate,
  requireSubscription,
  brandFor,
  ensure,
  limit,
  requireScope,
} from "@loro/core/security";
import { pool } from "@loro/db/index";
import { access, cookieName, failure } from "../../../../server/http";
import { exportBrand, exportWorkspace } from "@loro/core/export";
import { requireOwner } from "@loro/core/cloud/workspaces";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, context: { params: Promise<{ brandId: string }> }) {
  try {
    const site = request.headers.get("sec-fetch-site");
    ensure(!site || site === "same-origin" || site === "none", "invalid_origin", 403);
    const actor = await access(request, "web", "account");
    requireScope(actor, "admin");
    const id = (await context.params).brandId;
    if (id === "workspace") {
      requireOwner(actor);
      ensure(
        request.nextUrl.searchParams.get("workspaceId") === actor.workspaceId,
        "session_changed",
        409,
      );
    }
    const requiresPlan = cloud() && actor.role !== "owner";
    if (requiresPlan) await requireSubscription(pool(), actor.workspaceId);
    const brand = id === "workspace" ? null : await brandFor(pool(), actor, z.uuid().parse(id));
    const action = brand ? "export_brand" : "export_workspace";
    const subject = brand?.id ?? actor.workspaceId;
    await limit("brand-export:" + actor.userId, 6);
    await audit(pool(), actor, action, subject);
    const token = request.cookies.get(cookieName())?.value;
    const check = async () => {
      request.signal.throwIfAborted();
      const session = await authenticate(token, "web");
      requireScope(session, "admin");
      ensure(session.workspaceId === actor.workspaceId, "forbidden", 403);
      if (!brand) requireOwner(session);
      if (requiresPlan) await requireSubscription(pool(), actor.workspaceId);
    };
    const records = brand ? exportBrand(actor, brand, check) : exportWorkspace(actor, check);
    const encoder = new TextEncoder();
    let ended = false;
    const interrupt = async () => {
      if (ended) return;
      ended = true;
      await Promise.all([
        records.return(undefined).catch(() => {}),
        audit(pool(), actor, action, subject, "incomplete").catch(() => {}),
      ]);
    };
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          request.signal.throwIfAborted();
          const { value, done } = await records.next();
          if (ended) return;
          request.signal.throwIfAborted();
          if (done) {
            controller.close();
            ended = true;
          } else controller.enqueue(encoder.encode(value));
        } catch {
          if (ended) return;
          controller.error(new Error("Export interrupted"));
          await interrupt();
        }
      },
      cancel: interrupt,
    });
    return new Response(stream, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="loropost-${subject}.ndjson"`,
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return failure(error);
  }
}
