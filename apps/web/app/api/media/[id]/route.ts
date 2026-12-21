import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { first, pool } from "@loro/db/index";
import { ensure, requireScope } from "@loro/core/security";
import { readUrl } from "@loro/core/storage";
import { access, failure } from "../../../../server/http";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const actor = await access(request, "web");
    requireScope(actor, "read");
    const id = z.uuid().parse((await context.params).id);
    const row = await first(
      pool(),
      "SELECT object_key,preview_key FROM media_assets WHERE id=$1 AND workspace_id=$2 AND status='ready'",
      [id, actor.workspaceId],
    );
    ensure(row);
    return NextResponse.redirect(
      await readUrl(request.nextUrl.searchParams.has("original") ? row.object_key : row.preview_key),
      { status: 307, headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return failure(error);
  }
}
