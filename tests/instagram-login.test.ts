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
  me?: () => Response;
  token?: () => Response;
  permissions?: () => Response;
  list?: () => Response;
};
const inspected = (data: object) => () => Response.json({ data });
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
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v\d+\.0\//, "");
    if (path === "oauth/access_token") return Response.json({ access_token: "token" });
    const sent = new Headers(options?.headers).get("Authorization");
    if (path === "debug_token") {
      assert.equal(url.searchParams.get("input_token"), "token");
      assert.equal(sent, "Bearer " + fields.client_id + "|" + fields.client_secret);
      assert(answers.token, "Unexpected token lookup");
      return answers.token();
    }
    assert.equal(sent, "Bearer token");
    if (path === "me")
      return answers.me?.() ?? Response.json({ id: "system", client_business_id: "portfolio" });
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

test("Instagram connects when Meta leaves out the business portfolio", async (t) => {
  const { result, logs } = await connect(t, { me: () => Response.json({ id: "system" }) });
  assert(Array.isArray(result));
  assert.equal(result[0].auth.subject, "system");
  assert.equal(result[0].auth.instagram?.businessId, undefined);
  assert.deepEqual(logs, ["Instagram login portfolio_missing"]);
});

test("Instagram reads the system user from the token when Meta leaves it out", async (t) => {
  const token = inspected({ app_id: fields.client_id, is_valid: true, user_id: "system" });
  for (const [me, portfolio] of [
    [() => Response.json({ client_business_id: "portfolio" }), "portfolio"],
    [() => refusal(100), undefined],
    [() => new Response("true"), undefined],
  ] as [() => Response, string | undefined][]) {
    const { result } = await connect(t, { me, token });
    assert(Array.isArray(result));
    assert.equal(result[0].name, "@first");
    assert.equal(result[0].auth.subject, "system");
    assert.equal(result[0].auth.instagram?.businessId, portfolio);
    assert.equal(result[0].auth.scopesVerified, true);
  }
});

test("Instagram refuses a token that is invalid or belongs to another app", async (t) => {
  const me = () => Response.json({ client_business_id: "portfolio" });
  for (const data of [
    { app_id: "999999", is_valid: true, user_id: "system" },
    { app_id: fields.client_id, is_valid: false },
  ]) {
    const { result, logs } = await connect(t, { me, token: inspected(data) });
    assert(result instanceof Error);
    assert.equal(result.message, "instagram_accounts");
    assert.deepEqual(logs, ["Instagram login owner reconnect"]);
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
