import { NextResponse, type NextRequest } from "next/server";
import { authorization, approve } from "../../../server/oauth";
import { access, reply, failure, json } from "../../../server/http";
import { origin } from "@loro/core/security";
export function GET(request: NextRequest) {
  try {
    authorization(request.nextUrl.searchParams);
    const url = new URL("/", origin());
    url.searchParams.set("authorize", request.nextUrl.searchParams.toString());
    url.hash = "access";
    const response = NextResponse.redirect(url);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: NextRequest) {
  try {
    return reply(await approve(await access(request, "web"), await json(request, 8192)));
  } catch (error) {
    return failure(error);
  }
}
