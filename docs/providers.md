# Connecting accounts

Each operator supplies their own app registrations and authorizations. The public source, local tests and a provider approval are three different things. No live posting or provider review has been verified for this release. Keep `LIVE_PROVIDERS` empty until you have a test account, its consent, provider access and a public HTTPS installation.

Before an authorization test, configure the [operator policies and upload notices](operator-policies.md). YouTube connections require accepted `PRIVACY_URL` and `TERMS_URL` pages. Read the [analytics and retention guide](analytics.md) before comparing provider numbers.

## Preparation

1. Set a single `APP_URL` origin without a trailing slash. Use a private S3 bucket. Set a public HTTPS S3 endpoint for presigned PUT and GET requests and limit CORS to your web origin.
2. Register the exact callback paths below at your own origin. Configure the corresponding `*_CLIENT_ID` and `*_CLIENT_SECRET` on the server. Never include a secret in a public environment variable or in client code.
3. Set `LIVE_PROVIDERS` to the comma-separated provider identifiers you have enabled. Web and worker must share the same provider flags and versioned encryption keys. Start with `DISABLE_DELIVERIES=true`. After checking configuration and approving the pilot, set `DISABLE_DELIVERIES=false` on the worker to enable local sends. Create a **Live accounts** brand. In **Connections**, authorize and confirm the exact channel or page.
4. Use designated test accounts to verify each format. Compare the ID, URL, time, privacy and metrics with the official account. Verify a second sync and a disconnect. Record app review, allowed scopes, provider version and evidence in a private test log.

| Identifier and callback | Implemented path | Evidence and limits |
| --- | --- | --- |
| `instagram` · `/api/connect/callback/instagram` | Professional account via Instagram Login. JPEG, Reel, carousel, status checks, permalink, recent media insights. | Mocked Reel and OAuth. Requires a publicly retrievable signed URL. Stories are outside this release. |
| `facebook` · `/api/connect/callback/facebook` | Managed Page selection, text, photo and hosted Reel. Checks post and Reel status. Page and recent media counters. | Mocked Page selection, feed confirmation, Reel transfer and processing. Page tasks and Insights access still need verification. |
| `youtube` · `/api/connect/callback/youtube` | One channel per grant, resumable video and cover, checks channel and visibility. Data API counters and Analytics daily observations. | Mocked interrupted upload, privacy and channel mismatch, and status polling. Mocked a native booking, channel or time changes and cancellation after a lost response. Requires a live test. The app does not promise Shorts classification. |
| `tiktok` · `/api/connect/callback/tiktok` | Login Kit and Content Posting API, video transfer by file, inbox status and opt-in Direct Post with creator constraints. | Mocked creator info and status. Access to TikTok for Business Accounts API is a separate application and is not included. No verified public posting. |

## Meta

The default Graph version is `v27.0`. Instagram requests `instagram_business_basic`, `instagram_business_content_publish` and `instagram_business_manage_insights`. Facebook requests `pages_show_list`, `pages_manage_posts`, `pages_read_engagement` and `read_insights`. Review the allowed Page tasks. Some analytics can require additional permissions. Configure signed deauthorization and data deletion callbacks at `/api/webhooks/instagram` and `/api/webhooks/facebook`. A successful deletion returns a confirmation code and an opaque status URL, kept for 30 days. Disconnect removes local access. Revoke Meta app access in the relevant account settings if needed.

Check [Instagram publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/), [Page posts](https://developers.facebook.com/docs/pages-api/posts/), [Meta's Facebook API collection](https://www.postman.com/meta/facebook/documentation/r56bjfd/facebook-api) and [signed requests](https://developers.facebook.com/docs/reference/login/signed-request).

**Connections → Account permissions** shows separate state for publishing and the complete set of analytics permissions. Facebook checks the user’s granted permissions in addition to the selected Page tasks. Instagram uses permission details returned during token exchange when provided. An omitted list is marked unverified. A requested permission alone is insufficient to enable native scheduling. Some base counters can be available when insights are denied. After a scope change, reconnect the exact account and verify the preview again.

## YouTube

The operator enables YouTube Data API v3 and YouTube Analytics API. The app requests the Google API scopes ending in `youtube.upload`, `youtube.readonly` and `yt-analytics.readonly`. For the optional `YOUTUBE_NATIVE_SCHEDULE=true`, reauthorize with `youtube.force-ssl` for video status updates. Only single-destination public YouTube videos scheduled over 30 minutes ahead with verified [update access](https://developers.google.com/youtube/v3/docs/videos/update) use this option. If native access is missing, scheduling remains local. Preparation starts 15 minutes early. The video is initially private. A remote publication time can still fire while this worker is stopped, access is revoked or the brand is paused. Cancel first and verify on YouTube. Once scheduled remotely, cancellation retains the private uploaded video. Schedule another revision only after the previous schedule is confirmed removed. Other scheduling uses the local queue.

Do not aggregate channels, mix YouTube observations with unrelated services, export restricted metrics or calculate scores from this data. LoroPost isolates channel observations and disables YouTube CSV exports on live accounts. Operators must publish their own compliant privacy policy, provide a link to [Google account permissions](https://security.google.com/settings/security/permissions) and maintain revocation and deletion procedures covering backups.

Review [resumable uploads](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol), [video updates](https://developers.google.com/youtube/v3/docs/videos/update), [channel reports](https://developers.google.com/youtube/analytics/channel_reports), [report permissions](https://developers.google.com/youtube/analytics/reference/reports/query) and [YouTube API policies](https://developers.google.com/youtube/terms/developer-policies).

## TikTok

Use the app's client key as `TIKTOK_CLIENT_ID`. Request `user.info.basic`, `user.info.stats`, `video.list` and either `video.upload` (inbox) or `video.publish` (Direct Post). Configure the signed authorization removal callback at `/api/webhooks/tiktok`. The default inbox workflow only transfers the video. A notification remains an action for the creator.

Use `TIKTOK_MODE=direct` only with an eligible, authorized application. Self-use internal utilities do not satisfy the public Direct Post guidelines. Leave `TIKTOK_AUDITED=false` unless the app has the relevant approval. A flag cannot obtain access. The creator must choose visibility and consent in the dashboard. Agents can prepare drafts. A completion without a public post ID requires review. For owned business accounts check eligibility for the separate [Business Accounts API](https://business-api.tiktok.com/portal/docs/accounts-api-overview/v1.3).

Check [content sharing requirements](https://developers.tiktok.com/doc/content-sharing-guidelines), [file transfer](https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide), [post status](https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status) and [webhook verification](https://developers.tiktok.com/doc/webhooks-verification).

## Verification before a pilot

For each channel, prepare a private record of the operator, registered callback, test identity, app visibility, granted permissions, privacy and deletion URLs, walkthrough and review status. Test expired grants, a partial denial, quota exhaustion and a deliberately interrupted upload. Compare three recent posts against the provider UI for the same reporting days. A failed comparison or missing permission keeps that channel outside the cutover.
