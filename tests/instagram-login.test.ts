import { test } from "node:test";
import assert from "node:assert/strict";
import { redeemUnifiedInstagram } from "../packages/providers/instagram-login";

const fields = {
  client_id: "456789012345",
  client_secret: "s",
  code: "c",
  redirect_uri: "https://a.test",
};
const granted = ["instagram_basic", "instagram_content_publish", "instagram_manage_insights"];
const refusal = (code: number, status = 400) =>
  Response.json({ error: { code, message: "private detail" } }, { status });

type Answers = {
  me?: (fields: string) => Response;
  permissions?: () => Response;
  list?: () => Response;
};
async function connect(t: { after(fn: () => void): void }, answers: Answers) {
  const original = { fetch: globalThis.fetch, error: console.error, warn: console.warn };
  const providers = process.env.ENGAGEMENT_PROVIDERS;
  const logs: string[] = [];
  t.after(() => {
    globalThis.fetch = original.fetch;
    console.error = original.error;
    console.warn = original.warn;
    if (providers === undefined) delete process.env.ENGAGEMENT_PROVIDERS;
    else process.env.ENGAGEMENT_PROVIDERS = providers;
  });
  delete process.env.ENGAGEMENT_PROVIDERS;
  console.error = console.warn = (...parts: unknown[]) => void logs.push(parts.join(" "));
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v\d+\.0\//, "");
    if (path === "oauth/access_token") return Response.json({ access_token: "token" });
    if (path === "me")
      return (
        answers.me?.(url.searchParams.get("fields")!) ??
        Response.json({ id: "system", client_business_id: "portfolio" })
      );
    if (path === "me/permissions")
      return (
        answers.permissions?.() ??
        Response.json({ data: granted.map((permission) => ({ permission, status: "granted" })) })
      );
    assert.equal(path, "me/assigned_instagram_accounts");
    return answers.list?.() ?? Response.json({ data: [{ id: "first", username: "first" }] });
  };
  const result = await redeemUnifiedInstagram(fields, "12345678901234").catch((error: Error) => error);
  return { result, logs };
}

test("Instagram connects when Meta leaves out or refuses the business portfolio", async (t) => {
  for (const me of [
    () => Response.json({ id: "system" }),
    (asked: string) => (asked === "id" ? Response.json({ id: "system" }) : refusal(100)),
  ]) {
    const { result, logs } = await connect(t, { me });
    assert(Array.isArray(result));
    assert.equal(result[0].name, "@first");
    assert.equal(result[0].auth.subject, "system");
    assert.equal(result[0].auth.instagram?.businessId, undefined);
    assert.equal(result[0].auth.scopesVerified, true);
    assert.deepEqual(logs, ["Instagram login portfolio_missing"]);
  }
});

test("Instagram leaves permissions unverified when Meta cannot list them", async (t) => {
  for (const permissions of [() => refusal(1), () => refusal(100), () => Response.json({})]) {
    const { result } = await connect(t, { permissions });
    assert(Array.isArray(result));
    assert.equal(result[0].auth.scopesVerified, false);
  }
});

test("Instagram names the failed step without keeping Meta's message", async (t) => {
  for (const [answers, line] of [
    [{ me: () => refusal(190, 401) }, "Instagram login owner reconnect"],
    [{ permissions: () => refusal(190, 401) }, "Instagram login permissions reconnect"],
    [{ list: () => refusal(10) }, "Instagram login profiles permission_denied"],
  ] as [Answers, string][]) {
    const { result, logs } = await connect(t, answers);
    assert(result instanceof Error);
    assert.equal(result.message, "instagram_accounts");
    assert.deepEqual(logs, [line]);
  }
});
