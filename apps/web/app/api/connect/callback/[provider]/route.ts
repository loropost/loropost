import { type NextRequest, NextResponse } from "next/server";
import { callback, FacebookLoginError } from "@loro/providers/accounts";
import { connectionIssue } from "@loro/providers/tiktok-login";
import { InstagramLoginError } from "@loro/providers/instagram-login";
import { origin } from "@loro/core/security";
import { network } from "@loro/contracts/index";
import { access } from "../../../../../server/http";
export async function GET(request: NextRequest, context: { params: Promise<{ provider: string }> }) {
  const url = new URL("/#connections", origin());
  try {
    const actor = await access(request, "web");
    const pending = await callback(
      actor,
      network.parse((await context.params).provider),
      request.nextUrl.searchParams,
    );
    url.searchParams.set("pending", pending);
  } catch (error) {
    url.searchParams.set(
      "connectionError",
      error instanceof FacebookLoginError
        ? "facebook_" + error.problem
        : error instanceof InstagramLoginError
          ? "instagram_" + error.problem
          : connectionIssue(error),
    );
  }
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
