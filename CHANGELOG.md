# Changelog

## Unreleased

### Closed Cloud preview

- Separate authorized Cloud deployments from self-hosted installations. Add verified sign-in, paid workspaces, member roles, private storage, operator controls, account exports, withdrawal receipts and workspace closure.
- Gate each network independently. Add manual creator review and verified TikTok transfers, usage reservations, fair dispatch and Stripe Managed Payments integration.
- Add a bilingual public site, [operator guide](docs/cloud.md), [review matrix](docs/cloud-review.md) and [portable migration guide](docs/cloud-migration.md). Public registration, live checkout and provider publication require separate configuration and authorization.

### Licensing

- The platform is now source-available under the [Elastic License 2.0](LICENSE). Self-hosting remains free. Offering a substantial set of LoroPost features to third parties as a hosted or managed service requires separate authorization.
- The standalone SDK retains [Apache-2.0](clients/sdk/LICENSE). Third-party licenses and the terms of [previous versions](https://github.com/loropost/loropost/blob/98cc68ed5a01b54fe6376349d102f26403338be6/LICENSE) remain unchanged.

LoroPost is a development preview. Live provider approval, deployment and cutover are separate checkpoints. See the [verification record](docs/ESTADO.md).

### Publishing and analytics

- Calendar and media searches with filters, blocked delivery reasons per destination, evenly spaced batches and conflict review at confirmation.
- English and Spanish dashboard for multiple brands with a calendar, private media library, per-account variants, saved previews, explicit review and CSV imports.
- Durable PostgreSQL delivery queue with independent targets, revision approvals, request IDs, receipt reconciliation, operator pause, bounded retries and late delivery review.
- Instagram Professional, Facebook Pages, YouTube and TikTok adapters with provider-specific checks. Optional native YouTube scheduling. TikTok defaults to creator inbox transfer and accepts any TikTok upload host.
- Account and post observations with source and date, history, rankings, permission states and restricted exports.
- An analytics overview with views, likes, comments, shares and saves for the posts of a period or for everything gained in it, compared with the period before. It adds bars per day or week by network, one row per channel, the best time to post and top posts with their cover. YouTube stays separate, as its policies require.
- Post history with publication date, link and cover for up to 185 days, including posts created outside LoroPost. A Facebook Reel listed twice is counted once.
- A calendar list grouped by day with a preview that plays the stored video and links to each published post.

- LinkedIn profiles, and administered Pages once LinkedIn approves the app, with text, images, video, covers and Page statistics.
- A first comment shared by all destinations or adapted per account on Instagram, Facebook Pages, YouTube and LinkedIn. Enable it per network with `ENGAGEMENT_PROVIDERS` after adding the permission.
- One shared cover for every network that accepts one, including Facebook Reels, or a chosen frame on Instagram and TikTok. YouTube covers wait for processing.
- YouTube tags, category, language and a choice about notifying subscribers.
- Renewal dates for accounts that must be reconnected by hand, with a warning when a post is scheduled after that date.
- Weekly queues with a time zone, several times a day and an optional random delay. Posts take the next free slot from the composer, API or MCP.
- Repeating posts every one or more weeks, RSS and Atom feeds that create drafts or fill a queue, and colored labels with a calendar filter.
- Alerts in the overview for failed or uncertain deliveries, accounts to reconnect, access about to end and stopped automations. Send them to Slack, Discord or any HTTPS address with a signed request and retries.
- A Comments page for Instagram, Facebook Pages and YouTube to read, answer and hide recent comments without storing them.

### Interfaces and operations

- Sign-in and MCP token limits per visitor address with `CLIENT_IP_HEADER`, so one address cannot lock out the owner.
- English and Spanish [setup guides](docs/providers.md#guided-setup) for Instagram, Facebook Pages, YouTube and TikTok, with saved progress, copyable callbacks, local checks and a live-brand handoff. Access is limited to the self-hosted installation owner. Set `DEPLOYMENT_MODE=cloud` to disable the guides and their server endpoint.
- Light by default, with a persistent dark mode switch beside the language selector across sign-in, brand setup and the dashboard.

- Optional English and Spanish public home with three responsive product previews on a separate hostname. Configure `PUBLIC_SITE_URL` on the existing web service.

- HTTP API, OpenAPI schemas, Streamable HTTP MCP with scoped keys and pre-registered OAuth clients, and an independent JavaScript client with TypeScript declarations.
- One-time owner setup, optional authenticator and recovery codes, browser session management, access audit, encrypted social credentials and rotation.
- Operator telemetry, original-media budgets, content export, deletion ledger, encrypted local snapshots and quarantined restoration.
- Docker Compose startup, two Railway service definitions, isolated integration and browser tests and reproducible load checks.

- API and MCP clients can schedule TikTok inbox transfers, one by one or in a batch, after the user agrees with `creatorMode: "inbox"`. Direct publication still needs the dashboard. Clients no longer see disconnected accounts.
- `preview_post` and scheduling return `warnings` that do not block, such as a paused workspace or an offline worker.

### Reliability and security

- Security review before the public launch. The base image moves to Node.js 24.24.0, which includes five security releases, and the worker to FFmpeg 9.1.
- A browser that has already signed in keeps its own sign-in limit, so other people's attempts cannot lock the owner out.
- API and MCP clients without `publish` must schedule at least five minutes ahead. A feed that fills a queue needs `schedule` to be changed, paused or deleted. Keys limited to some accounts cannot change or delete the queues and labels of the brand. Each key has its own limit for reading comments.
- `list_feeds` returns only the site of a feed to clients that cannot edit it, because a private address can contain a password.
- Refused token requests no longer use up the renewals of a connected assistant.
- The worker opens only H.264, AAC, JPEG and PNG decoders. The unused public image optimizer is closed.
- Disconnecting TikTok renews an expired token first, so the access is really revoked.
- Rejected requests and replay records expire after 90 days. New installations start with a 20 GB cap for media.
- A caption cut in the middle of an emoji no longer stops the analytics of an account, and a listing that never ends stops after 30 pages.
- Instagram connects even when Meta leaves out the system user or the business portfolio, or cannot list the permissions. If a connection fails, the server log names the step without keeping Meta's message.

- Retry a send after a network failure when the provider had not reached a publishing step. Anything that may have been published still waits for reconciliation.
- Save the public link as soon as a post is live. Losing an approval or an account while its first comment is pending no longer leaves the delivery uncertain.
- A database connection closed by the server fails its own transaction instead of stopping the process.

- Filter access history, inspect failed sign-ins and sign out other browser sessions. Reuse of a rotated assistant refresh token revokes the affected grant and stops its pending local work.
- Route jobs to eligible workers. Hold sends with unavailable attachments and isolate unreadable progress or conflicting receipts for review.
- [Interactive server reset](docs/operations.md#reset-a-forgotten-owner-password) for the installation owner's forgotten password. Previous browser sessions close and two-step verification and approved deliveries remain in place.

- Recheck the approved time before continuing an upload or publishing a prepared container. A late restart can still collect a receipt.
- Keep sign-in, setup, theme and language controls disabled until their handlers are ready. Require the exact policy selection before enabling submission and use POST for all HTML forms.

### Installation fixes

- A clean Compose build now exports the worker image once. The migration service uses that same local image.

### Upgrade notes

Run the [upgrade checklist](docs/upgrading.md) before applying changes to an installation. The current schema includes migrations through `020_planning_alerts.sql`. A worker with live integrations requires an explicit `DISABLE_DELIVERIES` value. Use `true` while rehearsing. Review any existing retry and provider reservation before enabling delivery.
