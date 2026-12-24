# LoroPost JavaScript client

A dependency-free ESM client with TypeScript declarations for the LoroPost HTTP API. The source in this directory is distributed independently under [Apache-2.0](LICENSE). It uses the public wire protocol. It has no imports from the server or build-time code generator.

For development, use Node.js 22 or newer and import the client from a checkout. From your application directory you can also run `npm install /path/to/loropost/clients/sdk`. This preview has no published npm release.

## Read the schedule

Create a brand-scoped **API** key in the dashboard. Select read access and restrict destinations when needed. Supply it to the process as `LOROPOST_API_TOKEN`. Keep it on a trusted machine. Do not embed it in browser bundles.

```js
import { createClient } from "@loropost/sdk"

const client = createClient({
  baseUrl: "http://127.0.0.1:3410",
  token: process.env.LOROPOST_API_TOKEN,
  storageOrigin: "http://127.0.0.1:18333"
})
const { items: brands } = await client.call("list_brands", {})
const brand = brands.find(item => item.id === process.env.LOROPOST_BRAND_ID)
if (!brand) throw new Error("Choose an authorized brand")
const brandId = brand.id
const calendar = await client.call("get_calendar", {
  brandId, state: "scheduled", limit: 20, from: new Date().toISOString()
})
console.info(calendar.items.map(({id, scheduledAt, state}) => ({id, scheduledAt, state})))
```

Origins must be exact, canonical origins with no credentials, paths, query strings or fragments. Use HTTPS beyond loopback. `storageOrigin` is required only for the upload helper. For virtual-hosted buckets include the bucket name in this origin. The client refuses redirects, sends no cookies, pins the destination of the file PUT and sends the bearer token only to the API.

## Upload a photo and prepare a draft

Use an additional `draft` grant and a preselected authorized destination that accepts JPEG files. For an automated job, persist IDs before the first call. The example uses a file-backed Blob so that a large file does not need to be copied into application memory.

```js
import { openAsBlob } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"

const accountId = process.env.LOROPOST_ACCOUNT_ID
const { items: accounts } = await client.call("list_accounts", { brandId })
if (!accounts.some(account => account.id === accountId && account.state === "active"))
  throw new Error("Select an active account")
const upload = await client.upload({
  brandId, name: "photo.jpg", file: await openAsBlob("./photo.jpg", {type:"image/jpeg"}),
  requestId: crypto.randomUUID()
})
const { mediaId } = upload
const signal = AbortSignal.timeout(120000)
while (true) {
  const { items } = await client.call("list_media", {brandId, mediaId}, {signal})
  if (items[0]?.status === "ready") break
  if (items[0]?.status !== "verifying") throw new Error("Check the upload in the dashboard")
  await delay(1500, undefined, {signal})
}
const draft = await client.call("create_draft", {
  requestId: crypto.randomUUID(), brandId,
  content: {text:"A new photo", mediaIds:[mediaId], targets:[{accountId}]}
})
const preview = await client.call("preview_post", {
  brandId, postId: draft.postId, revision: draft.revision
})
console.info({valid: preview.valid, issues: preview.issues})
```

This example stops before scheduling. Validate the preview and obtain approval for each destination, revision and timestamp before giving the client access to scheduling or publishing. Live TikTok creator choices belong in the dashboard.

`list_queues`, `add_to_queue`, `save_recurrence`, `save_feed`, `list_comments` and `list_alerts` follow the same contract. Read [Queues, repeating posts and feeds](https://github.com/loropost/loropost/blob/main/docs/mcp.md#queues-repeating-posts-and-feeds) before giving a client permission to schedule with them.

## Errors and recovery

All methods return promises. `LoroPostError` exposes `code`, `status` and optional `retryAfterSeconds` and `nextAction` fields. Only known [recovery suggestions](https://github.com/loropost/loropost/blob/main/docs/mcp.md#interpret-results-and-errors) pass through to the SDK. No action runs automatically. A status of zero means the client did not receive a usable response. The default request timeout is 30 seconds. Upload PUTs get ten minutes. Pass an `AbortSignal` in the options to set a shorter deadline.

A failed request may have reached the server. There are no automatic write retries. Reuse the same request ID, key and body for the same operation. Check the media library before starting another upload after an uncertain completion. Use `create_upload` and `complete_upload` separately if you need to checkpoint the media ID before transferring the file. Keep signed URLs and credentials out of logs. Follow `get_post_results` for the status of each delivery.

The [HTTP contract](https://github.com/loropost/loropost/blob/main/docs/openapi.json) describes the available operations and grants. Consult [index.d.mts](index.d.mts) for response types.
