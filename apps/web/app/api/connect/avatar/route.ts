import type { NextRequest } from "next/server";
import { z } from "zod";
import { first, transaction } from "@loro/db/index";
import { checkAccounts, ensure, lockGrant, requireScope } from "@loro/core/security";
import { access, failure } from "../../../../server/http";

// Serve only a stored thumbnail. Neither the URL nor the request can select an upstream host.
export async function GET(request: NextRequest) {
  try {
    const actor = await access(request, "web");
    requireScope(actor, "read");
    const params = request.nextUrl.searchParams;
    const brandId = z.uuid().parse(params.get("brandId"));
    const accountId = z.uuid().parse(params.get("accountId"));
    checkAccounts(actor, [accountId]);
    const image = await transaction(async (db) => {
      await lockGrant(db, actor, brandId);
      const account = await first<{ image: Buffer }>(
        db,
        `SELECT a.profile_image AS image
        FROM social_accounts a JOIN oauth_grants g ON g.id=a.grant_id AND g.workspace_id=a.workspace_id AND g.brand_id=a.brand_id
        WHERE a.workspace_id=$1 AND a.brand_id=$2 AND a.id=$3 AND a.state<>'disconnected' AND g.revoked_at IS NULL
          AND a.profile_image_at>now()-interval '29 days' AND a.profile_image IS NOT NULL`,
        [actor.workspaceId, brandId, accountId],
      );
      ensure(account);
      return account.image;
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
