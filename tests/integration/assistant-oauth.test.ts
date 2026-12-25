import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { drain } from "../../apps/worker/queue";
import { fixture } from "./fixture";
import { closeDb, pool } from "../../packages/db/index";
import { authenticate, nonce, origin } from "../../packages/core/security";
import { execute } from "../../packages/core/operations";
import { authorization, approve, exchange } from "../../apps/web/server/oauth";
import { assistants, assistantIds, setupLink } from "../../apps/web/assistants";

after(closeDb);
for (const client of assistantIds) {
  test(
    client + " uses pinned consent, bounded token rotation and brand-specific revocation",
    async (t) => {
      const f = await fixture();
      t.after(f.dispose);
      const { actor, brandId } = f;
      const { clientId, redirect, name } = assistants[client];
      const resource = origin() + "/mcp";
      if (client === "claude") {
        const link = setupLink(client, resource);
        assert.ok(link);
        const install = new URL(link);
        assert.equal(install.origin + install.pathname, "https://claude.ai/customize/connectors");
        assert.equal(install.searchParams.get("connectorName"), "LoroPost");
        assert.equal(install.searchParams.get("connectorUrl"), resource);
      } else {
        assert.equal(setupLink(client, resource), undefined);
        assert.equal(
          setupLink(client, resource, "plugin_example"),
          "https://chatgpt.com/plugins/plugin_example",
        );
      }
      const verifier = nonce(),
        state = nonce();
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect,
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        resource,
        state,
        scope: "read analytics schedule offline_access",
      });
      let calls = 0,
        mismatch = true;
      const previous = globalThis.fetch;
      t.after(() => {
        globalThis.fetch = previous;
      });
      globalThis.fetch = async (input, init) => {
        calls++;
        assert.equal(input, clientId);
        assert.equal(init?.redirect, "error");
        assert.equal(init?.credentials, "omit");
        assert(!new Headers(init?.headers).get("authorization"));
        return Response.json({
          client_id: clientId,
          client_name: name,
          redirect_uris: [mismatch ? "https://wrong.invalid" : redirect],
          grant_types: ["authorization_code", "refresh_token"],
          ...(client === "claude"
            ? { token_endpoint_auth_method: "none" }
            : {
                token_endpoint_auth_method: "private_key_jwt",
                token_endpoint_auth_methods_supported: ["none", "private_key_jwt"],
              }),
        });
      };
      for (const [key, value] of [
        ["client_id", clientId + ".invalid"],
        ["redirect_uri", redirect + "?other=1"],
        ["resource", origin() + "/api/v1"],
        ["code_challenge_method", "plain"],
        ["scope", "admin"],
      ]) {
        const bad = new URLSearchParams(params);
        bad.set(key, value);
        assert.throws(() => authorization(bad));
      }
      const duplicate = new URLSearchParams(params);
      duplicate.append("redirect_uri", redirect);
      assert.throws(() => authorization(duplicate));
      const input = {
        query: params.toString(),
        brandId,
        allow: true,
        permissions: ["read", "analytics"],
      };
      const denied = new URL((await approve(actor, { ...input, allow: false })).url);
      assert.equal(denied.searchParams.get("error"), "access_denied");
      assert.equal(denied.searchParams.get("iss"), origin());
      assert.equal(denied.searchParams.get("state"), state);
      assert(!denied.searchParams.has("code"));
      await assert.rejects(approve(actor, { ...input, permissions: ["publish"] }), /invalid_scope/);
      await assert.rejects(approve(actor, { ...input, permissions: undefined }), /invalid_scope/);
      assert.equal(calls, 0);
      await assert.rejects(approve(actor, input), /client_unavailable/);
      mismatch = false;
      const consent = async () => {
        const callback = new URL((await approve(actor, input)).url);
        assert.equal(callback.origin + callback.pathname, redirect);
        assert.equal(callback.searchParams.get("iss"), origin());
        assert.equal(callback.searchParams.get("state"), state);
        return new URLSearchParams({
          grant_type: "authorization_code",
          code: callback.searchParams.get("code")!,
          client_id: clientId,
          redirect_uri: redirect,
          resource,
          code_verifier: verifier,
        });
      };
      const wrongProof = await consent();
      wrongProof.set("code_verifier", nonce());
      await assert.rejects(exchange(wrongProof), /invalid_grant/);
      const code = await consent(),
        issued = await exchange(code);
      await assert.rejects(exchange(code), /invalid_grant/);
      assert.equal(issued.scope, "read analytics");
      assert.equal(issued.expires_in, 3600);
      assert(issued.refresh_token);
      const principal = await authenticate(issued.access_token, "mcp");
      assert.equal(principal.brandId, brandId);
      await assert.rejects(authenticate(issued.access_token, "api"), /unauthorized/);
      await assert.rejects(execute(principal, "list_access", {}), /forbidden/);
      const list = () => execute(actor, "list_access", {});
      const result = await list();
      assert.deepEqual(result.connected, [{ brandId, client }]);
      assert(!JSON.stringify(result).includes(issued.refresh_token));
      assert(!JSON.stringify(result).includes(issued.access_token));
      const refresh = (token: string, extra: Record<string, string> = {}) =>
        exchange(
          new URLSearchParams({
            grant_type: "refresh_token",
            client_id: clientId,
            refresh_token: token,
            ...extra,
          }),
        );
      await assert.rejects(refresh(issued.refresh_token, { client_id: "other" }), /invalid_grant/);
      await assert.rejects(
        refresh(issued.refresh_token, { resource: origin() + "/api/v1" }),
        /invalid_grant/,
      );
      await assert.rejects(refresh(issued.refresh_token, { scope: "read publish" }), /invalid_scope/);
      await pool().query("UPDATE access_grants SET expires_at=now()-interval '1 minute' WHERE id=$1", [
        principal.grantId,
      ]);
      assert.equal((await list()).items[0].expired, false);
      const fresh = await refresh(issued.refresh_token);
      assert(fresh.refresh_token && fresh.refresh_token !== issued.refresh_token);
      assert.equal((await authenticate(fresh.access_token, "mcp")).grantId, principal.grantId);
      await assert.rejects(authenticate(issued.access_token, "mcp"), /unauthorized/);
      await assert.rejects(execute(principal, "list_brands", {}), /unauthorized/);
      await assert.rejects(refresh(issued.refresh_token), /invalid_grant/);
      await assert.rejects(authenticate(fresh.access_token, "mcp"), /unauthorized/);
      await assert.rejects(refresh(fresh.refresh_token), /invalid_grant/);
      assert.deepEqual((await list()).connected, []);
      // Rotation preserves a schedule but a reused refresh token revokes only its own grant.
      input.permissions = ["read", "schedule"];
      const scheduling = await exchange(await consent());
      const scheduler = await authenticate(scheduling.access_token, "mcp");
      const accountId = await f.addAccount();
      const draft = await execute(actor, "create_draft", {
        brandId,
        requestId: randomUUID(),
        content: { text: "Review authorization", targets: [{ accountId }] },
      });
      const scheduled = {
        brandId,
        postId: draft.postId,
        revision: 1,
        requestId: randomUUID(),
        timezone: "UTC",
        at: new Date(Date.now() + 600000).toISOString(),
      };
      await execute(scheduler, "schedule_post", scheduled);
      const next = await exchange(await consent());
      const current = await refresh(scheduling.refresh_token!);
      await assert.rejects(execute(scheduler, "schedule_post", scheduled), /unauthorized/);
      const rotated = await authenticate(current.access_token, "mcp");
      assert.equal((await execute(rotated, "schedule_post", scheduled)).postId, draft.postId);
      assert.equal(
        (await list()).items.find((g: { id: string }) => g.id === scheduler.grantId).pending,
        1,
      );
      await assert.rejects(refresh(scheduling.refresh_token!), /invalid_grant/);
      await assert.rejects(authenticate(current.access_token, "mcp"), /unauthorized/);
      assert.equal(
        await drain(1, { workspaceId: f.workspaceId, now: new Date(Date.now() + 605000) }),
        0,
      );
      const cancelled = await execute(actor, "get_post", { brandId, postId: draft.postId });
      assert.equal(cancelled.status, "cancelled");
      assert.equal(cancelled.targets[0].errorCode, "approval_revoked");
      const events = await execute(actor, "get_audit", { kind: "oauth", outcome: "error" });
      assert(
        events.items.some(
          (event: { action: string; subjectId: string }) =>
            event.action === "mcp_refresh_reuse" && event.subjectId === scheduler.grantId,
        ),
      );
      assert(!JSON.stringify(events).includes(current.access_token));
      assert(!JSON.stringify(events).includes(scheduling.refresh_token!));
      const grantId = (await authenticate(next.access_token, "mcp")).grantId;
      await execute(actor, "revoke_access", { grantId, requestId: randomUUID() });
      await assert.rejects(refresh(next.refresh_token!), /invalid_grant/);
      assert.deepEqual((await list()).connected, []);
    },
  );
}
