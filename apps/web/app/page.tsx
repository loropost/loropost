import { cookies, headers } from "next/headers";
import { first, pool } from "@loro/db/index";
import { canConfigureProviders } from "@loro/core/deployment";
import { chatgptPluginId } from "@loro/core/runtime";
import { authenticate } from "@loro/core/security";
import { cookieName } from "../server/http";
import { Studio } from "../ui/studio";
import { PolicyProvider } from "../ui/policy";
import { operatorPolicy, publicLink } from "@loro/core/policies";
export const dynamic = "force-dynamic";
export default async function Page() {
  const jar = await cookies();
  const locale =
    jar.get("language")?.value ?? (await headers()).get("accept-language")?.split(",")[0] ?? "en";
  const revision = process.env.SOURCE_REVISION || process.env.RAILWAY_GIT_COMMIT_SHA || "";
  const source =
    process.env.SOURCE_URL ||
    "https://github.com/loropost/loropost" +
      (/^[a-f0-9]{40}$/.test(revision) ? "/tree/" + revision : "");
  const token = jar.get(cookieName())?.value;
  const actor = token ? await authenticate(token, "web").catch(() => undefined) : undefined;
  const setup = !actor && !(await first(pool(), "SELECT 1 FROM installation"));
  return (
    <PolicyProvider policy={operatorPolicy()}>
      <Studio
        initialLanguage={locale.startsWith("es") ? "es" : "en"}
        email={actor?.email}
        chatgptPluginId={actor ? chatgptPluginId() : undefined}
        providerGuides={!!actor && (await canConfigureProviders(pool(), actor))}
        setup={setup}
        source={publicLink(source) || "https://github.com/loropost/loropost"}
      />
    </PolicyProvider>
  );
}
