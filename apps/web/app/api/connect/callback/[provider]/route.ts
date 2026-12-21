import { type NextRequest, NextResponse } from "next/server";
import { callback } from "@loro/providers/accounts";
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
  } catch {
    url.searchParams.set("connectionError", "1");
  }
  return NextResponse.redirect(url);
}
