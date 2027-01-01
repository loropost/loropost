import { cookies, headers } from "next/headers";
import { pool } from "@loro/db/index";
import { accountOverview } from "@loro/core/cloud/workspaces";
import { billingReady, liveBilling, offers } from "@loro/core/cloud/billing";
import { signInOptions } from "@loro/core/cloud/identity";
import { z } from "zod";
import { canConfigureProviders, selfHosted, setupAvailable } from "@loro/core/deployment";
import { chatgptPluginId } from "@loro/core/runtime";
import { authenticate } from "@loro/core/security";
import { cookieName } from "../server/http";
import { Studio } from "../ui/studio";
import { PolicyProvider } from "../ui/policy";
import { operatorPolicy, publicLink } from "@loro/core/policies";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ cloud?: string | string[] }>;
}) {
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
  const setup = !actor && (await setupAvailable(pool()));
  const view = (await searchParams).cloud;
  const account = !selfHosted() && actor ? await accountOverview(actor) : undefined;
  const login = selfHosted() ? undefined : signInOptions();
  const configured = !!login && billingReady();
  const state = !login
    ? undefined
    : {
        login,
        account,
        view:
          !(view === "confirm" && account?.current.enabled) &&
          typeof view === "string" &&
          ["confirm", "cancelled", "billing", "team", "privacy", "operator", "withdraw"].includes(view)
            ? view
            : "",
        billing: configured && (!liveBilling() || login.open),
        test: !liveBilling(),
        contact: z.email().safeParse(process.env.CLOUD_REPLY_TO).data,
        ...(account &&
        actor &&
        actor.role === "owner" &&
        ["pending", "ended"].includes(account.current.status) &&
        !account.current.suspended &&
        configured
          ? await offers(pool(), actor)
          : { eligible: false, recovery: false }),
      };
  return (
    <PolicyProvider policy={operatorPolicy()}>
      {account && actor && <meta name="loropost-view" content={actor.grantId} />}
      <Studio
        initialLanguage={locale.startsWith("es") ? "es" : "en"}
        email={actor?.email}
        chatgptPluginId={actor ? chatgptPluginId() : undefined}
        directTikTok={!!actor && process.env.TIKTOK_MODE === "direct"}
        providerGuides={!!actor && (await canConfigureProviders(pool(), actor))}
        setup={setup}
        cloud={state}
        source={publicLink(source) || "https://github.com/loropost/loropost"}
      />
    </PolicyProvider>
  );
}
