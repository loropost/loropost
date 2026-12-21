import { cookies, headers } from "next/headers";
import { first, pool } from "@loro/db/index";
import { authenticate } from "@loro/core/security";
import { cookieName } from "../server/http";
import { Studio } from "../ui/studio";
export const dynamic = "force-dynamic";
export default async function Page() {
  const jar = await cookies();
  const locale =
    jar.get("language")?.value ?? (await headers()).get("accept-language")?.split(",")[0] ?? "en";
  const source = process.env.SOURCE_URL || "https://github.com/loropost/loropost";
  const token = jar.get(cookieName())?.value;
  const actor = token ? await authenticate(token, "web").catch(() => undefined) : undefined;
  const setup = !actor && !(await first(pool(), "SELECT 1 FROM installation"));
  return (
    <Studio
      initialLanguage={locale.startsWith("es") ? "es" : "en"}
      email={actor?.email}
      setup={setup}
      source={source.startsWith("https://") ? source : "https://github.com/loropost/loropost"}
    />
  );
}
