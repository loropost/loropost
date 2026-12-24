import type { NextRequest } from "next/server";
import { z } from "zod";
import { first, transaction } from "@loro/db/index";
import { checkAccounts, ensure, lockGrant, requireScope } from "@loro/core/security";
import { access, failure } from "../../../../server/http";

// Serve only the stored copy of a post cover. The request never selects an upstream address.
export async function GET(request: NextRequest) {
  try {
    const actor = await access(request, "web");
    requireScope(actor, "read");
    const params = request.nextUrl.searchParams;
    const brandId = z.uuid().parse(params.get("brandId"));
    const accountId = z.uuid().parse(params.get("accountId"));
    const remoteId = z.string().min(1).max(200).parse(params.get("remoteId"));
    checkAccounts(actor, [accountId]);
    const image = await transaction(async (db) => {
      await lockGrant(db, actor, brandId);
      const post = await first<{ image: Buffer }>(
        db,
        `SELECT p.thumbnail AS image FROM remote_posts p JOIN social_accounts a ON a.id=p.account_id
        WHERE p.workspace_id=$1 AND p.brand_id=$2 AND p.account_id=$3 AND p.remote_id=$4 AND a.state<>'disconnected'
          AND p.thumbnail IS NOT NULL AND p.thumbnail_at>now()-interval '29 days'`,
        [actor.workspaceId, brandId, accountId, remoteId],
      );
      ensure(post);
      return post.image;
    });
    return new Response(new Uint8Array(image), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, no-store",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return failure(error);
  }
}
