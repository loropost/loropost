# Review package for LoroPost Cloud

Working copy for the service operator. A configured application, a local test, provider approval and a successful production post are four different milestones. Only mark an item complete with evidence in its environment. Keep real client identifiers, reviewer access, tokens, recordings and submission history outside this repository.

## Before opening any review

- Confirm the operator owns the public site and the application domain. Use the same domains throughout the provider console, consent, browser recording, public information, redirects and media verification. The examples below assume the proposed official hosts. Keep production callbacks inactive until the private service has completed [its cutover](cloud-migration.md#move-an-existing-personal-host).
- Publish a complete, navigable product site with functioning help, product details and direct terms and privacy links in English and Spanish. Replace every prelaunch notice with approved information. Test in a clean browser without signing in. The website is `https://loropost.com/`. The app is `https://app.loropost.com/`. The legal routes are `/terms`, `/privacy`, `/legal`, `/deletion` and `/processing` on the public site.
- Use isolated review credentials, `CLOUD_REGISTRATION=closed` and time-limited review accounts. A new named reviewer gets an empty workspace and does not have to subscribe. Record the start and end time and remove access after review. Keep all other networks and permissions off until their own review. Obtain separate authorization to link accounts, publish, share a recording or submit an application.
- Use permission-specific evidence, reproducible steps and the latest UI. Trace a denial, a cancellation, a disconnected account and a successful flow. Do not send real customer data, private files, keys, session links or authentication codes. Retake a recording if a secret, personal inbox or unrelated profile appears.
- Record the app version, granted scopes, user roles, proof URLs, effective per-app and per-account quotas, listing status and any exclusions in a private release record. Never mark access approved from simulated provider data.

## TikTok Direct Post

Use a distinct Cloud app for the public scheduling service. Never repurpose a personal uploader, a private-brand sandbox or its authorizations. Start with **Web**, **Login Kit**, **Display API** and **Content Posting API** with Direct Post. Request only the scopes shown. Use the LoroPost icon, identical to the product. Confirm the current limits in the [developer portal](https://developers.tiktok.com/portal/apps).

| Field | Intended value |
| --- | --- |
| Display name | LoroPost Cloud |
| Short description | Creators and agencies plan original videos, choose TikTok settings, schedule posts and track performance. |
| Website | `https://loropost.com/` |
| Web redirect | `https://app.loropost.com/api/connect/callback/tiktok` |
| Revocation webhook | `https://app.loropost.com/api/webhooks/tiktok` |
| Terms and privacy | `https://loropost.com/terms` and `https://loropost.com/privacy` |
| Media prefix for the application relay | `https://app.loropost.com/api/transfers/tiktok/` |
| Posting | `TIKTOK_MODE=direct` and `TIKTOK_AUDITED=false` until approval |

### Suggested product explanation

LoroPost Cloud is a web scheduler for independent creators and marketing teams. Each creator authorizes their own TikTok profile and chooses the destination for each original video. A person reviews the actual video and editable caption, checks the creator's current visibility and interaction settings, declares promotional content and expressly approves the transfer and timing. A worker rechecks the creator's settings at the requested time and sends the approved revision. The dashboard follows processing status and identifies posts that need the creator's attention. Creators can disconnect access from Connections and request deletion through the public instructions.

| Requested scope | Purpose and evidence to show in the live demo |
| --- | --- |
| `user.info.basic` | Associate the authorized account with the chosen brand. Show the identity in Connections and the creator's current name in the post editor. |
| `user.info.stats` | Show the connected creator's own profile counts in Analytics. Match a visible count to the authorized test profile. |
| `video.list` | Show the creator's published videos and performance measurements. Use a permitted profile with an existing visible video for this part. |
| `video.publish` | Show Direct Post, explicit choices, approval, transfer at the requested time, status checks and a private receipt. No arbitrary URLs, automated approval or TikTok inbox upload is requested. |

### Verified transfer

1. Verify URL properties for the website, terms, privacy, app and media domains before requesting review. Prefer domain ownership by exact TXT records issued by TikTok. A URL prefix may instead require TikTok's exact signature file. Check [URL properties](https://developers.tiktok.com/docs/en/getting-started-create-an-app) in the intended environment.
2. With Railway storage, ordinary browser uploads still use signed PUT. Set `TIKTOK_PULL_PREFIX` to the verified application path in the table for the relay, on Web and Worker. TikTok gets a short-lived URL for a specific approved target, revision, account and verified MP4. Only GET and HEAD with valid access work, including byte ranges. A redirect to a signed object is unsuitable. Requests stop working when authorization, delivery state or the temporary ticket expires.
3. To bypass application transfer costs, use a separately verified, operator-controlled S3 origin where the signed object URLs themselves have the exact verified origin and path prefix. Test a genuine signature, content length and range request. Do not claim a provider's shared host or rewrite a signed hostname. A mismatch fails closed. Read the [media transfer requirements](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide).
4. Keep credentials server-side. Do not superimpose a product name, watermark, logo, default caption or link on the uploaded video. Do not use the Content Posting API to import arbitrary material from other services. Treat successful private processing without a public identifier as a result to inspect before any retry.

### First review recording

Check the public terms, privacy, help and deletion pages in a separate signed-out session. Start the recording in Connections on the domain entered in the developer portal. Keep the product controls legible, show the creator's actions and cut out credentials, redirects containing codes and unrelated accounts.

For a first submission, TikTok asks for a real sandbox demonstration of the entire flow for every selected product and scope. The portal accepts one to five videos of up to 50 MB each. Check the [app review guidelines](https://developers.tiktok.com/docs/en/app-review-guidelines) and the [Direct Post UX requirements](https://developers.tiktok.com/docs/en/content-sharing-guidelines) before recording.

The following short walkthrough covers authorization, analytics and editing when the creator has permitted a test that stops at a draft. The times are approximate.

| Segment | Demonstration |
| --- | --- |
| 0–9 s | Select TikTok in Connections. Show the sandbox app name and the permissions requested by Login Kit. |
| 9–15 s | Return to the chosen brand, check the creator's identity and confirm the account. |
| 15–25 s | In Analytics, show the profile counts, public videos and performance of one video. Identify the two read scopes behind the data. |
| 25–36 s | Select the destination, write an editable caption and add a short original MP4 to the LoroPost library. |
| 36–44 s | Check the creator's nickname and duration limit. Show that privacy starts blank, select Only me and demonstrate that comments, Duet and Stitch start off. |
| 44–54 s | Show the own-brand label and the restriction on branded content with private visibility. Restore the truthful disclosure and edit the TikTok caption. |
| 54–64 s | Play the entire clip in the preview with the chosen account and caption visible. |
| 64–72 s | Show the required notices, unchecked approval and disabled scheduling action. Verify the unscheduled draft in the calendar. |

Pause a test-only connection after recording to stop recurring metric collection. Keep the recording private. A draft demonstrates the creator controls but leaves delivery under `video.publish` unverified.

### Direct Post evidence

Obtain separate permission from the creator before any transfer, including an Only me post. In an environment that permits the operation, show the final settings, music confirmation, applicable disclosure and explicit approval for that revision. Follow the scheduled delivery through processing to its private result. Reconcile an uncertain result before retrying. Never substitute simulated responses for provider evidence. Test revocation separately with permission and verify that pending transfers stop. Get authorization to share the recording and submit the application.

For a posting audit, supply measured unique daily creators, peak sends, expected growth and original-content sourcing. Do not use a membership forecast as a measured number. Confirm the granted creator cap per app and the effective quota for the connected account. A sandbox authorization alone does not permit public direct posting. Keep `tiktok` out of `CLOUD_PUBLIC_PROVIDERS` until all applicable approvals are active.

## Google sign-in and YouTube

- Use two web clients. The sign-in redirect is `https://app.loropost.com/api/cloud/auth/google`. It requests `openid` and `email` for a verified identity. It authorizes no channel. Request channel access only from Connections using `https://app.loropost.com/api/connect/callback/youtube`.
- Enable the YouTube Data API v3 and YouTube Analytics API in the intended Cloud project. Use `youtube.upload` for approved uploads, `youtube.readonly` to select and reconcile the creator's channel and videos, and `yt-analytics.readonly` for channel reports. Keep native scheduling and comment permissions off unless the broader `youtube.force-ssl` scope has been separately justified and granted.
- Record sign-in and the distinct channel authorization, consent, exact project and product branding, selected channel, disclosure choices, original file, private upload, metrics and disconnection using a designated test user. Confirm the support contact, domain ownership and [API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy). Complete [scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) and any [YouTube audit or quota application](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits) separately. Verify actual upload visibility before promising public delivery. Check test refresh-token expiry.

## Meta

Use two distinct login configurations if sharing an app. Set `FACEBOOK_USE_INSTAGRAM_APP=true` only with the intended pair and no independent Facebook credentials. Configure these exact HTTPS paths on the application origin.

| Flow | Path | Purpose |
| --- | --- | --- |
| Professional Instagram | `/api/connect/callback/instagram` | `instagram_basic` for identity, `instagram_content_publish` for approved content and `instagram_manage_insights` for performance |
| Facebook Pages | `/api/connect/callback/facebook` | `pages_show_list` to select managed Pages, `pages_read_engagement` to read Page content, `pages_manage_posts` for publishing and `read_insights` for performance |
| Shared revocation and deletion | `/api/webhooks/facebook` | Verify signed callbacks and display the returned deletion confirmation status |
| Public deletion instructions | `https://loropost.com/deletion` | Explain disconnecting, closing a workspace and contacting support |

Confirm the actual Instagram login configuration supports the intended professional account flow. Verify granted scopes after exchanging the real code. Demonstrate selection of one asset, a user-approved post, its resulting insights, the repeated Add account path, and removal. Show each permission in action in the [Meta review](https://developers.facebook.com/docs/app-review/submission-guide/). Keep comment scopes off until separately approved. Never use a personal timeline as the Pages test.

## LinkedIn

Choose the organization carefully. LinkedIn [binds the app to its original Page](https://www.linkedin.com/help/linkedin/answer/a549354). Renaming that Page preserves its identity. Moving the app to another Page requires a new application. Keep automated posting off under the [standard terms](https://www.linkedin.com/legal/l/api-terms-of-use). An approved OAuth product alone does not grant scheduling rights. Document the applicable agreement before setting `CLOUD_LINKEDIN_SCHEDULING_APPROVED=true` on Web and Worker.

Use a developer app associated with a verified company Page. Register `https://app.loropost.com/api/connect/callback/linkedin`. Start with OpenID Connect `openid profile` and [Share on LinkedIn](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/share-on-linkedin) for `w_member_social`. Show selection of the member profile and an authorized post. Organization publishing has a separate [Community Management](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) process. Keep `LINKEDIN_PAGES=false` until the required product, partner eligibility, scopes and API version have been verified. Rehearse reconnecting without losing another profile.

## Closing the review

Remove temporary access and test objects, reconcile provider results and check the approval in the provider's console. Record the exact approved scopes and limits. Use production credentials only on their matching hosts, rotate any exposed credentials, reauthorize each real account separately, and enable just the approved network on both services. Follow [the release checks](cloud.md#public-information-and-release).
