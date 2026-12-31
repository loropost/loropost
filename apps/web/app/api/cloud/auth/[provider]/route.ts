import { NextResponse, type NextRequest } from "next/server";
import { finishOidc } from "@loro/core/cloud/identity";
import { AppError, clientAddress, ensure, origin, limitVisitor } from "@loro/core/security";
import { cookieName, readBody, setSession } from "../../../../../server/http";
type Context = { params: Promise<{ provider: string }> };
async function callback(request: NextRequest, context: Context) {
  const name = cookieName() + "-login";
  try {
    await limitVisitor("cloud-oidc", clientAddress(request.headers), 30);
    const { provider } = await context.params;
    ensure(
      (provider === "google" && request.method === "GET") ||
        (provider === "apple" &&
          request.method === "POST" &&
          request.headers.get("content-type")?.split(";")[0] === "application/x-www-form-urlencoded"),
    );
    const params =
      provider === "google"
        ? request.nextUrl.searchParams
        : new URLSearchParams(await readBody(request, 16384));
    const result = await finishOidc(provider, params, request.cookies.get(name)?.value);
    const response = NextResponse.redirect(result.url ?? origin() + "/", 303);
    response.cookies.set(name, "", {
      path: "/",
      httpOnly: true,
      secure: origin().startsWith("https://"),
      maxAge: 0,
    });
    return setSession(response, result.token);
  } catch (error) {
    const code =
      error instanceof AppError && ["use_magic_link", "registration_closed"].includes(error.code)
        ? error.code
        : "login_failed";
    return NextResponse.redirect(origin() + "/?login=" + code, 303);
  }
}
export const GET = callback;
export const POST = callback;
