# Implementation status

Updated 2026-12-21. Public development log. All example brands and measurements below use simulated destinations.

## Verified locally

- Local bootstrap, PostgreSQL 18, private S3-compatible storage, signed uploads, FFprobe, thumbnails and a persistent worker.
- English and Spanish dashboard with brand isolation, calendar, media, per-account variants, draft revisions, batch preview, delivery attempts, analytics and scoped access.
- Shared REST and Streamable HTTP MCP operations. Browser OAuth authorization-code flow with exact, pre-registered redirect URLs and S256 PKCE. API and MCP keys are separate.
- A clean browser test creates a brand, uploads a video via a signed URL, schedules a post via MCP, checks its calendar entry, restarts the worker, observes one simulated failure, retries it and confirms one receipt per account. The same test checks browser uploads, a second read-only client and an authorization-code replay.
- A local burst with two independent Node processes and four consumers each against PostgreSQL in Docker. The workers handled 498 and 502 simulated deliveries. The run produced 1,000 unique receipts with zero duplicate sends. Median start delay was 1.51 seconds and p95 was 2.38 seconds. This does not measure external provider throughput.

## Reproduce

Follow the [quick start](../README.md). Run `pnpm test`, `pnpm test:integration`, `pnpm bench`, `pnpm build` and `pnpm test:browser`. Browser tests use loopback port 3411. Start the dashboard on port 3410 with `pnpm start` and run `pnpm worker` separately.

## Remaining checks

Provider APIs have local contract tests. Live account authorizations, production metrics comparisons, platform reviews and pilot cutover require separate validation. Keep production credentials and private planning documents out of the source tree.
