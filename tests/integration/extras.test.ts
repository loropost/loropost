import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fixture } from "./fixture";
import { closeDb, first, pool, transaction } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { authenticate, grant, nonce, seal } from "../../packages/core/security";
import { callback, selectConnection, startConnection } from "../../packages/providers/accounts";
import { live } from "../../packages/providers/live";
import { disconnect } from "../../packages/providers/tokens";
import { deliverOne } from "../../apps/worker/queue";
import type { Network, Post } from "../../packages/contracts/index";
after(closeDb);

async function connected(
  context: Awaited<ReturnType<typeof fixture>>,
  network: Network,
  scopes: string[],
  renewBy: Date | null = null,
) {
  const { workspaceId, brandId } = context;
  const accountId = await context.addAccount("success", network);
  const grantId = randomUUID();
  await pool().query(
    `INSERT INTO oauth_grants(id,workspace_id,brand_id,provider,identity,credentials,scopes,scopes_verified,renew_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,true,$8)`,
    [
      grantId,
      workspaceId,
      brandId,
      network,
      nonce(),
      seal({ token: nonce(), scopes, scopesVerified: true }, "grant:" + grantId),
      scopes,
      renewBy,
    ],
  );
  await pool().query("UPDATE social_accounts SET grant_id=$1,remote_id='owner' WHERE id=$2", [
    grantId,
    accountId,
  ]);
  return accountId;
}
async function clip({ workspaceId, brandId }: Awaited<ReturnType<typeof fixture>>) {
  const id = randomUUID();
  await pool().query(
    "INSERT INTO media_assets(id,workspace_id,brand_id,name,object_key,size_bytes,mime,status,duration_ms,width,height) VALUES($1,$2,$3,'reel.mp4',$4,4096,'video/mp4','ready',5000,720,1280)",
    [id, workspaceId, brandId, "verified/" + id],
  );
  return id;
}

test("the queue posts a first comment once and keeps the publication when its reply is lost", async (t) => {
  const context = await fixture();
  const environment = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = environment;
    await context.dispose();
  });
  const { actor, brandId, workspaceId } = context;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  const basic = ["instagram_business_basic", "instagram_business_content_publish"];
  const restricted = await connected(context, "instagram", basic);
  const mediaId = await clip(context);
  Object.assign(process.env, {
    LIVE_PROVIDERS: "instagram",
    S3_PUBLIC_ENDPOINT: "https://storage.example.invalid",
  });
  const draft = async (accountId: string) => {
    const { postId } = await execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: {
        text: "Reel",
        mediaIds: [mediaId],
        firstComment: "Enlace",
        targets: [{ accountId }],
      },
    });
    return { brandId, postId, revision: 1 };
  };
  const disabled = await execute(actor, "preview_post", await draft(restricted));
  assert.deepEqual(disabled.issues, [{ accountId: restricted, code: "comment_disabled" }]);
  process.env.ENGAGEMENT_PROVIDERS = "instagram";
  const denied = await execute(actor, "preview_post", await draft(restricted));
  assert.deepEqual(denied.issues, [{ accountId: restricted, code: "comment_permission" }]);
  // No worker is running in this test, so the caller learns that nothing would be delivered.
  assert.deepEqual(denied.warnings, [{ accountId: restricted, code: "worker_unavailable" }]);
  await pool().query("UPDATE social_accounts SET state='paused' WHERE id=$1", [restricted]);
  await pool().query("UPDATE social_accounts SET remote_id='other' WHERE id=$1", [restricted]);

  const accountId = await connected(context, "instagram", [
    ...basic,
    "instagram_business_manage_comments",
  ]);
  let comments = 0,
    lose = false;
  globalThis.fetch = async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith("/owner/media")) return Response.json({ id: "container" });
    if (pathname.endsWith("/container")) return Response.json({ status_code: "FINISHED" });
    if (pathname.endsWith("/owner/media_publish"))
      return Response.json({ id: lose ? "second" : "receipt" });
    if (pathname.endsWith("/comments")) {
      comments++;
      if (lose) throw new Error("connection reset");
      return Response.json({ id: "comment" });
    }
    return Response.json({ permalink: "https://www.instagram.com/reel/receipt/" });
  };
  const send = async () => {
    const post = await draft(accountId);
    await execute(actor, "publish_now", { ...post, requestId: randomUUID() });
    for (let step = 1; step <= 4; step++)
      await deliverOne({ live, workspaceId, now: new Date(Date.now() + step * 60000) });
    return (await execute(actor, "get_post_results", { brandId, postId: post.postId })) as Post;
  };
  const complete = await send();
  assert.equal(complete.state, "published");
  assert.equal(complete.targets[0].errorCode, null);
  assert.equal(comments, 1);
  lose = true;
  const uncertain = await send();
  assert.equal(uncertain.state, "published");
  assert.equal(uncertain.targets[0].remoteId, "second");
  assert.equal(uncertain.targets[0].errorCode, "comment_unconfirmed");
  assert.equal(comments, 2);
});

test("an interrupted comment is reported after a restart without being sent again", async (t) => {
  const context = await fixture();
  const environment = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = environment;
    await context.dispose();
  });
  const { actor, brandId, workspaceId } = context;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  const accountId = await connected(context, "facebook", [
    "pages_manage_posts",
    "pages_read_engagement",
    "pages_manage_engagement",
  ]);
  process.env.LIVE_PROVIDERS = "facebook";
  const { postId } = await execute(actor, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Post", firstComment: "Enlace", targets: [{ accountId }] },
  });
  await execute(actor, "publish_now", { brandId, postId, revision: 1, requestId: randomUUID() });
  const target = await first(pool(), "SELECT id FROM post_targets WHERE post_id=$1", [postId]);
  // The worker stopped right after announcing the comment.
  await pool().query(
    `UPDATE post_targets SET state='sending',attempt=1,checkpoint=$2,lease_id=gen_random_uuid(),
     lease_until=clock_timestamp()-interval '1 second' WHERE id=$1`,
    [
      target!.id,
      seal(
        { step: "commenting", remoteId: "live", url: "https://www.facebook.com/live" },
        "delivery:" + target!.id,
      ),
    ],
  );
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ id: "unexpected" });
  };
  await deliverOne({ live, workspaceId, now: new Date(Date.now() + 1000) });
  const post = (await execute(actor, "get_post_results", { brandId, postId })) as Post;
  assert.equal(post.state, "published");
  assert.equal(post.targets[0].remoteId, "live");
  assert.equal(post.targets[0].errorCode, "comment_unconfirmed");
  assert.equal(requests, 0);
});

test("a public post keeps its receipt when its pending comment is abandoned", async (t) => {
  const context = await fixture();
  const environment = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = environment;
    await context.dispose();
  });
  const { actor, brandId, workspaceId } = context;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  process.env.LIVE_PROVIDERS = "facebook";
  let refusals = 0,
    published = 0;
  globalThis.fetch = async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith("/comments")) {
      refusals++;
      return Response.json({ error: { code: 100 } }, { status: 400 });
    }
    if (pathname.endsWith("/feed")) return Response.json({ id: "live_" + ++published });
    const id = pathname.split("/").at(-1);
    return Response.json({
      id,
      is_published: true,
      permalink_url: "https://www.facebook.com/" + id,
    });
  };
  const waiting = async () => {
    const accountId = await connected(context, "facebook", [
      "pages_manage_posts",
      "pages_read_engagement",
      "pages_manage_engagement",
    ]);
    await pool().query("UPDATE social_accounts SET remote_id=$2 WHERE id=$1", [accountId, nonce()]);
    const issued = await transaction((db) =>
      grant(
        db,
        { workspaceId, userId: actor.userId },
        {
          kind: "token",
          label: "Assistant",
          audience: "api",
          scopes: ["read", "draft", "schedule", "publish"],
          seconds: 3600,
          brandId,
        },
      ),
    );
    const assistant = await authenticate(issued.token, "api");
    const { postId } = await execute(assistant, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { text: "Post", firstComment: "Enlace", targets: [{ accountId }] },
    });
    await execute(assistant, "publish_now", { brandId, postId, revision: 1, requestId: randomUUID() });
    const read = async () =>
      ((await execute(actor, "get_post_results", { brandId, postId })) as Post).targets[0];
    for (let step = 1; step < 5 && !(await read()).remoteId; step++)
      await deliverOne({ live, workspaceId, now: new Date(Date.now() + step * 60000) });
    const target = await read();
    assert.deepEqual([target.state, target.errorCode], ["processing", null]);
    assert(target.remoteId && target.remoteUrl && target.publishedAt);
    return { accountId, assistant, read, target };
  };
  const later = (hours: number) =>
    deliverOne({ live, workspaceId, now: new Date(Date.now() + hours * 3600000) });

  const revoked = await waiting();
  await pool().query("UPDATE access_grants SET revoked_at=now() WHERE id=$1", [
    revoked.assistant.grantId,
  ]);
  const sent = refusals;
  await later(0.2);
  const kept = await revoked.read();
  assert.deepEqual([kept.state, kept.errorCode], ["published", "comment_failed"]);
  assert.deepEqual(
    [kept.remoteId, kept.publishedAt],
    [revoked.target.remoteId, revoked.target.publishedAt],
  );

  const forgotten = await waiting();
  await later(7);
  assert.deepEqual((await forgotten.read()).state, "published");
  assert.equal(refusals, sent + 1, "neither abandoned comment was sent again");

  const removed = await waiting();
  await transaction((db) => disconnect(db, removed.accountId, true));
  const erased = await removed.read();
  assert.deepEqual(
    [erased.state, erased.errorCode, erased.remoteId],
    ["published", "comment_failed", null],
  );
});

test("LinkedIn connects a profile, shows its deadline and warns when a schedule falls after it", async (t) => {
  const context = await fixture();
  const environment = { ...process.env },
    originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    process.env = environment;
    await context.dispose();
  });
  const { actor, brandId, workspaceId } = context;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  Object.assign(process.env, {
    LIVE_PROVIDERS: "linkedin",
    LINKEDIN_CLIENT_ID: "client",
    LINKEDIN_CLIENT_SECRET: nonce(),
  });
  const { url } = await startConnection(actor, { brandId, network: "linkedin" });
  const authorization = new URL(url);
  assert.equal(authorization.origin, "https://www.linkedin.com");
  assert.equal(authorization.searchParams.get("scope"), "openid profile w_member_social");
  let posts = 0;
  globalThis.fetch = async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname === "/oauth/v2/accessToken")
      return Response.json({
        access_token: "token",
        expires_in: 5184000,
        scope: "openid,profile,w_member_social",
      });
    if (pathname === "/v2/userinfo") return Response.json({ sub: "abc", name: "Ada Prueba" });
    assert.equal(pathname, "/rest/posts");
    posts++;
    return new Response(null, { status: 201, headers: { "x-restli-id": "urn:li:share:71" } });
  };
  const pending = await callback(
    actor,
    "linkedin",
    new URLSearchParams({ code: "code", state: authorization.searchParams.get("state")! }),
  );
  const { accountId } = await selectConnection(
    actor,
    { brandId, pending, identity: "person-abc" },
    true,
  );
  const [account] = (await execute(actor, "list_accounts", { brandId })).items;
  assert.equal(account.network, "linkedin");
  assert(Math.abs(new Date(account.renewBy).getTime() - Date.now() - 5184000000) < 60000);
  const create = () =>
    execute(actor, "create_draft", {
      brandId,
      requestId: randomUUID(),
      content: { text: "Hola #Ayudas", targets: [{ accountId }] },
    });
  const later = await create();
  const scheduled = await execute(actor, "schedule_post", {
    brandId,
    postId: later.postId,
    revision: 1,
    at: new Date(Date.now() + 70 * 86400000).toISOString(),
    timezone: "Europe/Madrid",
    requestId: randomUUID(),
  });
  assert(scheduled.warnings.some((item: { code: string }) => item.code === "access_expiring"));
  const { postId } = await create();
  await execute(actor, "publish_now", { brandId, postId, revision: 1, requestId: randomUUID() });
  await deliverOne({ live, workspaceId, now: new Date(Date.now() + 1000) });
  const post = (await execute(actor, "get_post_results", { brandId, postId })) as Post;
  assert.equal(post.targets[0].remoteId, "urn:li:share:71");
  assert.equal(posts, 1);
});

test("an assistant can schedule TikTok inbox uploads and no longer sees disconnected accounts", async (t) => {
  const context = await fixture();
  const environment = { ...process.env };
  t.after(async () => {
    process.env = environment;
    await context.dispose();
  });
  const { actor, brandId, workspaceId } = context;
  await pool().query("UPDATE brands SET simulated=false WHERE id=$1", [brandId]);
  Object.assign(process.env, { LIVE_PROVIDERS: "tiktok", TIKTOK_MODE: "inbox" });
  const accountId = await connected(context, "tiktok", ["video.upload"]);
  const old = await context.addAccount("success", "facebook");
  await pool().query("UPDATE social_accounts SET state='disconnected' WHERE id=$1", [old]);
  const mediaId = await clip(context);
  const key = await grant(
    pool(),
    { workspaceId, userId: actor.userId },
    {
      kind: "token",
      brandId,
      label: "Assistant",
      audience: "mcp",
      scopes: ["read", "draft", "schedule"],
      seconds: 600,
    },
  );
  const assistant = await authenticate(key.token, "mcp");
  const listed = (await execute(assistant, "list_accounts", { brandId })).items;
  assert.deepEqual(
    listed.map((item: { id: string }) => item.id),
    [accountId],
  );
  assert.equal((await execute(actor, "list_accounts", { brandId })).items.length, 2);
  const { postId } = await execute(assistant, "create_draft", {
    brandId,
    requestId: randomUUID(),
    content: { text: "Clip", mediaIds: [mediaId], firstComment: "Enlace", targets: [{ accountId }] },
  });
  const row = {
    postId,
    revision: 1,
    at: new Date(Date.now() + 3600000).toISOString(),
    timezone: "Europe/Madrid",
  };
  const preview = await execute(assistant, "preview_bulk", { brandId, rows: [row] });
  assert.equal(preview.rows[0].creatorMode, "inbox");
  const { scheduled } = await execute(assistant, "bulk_schedule", {
    brandId,
    requestId: randomUUID(),
    rows: [{ ...row, creatorMode: "inbox" }],
  });
  assert.equal(scheduled.length, 1);
  const approval = await first(pool(), "SELECT creator_mode FROM approvals WHERE post_id=$1", [postId]);
  assert.equal(approval?.creator_mode, "inbox");
});
