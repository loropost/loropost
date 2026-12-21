import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { createClient } from "../../clients/sdk/index.mjs";
import { standalone, secret, root } from "./standalone";

test("the independent SDK uploads a real image, prepares a scoped draft and respects revocation", async ({
  request,
}) => {
  const app = await standalone();
  try {
    async function owner(path: string, data: unknown) {
      const res = await request.post(root + path, { headers: { Origin: root }, data });
      expect(res.ok(), path).toBeTruthy();
      return res.json();
    }
    await owner("/api/session", {
      action: "setup",
      email: "owner@example.invalid",
      password: secret(),
      code: app.setupCode,
    });
    const brand = await owner("/api/v1/create_brand", {
      requestId: randomUUID(),
      name: "Client test",
      timezone: "UTC",
      simulated: true,
    });
    const brandId = brand.id;
    const account = await owner("/api/v1/add_simulated_account", {
      requestId: randomUUID(),
      brandId,
      name: "Authorized page",
      network: "facebook",
    });
    await owner("/api/v1/add_simulated_account", {
      requestId: randomUUID(),
      brandId,
      name: "Other page",
      network: "facebook",
    });
    const access = await owner("/api/v1/create_access", {
      label: "Studio integration",
      brandId,
      audience: "api",
      scopes: ["read", "draft"],
      accountIds: [account.id],
      days: 1,
    });
    const client = createClient({
      token: access.token,
      baseUrl: root,
      storageOrigin: "http://127.0.0.1:18333",
    });
    const { items } = await client.call("list_accounts", { brandId });
    expect(items.map((a) => a.id)).toEqual([account.id]);
    const image = await sharp({
      create: { width: 720, height: 720, channels: 3, background: "#256863" },
    })
      .jpeg()
      .toBuffer();
    const file = new Blob([Uint8Array.from(image)], { type: "image/jpeg" });
    const { mediaId } = await client.upload({
      brandId,
      file,
      name: "tile.jpg",
      requestId: randomUUID(),
    });
    await expect
      .poll(async () => (await client.call("list_media", { brandId, mediaId })).items[0]?.status, {
        timeout: 15000,
      })
      .toBe("ready");
    const input = {
      requestId: randomUUID(),
      brandId,
      content: {
        text: "One page, one photo",
        mediaIds: [mediaId],
        targets: [{ accountId: account.id }],
      },
    };
    const draft = await client.call("create_draft", input);
    expect(await client.call("create_draft", input)).toEqual(draft);
    expect((await client.call("get_calendar", { brandId })).items).toHaveLength(1);
    const piece = { brandId, postId: draft.postId, revision: draft.revision };
    const preview = await client.call("preview_post", piece);
    expect(preview.valid).toBe(true);
    await expect(
      client.call("publish_now", { ...piece, requestId: randomUUID() }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      client.call("get_analytics", { brandId, accountId: account.id }),
    ).rejects.toMatchObject({ status: 403 });
    await owner("/api/v1/revoke_access", { grantId: access.id, requestId: randomUUID() });
    await expect(client.call("list_brands", {})).rejects.toMatchObject({ status: 401 });
    expect(
      (await app.db.query("SELECT count(*)::int AS sends FROM delivery_attempts")).rows[0].sends,
    ).toBe(0);
  } finally {
    await app.close();
  }
});
