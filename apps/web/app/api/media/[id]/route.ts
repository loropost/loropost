import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { first, transaction } from "@loro/db/index";
import { ensure, requireScope, lockGrant } from "@loro/core/security";
import { readUrl } from "@loro/core/storage";
import { access, failure } from "../../../../server/http";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await access(request, "web");
    requireScope(actor, "read");
    const id = z.uuid().parse((await context.params).id);
    const url = await transaction(async (db) => {
      await lockGrant(db, actor);
      const row = await first(
        db,
        "SELECT object_key,preview_key FROM media_assets WHERE id=$1 AND workspace_id=$2 AND status='ready' AND ($3::uuid IS NULL OR brand_id=$3)",
        [id, actor.workspaceId, actor.brandId],
      );
      ensure(row);
      const key = request.nextUrl.searchParams.has("original") ? row.object_key : row.preview_key;
      ensure(typeof key === "string" && key.length);
      return readUrl(key);
    });
    return NextResponse.redirect(url, {
      status: 307,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return failure(error);
  }
}
