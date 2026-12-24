# Operator policies and account access

Set the following public values on the web service. Use HTTPS pages accessible without signing in to LoroPost. Links with embedded credentials, nonstandard ports or query strings are discarded. Keep secrets and personal information out of all these values.

| Variable | Purpose |
| --- | --- |
| `PRIVACY_URL` | The operator's own privacy policy |
| `TERMS_URL` | The operator's own terms of use |
| `DATA_DELETION_URL` | Public way to request deletion, including requests from people without access to the dashboard |
| `POLICY_VERSION` | Change this identifier whenever the contents of either policy change at the same URLs |
| `YOUTUBE_UPLOAD_NOTICE_EN` and `YOUTUBE_UPLOAD_NOTICE_ES` | Reviewed plain-text YouTube upload notices in each UI language. Limit each to 2,000 characters. |

Owner setup and sign-in show only the configured privacy policy and terms of use. When both are set, the server requires the matching acceptance fingerprint. The live brand's **Connections** page also shows the deletion link and any applicable YouTube and Google links. Include deletion instructions in the public privacy policy so people can reach them without signing in.

After a policy revision, a signed-in owner can review the latest links in **Connections → YouTube**. Both the setup guide and **Add account** require explicit acceptance of that version before continuing. Closing the dialog leaves acceptance unchanged. The server checks again when the owner confirms the selected channel, including when a policy changes during the Google authorization flow.

A policy record contains a local user ID, a fingerprint and the first acceptance time for that version. Keep an independent archive of the pages that each version described. Existing sessions and approved jobs survive changes. When a change needs renewed consent before processing, pause delivery, check remote reservations and revoke access before rollout.

Connecting a new YouTube channel requires current acceptance. Enable the provider in configuration only after reviewing [YouTube's developer policies](https://developers.google.com/youtube/terms/developer-policies) and [API Services Terms, including the upload notice in section 9.1](https://developers.google.com/youtube/terms/api-services-terms-of-service). The built-in summary is for development. Configure the required wording in both languages for your installation, check the device-appropriate links and verify the corresponding confirmation flow in any API or MCP client you provide. Review the [required minimum functionality](https://developers.google.com/youtube/terms/required-minimum-functionality) for your application.

The privacy policy should identify the operator, explain exactly what the installation collects and how it is used, stored, shared, retained, exported and erased. Describe local cookies, third-party access, public posting, authorized agents and any external processors the operator chooses. Include the relevant provider notices and links, including [Google's privacy policy](https://policies.google.com/privacy) and [Google account connections](https://myaccount.google.com/connections). Include the [YouTube terms](https://www.youtube.com/t/terms) in the terms of use and address consent for the actual use case.

Offer an accessible contact method. Verify who controls a deletion request, pause affected work and check native schedules before disconnecting. Remove remaining copies in other systems and arrange deletion or exclusion from backups. Record the request, systems checked, completion time and unresolved provider actions without keeping unnecessary personal data. See [analytics retention](analytics.md) and [backup procedures](operations.md). Test the Meta deletion callback on a designated test user before filing for review.

This is deployment guidance. A source checkout does not establish that a specific installation satisfies the operator's legal or provider obligations.

## Optional pages for a private YouTube installation with TikTok drafts, Instagram and Facebook Pages

For managed Facebook Pages, review the **Facebook Pages** sections in both languages. These describe the list of authorized Pages, publishing permissions, recent content and activity totals, local disconnection and removal in Meta. They assume the operator excludes advertising and messaging access. Set `PUBLIC_FACEBOOK_POLICY=true` on Web and update `POLICY_VERSION`. Verify `#facebook` on both pages and `#deletion` on the privacy page. This setting is independent of Instagram, TikTok and the server credentials.

For professional Instagram accounts managed through [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started), review the optional Instagram sections in both languages. These describe profile access, publishing, statistics and removal. They assume the app excludes advertising, messaging and moderation permissions. Set `PUBLIC_INSTAGRAM_POLICY=true` on Web together with a new `POLICY_VERSION`. The `#instagram` and `#deletion` sections work independently of the TikTok option. Register the same public privacy and terms links in Meta.

Networks listed in `ENGAGEMENT_PROVIDERS` add a paragraph about first comments and the Comments page to these texts, and remove the statement that moderation is excluded. Set the variable on Web, read the result in both languages and update `POLICY_VERSION`.

This template describes a private, self-hosted dashboard on Railway in Europe. The operator must review [both translations](../apps/web/site/policy-copy.ts), their data flows, the public contact address, connected clients, retention, backups and deletion commitments before opting in. Do not enable this template for a service offered to customers. The managed deployment mode never serves it.

Set `DEPLOYMENT_MODE=self-hosted` and [configure a separate public origin](railway.md#optional-public-website) on Web. Only set both `PUBLIC_YOUTUBE_OPERATOR` and `PUBLIC_YOUTUBE_CONTACT` when you intend to publish that name and email address. The pages are then available without authentication at `/privacy` and `/terms` on the public origin. Spanish translations use the `/es` prefix. All four pages appear in the sitemap and the site footer. No dashboard login details or OAuth credentials supply these values.

For a private installation using [TikTok inbox delivery](https://developers.tiktok.com/doc/content-posting-api-get-started-upload-content/), review the TikTok sections in both languages. Set `PUBLIC_TIKTOK_INBOX_POLICY=true` on Web and update `POLICY_VERSION` to include them. They describe the profile, statistics, recent public videos, how to disconnect and how the creator completes a transfer in TikTok. Use the same privacy and terms URLs in TikTok for Developers. The optional sections have a `#tiktok` anchor. Replace this wording before using Direct Post, which follows a different approval and publishing flow.

Check the live pages first. For example, on a public origin of `https://example.org` the links would be `PRIVACY_URL=https://example.org/privacy`, `TERMS_URL=https://example.org/terms` and `DATA_DELETION_URL=https://example.org/privacy#deletion`. Register the same public links in Google Auth Platform. Update `POLICY_VERSION` when the identity, text or data practices change and keep the upload notices up to date. A self-hosted policy page does not authorize an account or enable deliveries.
