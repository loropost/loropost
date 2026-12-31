import type { NextRequest } from "next/server";
import { beginLogin } from "@loro/core/cloud/identity";
import { origin, clientAddress } from "@loro/core/security";
import { checkOrigin, cookieName, failure, json, reply, setSession } from "../../../../server/http";

export async function POST(request: NextRequest) {
  try {
    checkOrigin(request, true);
    const name = cookieName() + "-login";
    const result = await beginLogin(
      await json(request, 4096),
      request.cookies.get(name)?.value,
      clientAddress(request.headers),
    );
    const response = reply({ ok: true, url: result.session?.url ?? result.url });
    const secure = origin().startsWith("https://");
    response.cookies.set(name, result.browser ?? "", {
      httpOnly: true,
      secure,
      sameSite: secure && result.method === "apple" ? "none" : "lax",
      path: "/",
      maxAge: result.browser ? 600 : 0,
    });
    return result.session ? setSession(response, result.session.token) : response;
  } catch (error) {
    return failure(error);
  }
}
