# Connecting accounts

Each operator supplies their own app registrations and authorizations. The public source, local tests and a provider approval are three different things. No live posting or provider review has been verified for this release. Keep `LIVE_PROVIDERS` empty until you have a test account, its consent, provider access and a public HTTPS installation.

Before an authorization test, configure the [operator policies and upload notices](operator-policies.md). YouTube connections require accepted `PRIVACY_URL` and `TERMS_URL` pages. Read the [analytics and retention guide](analytics.md) before comparing provider numbers.

## Guided setup

On a self-hosted installation, sign in to the dashboard as the installation owner. Open **Connections** and choose **Start guide** on a network. You can open a guide from either a simulated or a live brand. **Continue guide** returns to the last step saved for that owner, workspace and network. A progress marker is a bookmark. Authorization status comes from live account grants.

![YouTube setup guide with links to the API library and OAuth client settings](images/setup-guide.png)

1. Check account eligibility, the dashboard origin and any public media requirements.
2. Open the linked provider console. Create or choose the app and add the products and test accounts indicated.
3. Copy the redirect URI exactly, including the scheme and path. Register any required callbacks and check the scopes. The values come from the same functions used to start authorization. The guide reflects YouTube native scheduling and TikTok inbox or Direct Post mode.
4. Choose Railway, Docker Compose or another host. Copy the **names** of the variables. Enter their values directly on the host. Review the existing `LIVE_PROVIDERS` list on both services before enabling another provider. For the first live pilot, pause local sends and check the queue. The pause also affects simulated deliveries.
5. Redeploy, check the status and choose or create a live brand. **Connect** prepares the account and opens provider sign-in after confirmation. Confirm the exact channel or Page on return. A simulated brand and its posts stay separate.

The checks inspect local configuration, policy acceptance, active grants and recent worker reports. They cannot verify that DNS, provider-side redirects or secrets work, guarantee app review, or prove that a particular format can be published. Opening a guide makes no provider request. It cannot change credentials, enable a network, resume deliveries or publish content.

The server reads `DEPLOYMENT_MODE`. An unset value defaults to `self-hosted` for existing installations. Only the installation owner in an unrestricted browser session can use the guides. In `cloud` mode the owner and other users see the account connection flow for preconfigured integrations. The guide endpoint returns 404 and the dashboard skips setup checks. An invalid mode disables guide access and fails configuration validation. The flag separates onboarding flows. It does not provision a hosted service.

## Identifying the right account

After authorization, check the profile, platform and destination brand. Open **View account ID** to verify a single account against its provider identifier. For Facebook, check one or more eligible Pages, review the selection and confirm once. Connections lists each platform with its accounts. An expired authorization can be renewed on its own row. After a disconnect, use the platform's connect action again.

For eligible profiles LoroPost uses the photo provided by the existing profile request. See [YouTube channel snippets](https://developers.google.com/youtube/v3/docs/channels#snippet), [TikTok user info](https://developers.tiktok.com/doc/tiktok-api-v2-get-user-info), [Instagram profiles](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user) and [Facebook Pages](https://developers.facebook.com/docs/graph-api/reference/page/). No additional permissions are requested for photos. Initials appear when a network omits its image or returns an unsupported image.

The server retrieves eligible thumbnails without forwarding provider credentials, strips metadata and keeps a small WebP. The selection expires after ten minutes. The dashboard reads connected thumbnails through a session restricted to the workspace, brand and account. The worker refreshes them with profile data. Post covers follow the same rules. Disconnect clears them immediately and stale thumbnails expire after 29 days. Apply migrations 017 and 021 with the worker before updating the dashboard.

## Preparation

1. Set a single `APP_URL` origin without a trailing slash. Use a private S3 bucket. Set a public HTTPS S3 endpoint for presigned PUT and GET requests and limit CORS to your web origin.
2. Register the exact callback paths below at your own origin. Configure the corresponding `*_CLIENT_ID` and `*_CLIENT_SECRET` on the server. Never include a secret in a public environment variable or in client code.
3. Set `LIVE_PROVIDERS` to the comma-separated provider identifiers you have enabled. Web and worker must share the same provider flags and versioned encryption keys. Start with `DISABLE_DELIVERIES=true`. After checking configuration and approving the pilot, set `DISABLE_DELIVERIES=false` on the worker to enable local sends. Create a **Live accounts** brand. In **Connections**, authorize and confirm the exact channel or page.
4. Use designated test accounts to verify each format. Compare the ID, URL, time, privacy and metrics with the official account. Verify a second sync and a disconnect. Record app review, allowed scopes, provider version and evidence in a private test log.

| Identifier and callback | Implemented path | Evidence and limits |
| --- | --- | --- |
| `instagram` · `/api/connect/callback/instagram` | Professional account via Unified Login or an existing Instagram Login setup. JPEG, Reel, carousel, status checks, permalink, recent media insights. | Mocked Reel and OAuth. Requires a publicly retrievable signed URL. Stories are outside this release. |
| `facebook` · `/api/connect/callback/facebook` | Managed Page selection, text, photo and hosted Reel. Checks post and Reel status. Page and recent media counters. | Mocked Page selection, feed confirmation, Reel transfer and processing. Page tasks and Insights access still need verification. |
| `youtube` · `/api/connect/callback/youtube` | One channel per grant, resumable video and cover, checks channel and visibility. Data API counters and Analytics daily observations. | Mocked interrupted upload, privacy and channel mismatch, and status polling. Mocked a native booking, channel or time changes and cancellation after a lost response. Requires a live test. The app does not promise Shorts classification. |
| `tiktok` · `/api/connect/callback/tiktok` | Login Kit and Content Posting API, video transfer by file, inbox status and opt-in Direct Post with creator constraints. | Mocked creator info and status. Access to TikTok for Business Accounts API is a separate application and is not included. No verified public posting. |
| `linkedin` · `/api/connect/callback/linkedin` | Member profile, or administered Pages with approved access. Text, one or several images, one MP4 with cover, first comment. Post totals and followers for Pages. | Mocked sign-in, multipart upload, processing and posting. Requires a live test. LinkedIn offers no post statistics for member profiles to this app. |

## First comments and covers

A post can carry one shared `firstComment` and one shared `coverId`. Each account can replace the comment or skip it. LoroPost sends the comment right after it confirms the publication. After an explicit refusal it tries again, up to four attempts in total. If the reply is lost, the target stays published with `comment_unconfirmed` and the comment is never sent again. Check it on the network. The public link is saved as soon as the post is live. If its approval is revoked, its account is disconnected or six hours pass, only the comment is dropped and the target is published with `comment_failed`. YouTube turns comments off on videos made for kids, so that combination is rejected before scheduling.

| Network | Comment limit | Permission to add before setting `ENGAGEMENT_PROVIDERS` |
| --- | --- | --- |
| Instagram | 2,200 characters | `instagram_manage_comments`, or `instagram_business_manage_comments` with Instagram Login |
| Facebook Pages | 8,000 characters | `pages_manage_engagement` and `pages_read_user_content` |
| YouTube | 10,000 characters | `youtube.force-ssl`, which also covers native scheduling |
| LinkedIn | 1,250 characters | Included with posting access |
| TikTok | Not available in its API | |

Leave a network out of `ENGAGEMENT_PROVIDERS` until its app offers the permission. With a Meta login configuration, add the permission there too, or Meta omits it. Set the same list on Web and Worker, then reconnect each account. Existing connections keep publishing without comments in the meantime. Until the network is on the list, LoroPost reports `comment_disabled` or `cover_disabled`. Afterwards it reports `comment_permission` or `cover_permission` until the account is reconnected. The policy page should tell people that the app writes comments on their behalf.

### Comments

**Comments** in the dashboard, and `list_comments` for API and MCP clients, use the same permissions to read recent comments on Instagram, Facebook Pages and YouTube. LoroPost asks the network each time and stores nothing. It covers the latest 12 Instagram posts, 15 Page posts or 60 YouTube threads. `reply_to_comment` and `hide_comment` need the `publish` scope. A lost answer returns `reply_unconfirmed`, so check the post before replying again. On YouTube, hiding a comment holds it for review, and each reply or change uses about 50 units of the daily API quota. Meta does not document whether a Page comment is already hidden, so the dashboard offers both actions there. LinkedIn and TikTok comments, private messages and mentions are not available.

The [optional public pages](operator-policies.md) describe comment access for the networks in `ENGAGEMENT_PROVIDERS`. Review that text and change `POLICY_VERSION` when you enable one.

### Covers

YouTube applies custom covers once it finishes processing the video and requires a [verified channel](https://support.google.com/youtube/answer/171664). Facebook accepts a cover for Reels after publication. If the image is refused, three times in the case of YouTube, the target stays published with `thumbnail_failed`. When the first comment fails as well, both are reported as `extras_failed`. TikTok and Instagram can also use a frame of the video through `coverTimeMs`.

## Access that expires

Some connections cannot renew themselves. Instagram Unified Login and most LinkedIn apps grant 60 days, and Google apps in testing grant seven. **Connections** shows the date and offers **Reconnect** ahead of time. Scheduling beyond that date returns `access_expiring`. The schedule is kept, and the post goes out once the account has been reconnected.

## Meta

### Switching a personal Instagram profile

On a self-hosted dashboard, **Connections → Instagram → Connect** or **Add account** asks which profile you have. If your Instagram profile already has a professional dashboard, choose **Professional** to sign in directly. A reconnect skips this question. You can also preview the instructions in step 1 of the setup guide before configuring the server.

For a personal account, choose **Personal** and select **Browser** or **Mobile app**. Check the @username first. Switching a private profile makes it public and accepts pending follow requests. Review them before confirming anything. The browser shortcut opens [Instagram’s setup](https://www.instagram.com/accounts/convert_to_professional_account/) in a separate tab. On mobile, open your Instagram profile menu and find **Account type and tools**. Choose **Switch to professional account**, select a category and either Creator or Business. A Facebook Page is optional. See [Instagram’s instructions](https://help.instagram.com/502981923235522/).

Only Instagram can perform the switch. [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide) does not offer it during authorization. Return to LoroPost once the professional dashboard appears. For an app in testing, check the separate tester invitation for the new profile. Choose **I’ve switched · Connect** to begin authorization, then verify the account and destination brand. The assistant does not collect credentials, detect the switch or authorize accounts automatically.

### Instagram with Unified Login

1. In the Instagram use case, choose the business portfolio that should manage the entire Meta app. Under Permissions and features, add `instagram_basic`, `instagram_content_publish` and `instagram_manage_insights` for standard access.
2. In Facebook Login for Business, create a custom General configuration. Skip extra products. Choose a 60-day system user token, require only Instagram accounts and select only the three permissions above. Check the saved configuration details, including expiration, and confirm the Instagram Login Compatible label. The preset may include messaging and advertising.
3. Keep existing redirects. Add the exact HTTPS `/api/connect/callback/instagram` on your dashboard origin. For one Meta app, set deauthorization and data deletion to `/api/webhooks/facebook`. If Facebook Pages uses a separate Meta app, use `/api/webhooks/instagram` for the Instagram app instead. No message subscriptions are needed.
4. On both Web and Worker, set `INSTAGRAM_CLIENT_ID` and `INSTAGRAM_CLIENT_SECRET` from the Meta app's basic settings, plus `INSTAGRAM_CONFIG_ID` from the configuration. Store the secret privately. Include `instagram` in `LIVE_PROVIDERS` on both services. Keep deliveries paused until a controlled pilot is approved. Changing the login mode or configuration requires reconnecting existing profiles.
5. Invite the exact professional @username as an Instagram Tester under App roles. Sign in to Instagram on the web with that profile. Open [Apps and websites](https://www.instagram.com/accounts/manage_access/) → **Tester invites** even if there is no notification. In Spanish, look for **Invitaciones para evaluadores**. Verify the app name (it may end in `-IG`) before accepting. If it already shows **Autorizado por ti**, continue to the next step.
6. Accepting the tester role only makes the profile eligible. In LoroPost, select the intended brand and choose **Connect** → **Continue with Instagram**. If prompted, select the portfolio that owns the account. Share only the intended profile. Check the username and brand on return before confirming. Verify the first sync in Analytics without sending a post.

The [Unified Login flow](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started) uses the system user's assigned accounts on Facebook Graph. LoroPost limits access to 60 days or the shorter lifetime returned by Meta. Reconnect before expiry. Automatic business token renewal would require additional portfolio permissions. Disconnecting locally removes synced data and credentials. Remove the business integration at Meta to revoke its access there.

### Facebook Pages with Facebook Login for Business

1. Open the Pages use case in the Meta app. Under Permissions and features check that `pages_show_list`, `pages_read_engagement`, `pages_manage_posts` and `read_insights` are ready for testing. The Facebook profile needs an app role and [Page access](https://developers.facebook.com/docs/business-management-apis/business-asset-management/guides/pages/) for content creation and [insights](https://developers.facebook.com/docs/graph-api/reference/insights/).
2. In [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/) → Configurations, create a General configuration, skip optional products, select **User access token**, and select only those four permissions. Keep the Instagram configuration separate. This connector lists eligible Pages via the authorizing user and saves a separate encrypted credential for each confirmed Page.
3. Enable client and web OAuth. Register the exact `/api/connect/callback/facebook` URL and preserve any Instagram redirect. Use `/api/webhooks/facebook` for both deauthorization and data deletion. Review the [public policies](operator-policies.md) before requesting access.
4. Set `FACEBOOK_CONFIG_ID` on Web and Worker. For a separate app use its `FACEBOOK_CLIENT_ID` and `FACEBOOK_CLIENT_SECRET`. If both products share the same Meta app with Instagram Unified Login, set `FACEBOOK_USE_INSTAGRAM_APP=true` instead. Keep both distinct configuration IDs, the existing `INSTAGRAM_CLIENT_ID` and sealed `INSTAGRAM_CLIENT_SECRET`, and leave both Facebook credential variables empty. Existing standard Facebook Login installations can omit the configuration ID and use their own app credentials.
5. Add `facebook` to `LIVE_PROVIDERS` on both services and keep deliveries paused during testing. In Connections choose Facebook. In Meta authorize the Pages you want to use, keeping access to the Pages you still need. Revoking the entire business integration at Meta can affect several connections.
6. Back in LoroPost, check the Pages for the destination brand. **Select all new** skips linked Pages. With a search active the bulk action applies only to matching new Pages. Previous selections survive searches. Choose **Review** to see all checked Pages before confirming. You can explicitly renew a Page in this brand and paused Pages stay paused. Pages assigned to another brand are unavailable.
7. Confirm once and check each Page’s sync, profile and permissions. LoroPost saves the selected Pages together. If the selection exceeds your plan limit, choose fewer new Pages and retry before the selection expires. Unchecked Pages keep their current local connections. Disconnecting a Page locally removes its local access.

If a Page is missing from the picker, use **Missing a Facebook Page?** in Connections. Copy the Page ID under About → Page transparency. The profile URL can contain a different number. Sign in with the same Facebook profile, keep the intended selection and check the returned Page and brand before confirming.

LoroPost checks the managed Pages list and respects any explicit task restrictions. For a missing ID it requests a [specific Page token](https://www.postman.com/meta/facebook/http-request/23987686-3140b0f8-248a-4107-87ae-f321759ac3c7) and checks the Page identity again using that token. The [Page field](https://developers.facebook.com/docs/graph-api/reference/page/) `can_post` checks publishing access when the list omits the Page. An explicit denial blocks the connection. Missing confirmation is shown as unverified. An ID alone never authorizes a connection. Meta can [omit Pages linked to a business](https://developers.facebook.com/docs/graph-api/changelog/non-versioned-changes/nvc-2023) depending on the portfolio role and permissions. This lookup requests no additional permissions.

For recent Page posts, LoroPost uses [aggregate Insights](https://developers.facebook.com/docs/graph-api/reference/insights/) for views, reactions and comment activity. This sync reads no individual reactions or comment text. See [Comments](#comments) for the separate page that does. If Insights is unavailable, the dashboard can still show available Page counters, shares and Reels.

### Legacy Instagram Login and Facebook Pages

Leave `INSTAGRAM_CONFIG_ID` empty for existing Instagram Login apps. Use the Instagram product's credentials and its own callback for those apps.

The default Graph version is `v27.0`. Instagram requests `instagram_business_basic`, `instagram_business_content_publish` and `instagram_business_manage_insights`. Facebook requests `pages_show_list`, `pages_manage_posts`, `pages_read_engagement` and `read_insights`. Review the allowed Page tasks. Some analytics can require additional permissions. Configure signed deauthorization and data deletion callbacks at `/api/webhooks/instagram` and `/api/webhooks/facebook`. A successful deletion returns a confirmation code and an opaque status URL, kept for 30 days. Disconnect removes local access. Revoke Meta app access in the relevant account settings if needed.

Check [Instagram publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login/), [Page posts](https://developers.facebook.com/docs/pages-api/posts/), [Meta's Facebook API collection](https://www.postman.com/meta/facebook/documentation/r56bjfd/facebook-api) and [signed requests](https://developers.facebook.com/docs/reference/login/signed-request).

**Connections → Account permissions** shows separate state for publishing, first comments, covers and the complete set of analytics permissions. Facebook checks the user’s granted permissions in addition to the selected Page tasks. Instagram uses permission details returned during token exchange when provided. An omitted list is marked unverified. A requested permission alone is insufficient to enable native scheduling. Some base counters can be available when insights are denied. After a scope change, reconnect the exact account and verify the preview again.

## YouTube

Use **Add account** in the YouTube group to link another channel. LoroPost offers the current privacy policy and terms in place if a signed-in owner has not accepted this version. Google asks which account to use. Check the channel photo and handle on return. Repeat for each channel, including channels managed by the same Google account. In [external Testing](https://support.google.com/cloud/answer/15549945), add each managing Google email under Google Auth Platform → Audience → Test users. These grants expire after seven days. A 403 at Google can indicate a missing test user. Existing links remain in place when you add another channel.

The operator enables YouTube Data API v3 and YouTube Analytics API. The app requests the Google API scopes ending in `youtube.upload`, `youtube.readonly` and `yt-analytics.readonly`. For the optional `YOUTUBE_NATIVE_SCHEDULE=true`, reauthorize with `youtube.force-ssl` for video status updates. Only single-destination public YouTube videos scheduled over 30 minutes ahead with verified [update access](https://developers.google.com/youtube/v3/docs/videos/update) use this option. If native access is missing, scheduling remains local. Preparation starts 15 minutes early. The video is initially private. A remote publication time can still fire while this worker is stopped, access is revoked or the brand is paused. Cancel first and verify on YouTube. Once scheduled remotely, cancellation retains the private uploaded video. Schedule another revision only after the previous schedule is confirmed removed. Other scheduling uses the local queue.

Do not aggregate channels, mix YouTube observations with unrelated services, export restricted metrics or calculate scores from this data. LoroPost isolates channel observations and disables YouTube CSV exports on live accounts. Operators must publish their own compliant privacy policy, provide a link to [Google account permissions](https://security.google.com/settings/security/permissions) and maintain revocation and deletion procedures covering backups.

Review [resumable uploads](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol), [video updates](https://developers.google.com/youtube/v3/docs/videos/update), [channel reports](https://developers.google.com/youtube/analytics/channel_reports), [report permissions](https://developers.google.com/youtube/analytics/reference/reports/query) and [YouTube API policies](https://developers.google.com/youtube/terms/developer-policies).

## TikTok

For each new test profile, open [Manage apps](https://developers.tiktok.com/portal/apps), choose the matching Sandbox and use **Target users → Add account**. Sign in with the intended profile and follow the prompts. Check its username in the list, then return to Connections → TikTok → Add account and authorize the same profile. Existing accounts stay connected. If TikTok shows `non_sandbox_target` on its own page, check the active profile and Sandbox before retrying. [TikTok allows 10 profiles per Sandbox](https://developers.tiktok.com/docs/en/add-a-sandbox) and the list can take up to an hour to update. To onboard accounts outside this list, obtain production approval and use the production app credentials on both services. Keep the inbox delivery mode unless separately authorized for Direct Post.

Use the app's client key as `TIKTOK_CLIENT_ID`. Request `user.info.basic`, `user.info.stats`, `video.list` and either `video.upload` (inbox) or `video.publish` (Direct Post). Configure the signed authorization removal callback at `/api/webhooks/tiktok`. The default inbox workflow only transfers the video. A notification remains an action for the creator.

Use `TIKTOK_MODE=direct` only with an eligible, authorized application. Self-use internal utilities do not satisfy the public Direct Post guidelines. Leave `TIKTOK_AUDITED=false` unless the app has the relevant approval. A flag cannot obtain access. The creator must choose visibility and consent in the dashboard. Agents can prepare drafts and, in inbox mode, schedule a transfer the user has approved. TikTok accepts up to five pending inbox transfers per profile in 24 hours and receives no caption with them. A completion without a public post ID requires review. For owned business accounts check eligibility for the separate [Business Accounts API](https://business-api.tiktok.com/portal/docs/accounts-api-overview/v1.3).

Check [content sharing requirements](https://developers.tiktok.com/doc/content-sharing-guidelines), [file transfer](https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide), [post status](https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status) and [webhook verification](https://developers.tiktok.com/doc/webhooks-verification).

## LinkedIn

Check [LinkedIn's API terms](https://www.linkedin.com/legal/l/api-terms-of-use) and any applicable partner agreement. The standard terms restrict automated posting. A member's consent to share and a successful OAuth connection do not establish permission to schedule posts. Keep LinkedIn out of live delivery until your use case is authorized.

1. Create an app in the [LinkedIn developer portal](https://www.linkedin.com/developers/apps). LinkedIn requires a company Page to associate with it. Add **Share on LinkedIn** and **Sign In with LinkedIn using OpenID Connect**. Both are self-service and cover publishing to the profile of the member who signs in.
2. Under Auth, register the exact `/api/connect/callback/linkedin` URL. Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` on Web and Worker, and add `linkedin` to `LIVE_PROVIDERS` on both.
3. To publish as a Page, request the [Community Management API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview). LinkedIn reviews the request and only accepts registered organizations. Use a separate app if LinkedIn asks for it to be the only product. Once approved, set `LINKEDIN_PAGES=true` on both services and reconnect with a Page administrator.

Access lasts 60 days. LinkedIn only issues refresh tokens to selected partners, so plan to reconnect. Videos are uploaded in parts and posted once LinkedIn finishes processing them. LoroPost accepts one MP4 from 3 seconds to 30 minutes and 500 MB, and text up to 3,000 characters. Hashtags work. Mentions are sent as plain text.

Versioned endpoints expire about a year after release. `LINKEDIN_VERSION` overrides the tested month (`YYYYMM`) without a new build. Check the [migration notes](https://learn.microsoft.com/en-us/linkedin/marketing/integrations/migrations) before changing it.

## Verification before a pilot

For each channel, prepare a private record of the operator, registered callback, test identity, app visibility, granted permissions, privacy and deletion URLs, walkthrough and review status. Test expired grants, a partial denial, quota exhaustion and a deliberately interrupted upload. Compare three recent posts against the provider UI for the same reporting days. A failed comparison or missing permission keeps that channel outside the cutover.
