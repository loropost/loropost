# Changelog

## Unreleased

LoroPost is a development preview. Live provider approval, deployment and cutover are separate checkpoints. See the [verification record](docs/ESTADO.md).

### Publishing and analytics

- Calendar and media searches with filters, blocked delivery reasons per destination, evenly spaced batches and conflict review at confirmation.
- English and Spanish dashboard for multiple brands with a calendar, private media library, per-account variants, saved previews, explicit review and CSV imports.
- Durable PostgreSQL delivery queue with independent targets, revision approvals, request IDs, receipt reconciliation, operator pause, bounded retries and late delivery review.
- Instagram Professional, Facebook Pages, YouTube and TikTok adapters with provider-specific checks. Optional native YouTube scheduling. TikTok defaults to creator inbox transfer.
- Account and post observations with source and date, history, rankings, permission states and restricted exports.

### Interfaces and operations

- English and Spanish [setup guides](docs/providers.md#guided-setup) for Instagram, Facebook Pages, YouTube and TikTok, with saved progress, copyable callbacks, local checks and a live-brand handoff. Access is limited to the self-hosted installation owner. Set `DEPLOYMENT_MODE=cloud` to disable the guides and their server endpoint.
- Light by default, with a persistent dark mode switch beside the language selector across sign-in, brand setup and the dashboard.

- Optional English and Spanish public home with three responsive product previews on a separate hostname. Configure `PUBLIC_SITE_URL` on the existing web service.

- HTTP API, OpenAPI schemas, Streamable HTTP MCP with scoped keys and pre-registered OAuth clients, and an independent JavaScript client with TypeScript declarations.
- One-time owner setup, optional authenticator and recovery codes, browser session management, access audit, encrypted social credentials and rotation.
- Operator telemetry, original-media budgets, content export, deletion ledger, encrypted local snapshots and quarantined restoration.
- Docker Compose startup, two Railway service definitions, isolated integration and browser tests and reproducible load checks.

### Reliability and security

- Filter access history, inspect failed sign-ins and sign out other browser sessions. Reuse of a rotated assistant refresh token revokes the affected grant and stops its pending local work.
- Route jobs to eligible workers. Hold sends with unavailable attachments and isolate unreadable progress or conflicting receipts for review.
- [Interactive server reset](docs/operations.md#reset-a-forgotten-owner-password) for the installation owner's forgotten password. Previous browser sessions close and two-step verification and approved deliveries remain in place.

- Recheck the approved time before continuing an upload or publishing a prepared container. A late restart can still collect a receipt.
- Keep sign-in, setup, theme and language controls disabled until their handlers are ready. Require the exact policy selection before enabling submission and use POST for all HTML forms.

### Installation fixes

- A clean Compose build now exports the worker image once. The migration service uses that same local image.

### Upgrade notes

Run the [upgrade checklist](docs/upgrading.md) before applying changes to an installation. The current schema includes migrations through `018_mcp_clients.sql`. A worker with live integrations requires an explicit `DISABLE_DELIVERIES` value. Use `true` while rehearsing. Review any existing retry and provider reservation before enabling delivery.
