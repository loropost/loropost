# Implementation and verification

Development preview. These checks use isolated data and simulated destinations. They make no changes to live social accounts.

## Local prelaunch review on 2027-01-01

The [upgrade notes](cloud.md#upgrade-from-schema-029) cover the proposed migrations 030 through 038. This entry describes local checks with disposable data and controlled provider responses. It does not record a deployment, real charge, live post or provider approval.

- The production build passed 28 browser scenarios. Type checking, formatting, 94 unit tests and 143 integration tests passed. All 143 integration tests also passed with `DB_POOL_SIZE=1`. Tests that simulate another process holding a lock use independent database clients.
- The billing tests cover out-of-order notifications, a lost session response, actual discount on the hosted session, subscription ownership, renewal dates, stale tabs and closure during a pending update. The queue tests cover concurrent approval changes, stale provider responses, independent retries, interrupted TikTok transfers and a lost acknowledgment after publication.
- A populated schema 029 upgraded locally. A separate [Docker rehearsal](cloud-migration.md) ran the restricted roles and restored the database into a second PostgreSQL cluster. The tests exercise per-workspace isolation and retention, including a 5,001-row cleanup and simultaneous changes to a webhook.
- Long maintenance intervals were tested with a simulated clock. Incomplete media and analytics responses leave partial data distinguishable from a successful upload or a complete listing.

## Closed Cloud preview on 2026-12-31

[Cloud](cloud.md) uses a separate database, passwordless sign-in and a closed registration gate. [Review preparation](cloud-review.md) covers the evidence to collect before turning on each network. The [portability rehearsal](cloud-migration.md) exercises the actual images and restores a custom-format archive to a second isolated PostgreSQL cluster.

- TypeScript, formatting, generated contracts, license notices and Dockerfile generation passed. The release rehearsal included 74 unit tests and 96 integration tests. All 27 browser cases ran against the production build and the two Docker images. Repeated migrations, restricted roles, disabled delivery, closed access, host separation and a matching post-restore inventory passed with synthetic data.
- Browser writes are tied to the session that rendered the page. Switching workspace in a different tab prevents a stale page from acting on the new workspace. A member can revoke their own other sessions across workspaces. The storage probe verified direct signed transfers, byte ranges, private access, allowed origins and a stable, uncached copy after a second upload to the original URL.
- The Stripe suite uses the official SDK, signed test events and controlled responses. It covers late events, a lost session response, duplicate subscription prevention, recovery offers, trial limits across UTC month boundaries, inclusive prices and withdrawal receipts. The follow-up run passed 76 unit tests, 99 integration tests and 28 browser tests against the production build. Added cases cover rejecting old webhook signatures, events for a connected account and events in the wrong mode. They also verify portal sessions against the intended customer and exercise a dated cancellation followed by reactivation. Live merchant enrollment and settlement require separate checks.
- The TikTok suite covers manual visibility, commercial disclosures, consent, retry authorization and transfer of the exact approved media. Browser tests use a fictional profile. Only a genuine provider sandbox recording can establish review evidence.
- A local run of `BENCH_CLOUD_BATCH=1000 pnpm bench:cloud` sampled 1,000 simulated deliveries at each scale. With 10,000 active workspaces it measured 321.1/s and a 15 ms p95. With 30,000 active workspaces it measured 321.5/s and a 16 ms p95. Neither sample produced duplicates. The test measures local queue throughput. Actual capacity also depends on concurrent users, media processing and external API limits.
- A separate creator-capacity test used hypothetical limits of 12,500 and 37,500 and calendars of 21,875 and 65,625 bookings. Four writers submitted 48 requests for the remaining 24 slots. Both runs admitted exactly 24 requests, with p95 reservation latency of 95 ms and 279 ms respectively. These figures are local measurements. The operator must obtain the actual cap from TikTok. Integration tests compare the database result with a reference count across 40 calendars including overlapping profiles, boundaries and gaps.
- The separate simulation drained 1,000 targets with 1,000 receipts. A local HTTP test using four concurrent requests over 2,000 historical posts measured 306 requests/s over 160 requests. Recheck resource use and provider quotas on production-like infrastructure before increasing actual enrollment.

## Security review on 2026-12-25

Two separate reviews covered identity and permissions, and the worker, connectors, media, feeds, images and browser code. The [changelog](../CHANGELOG.md) lists the fixes, each checked with simulated accounts and controlled provider responses. None was tested against a live network. TypeScript, formatting, generated OpenAPI, Railway files and license notices passed. `pnpm audit` reported no known vulnerabilities.

| Suite | Passed | Coverage added |
| --- | ---: | --- |
| Unit | 67 | Shortened encryption tags, a listing that never ends, captions cut inside an emoji |
| PostgreSQL and S3 integration | 72 | Sign-in from a known browser under attack, scheduling without permission to publish, brand queues and labels, private feed addresses, comment limits, refused token requests, TikTok revocation, other codecs, expiry of old records |
| Chromium against the production build | 23 | Attributes of the new cookie, closed image optimizer |
| Same scenarios against both Railway Dockerfiles on local Docker | 23 | Node.js 24.24.0 and FFmpeg 9.1 |
| Administrative reset against the worker image | 2 | |

Two local worker processes delivered 1,000 simulated targets with 1,000 receipts and zero duplicate sends.

## Local verification on 2026-12-24

First comments, shared covers, LinkedIn, queues, repeating posts, feeds, labels, alerts and comments were checked with simulated accounts and controlled provider responses. None of them has been tested against a live network. The optimized build, TypeScript, formatting and generated OpenAPI passed.

| Suite | Passed | Coverage added |
| --- | ---: | --- |
| Unit | 56 | Daylight saving in queues, RSS and Atom parsing with hostile input and older encodings, outgoing addresses, webhook signatures, comment routes |
| PostgreSQL and S3 integration | 64 | Free slots after revocation, receipts of public posts whose comment was abandoned, no open transaction while a network answers, a connection closed by the server, one post per repeating date, edits during a feed download, webhook retries, unconfirmed replies, quarantine of automations in a restored copy |
| Chromium against the production build | 23 | Automation and Comments pages on desktop and mobile, a lost queue list and a lost answer when saving a series |

## Local verification on 2026-12-22

The optimized web build, TypeScript, formatting, offline configuration, Railway configuration and notices for 14 packages passed. Regenerating OpenAPI twice produced identical output. The production dependency audit reported no known vulnerabilities during this run.

| Suite | Passed | Coverage added |
| --- | ---: | --- |
| Unit | 34 | Existing provider, time, security and SDK checks |
| PostgreSQL and S3 integration | 51 | Concurrent reservations, batch rollback, account-specific media, isolated recovery, assistant grant revocation, session controls and filtered queries |
| Chromium against the production build | 22 | Search, blocked deliveries, interval scheduling, overlap review, session revocation and access history on local fixtures |

The local Codex CLI discovered nine read-only tools and retrieved only the authorized brand. The worker restart and targeted retry scenario also passed after the per-account media check changed. A missing photo held one destination before its first send while an approved text-only variant completed.

Two local worker processes handled 500 simulated targets each. The run produced **1,000 confirmed targets, 1,000 receipts and zero duplicate sends**. Median delay to first attempt was 0.96 seconds, p95 was 1.51 seconds and the maximum was 1.56 seconds. A separate loopback HTTP run completed 160 requests at four-way concurrency with 2,000 historical posts and 8,000 targets. Throughput was 421 requests per second. These samples exclude real provider latency. Container image checks below belong to the earlier run.

## Previous local verification on 2026-12-21

| Check | Result |
| --- | --- |
| Locked install, TypeScript, formatting, generated OpenAPI and license notices | Passed |
| Configuration, connector, time zone, security and SDK unit tests | 25 passed |
| PostgreSQL and S3 integration suite | 34 passed |
| Browser scenarios against the production build | 11 passed |
| Same scenarios against the Compose images | 11 passed |
| Same scenarios against both Railway Dockerfiles on local Docker | 11 passed |
| Administrative reset checks on each pair of container images | 2 passed per pair |
| Optional Codex CLI 0.178.0 check | Discovered nine read-only tools and retrieved the single authorized brand |
| Production package audit | No known vulnerabilities reported by `pnpm audit --prod --audit-level high` during this check |
| Railway configuration | Both service files passed schema validation. Check the [service settings](railway.md#deployment-settings) when deploying. |

A separate installation from a fresh public checkout exposed a duplicate image export when both the migrator and worker were building the same tag. The corrected Compose configuration builds the worker image once. With fresh image names, credentials, volumes and isolated ports, startup, simulated scheduling and a complete stop and restart passed. Replaying a two-destination schedule produced one calendar record, two distinct receipts and two accepted sends after the restart.

The browser scenarios cover the four localized setup guides, progress after reload, narrow viewports, a live-brand handoff that verifies the locally generated YouTube authorization URL, and server-side exclusion in managed mode. The test stops before visiting Google. They also check the default light appearance on a dark system, keyboard switching and server-rendered theme persistence. The policy test also verifies that credentials remain disabled before scripts load, the form uses POST and withdrawing consent disables submission. Five consecutive local runs of this scenario passed on the optimized server. They cover owner setup, two-step authentication, recovery codes, browser revocation, operator consent, mobile editing and upload safety, a repeated local time, bulk review, CSV import, analytics export, brand switches, the independent SDK and MCP access. The mobile composer test uses simulated destinations. It checks account-specific text and time handling. It does not certify real provider format acceptance.

The MCP scenario uploads a short video, creates and schedules a draft, restarts the worker, then observes one confirmed delivery and one simulated failure. Retrying just the failed account produces two receipts from two accepted sends. The successful account has one attempt and the second has two. Another read-only client cannot issue the publish operation. The server rejects a reused OAuth code.

Setup tests exercise session and owner checks, redaction of provider credentials, stale worker heartbeats, consent and the exclusion of simulated grants. The integration suite also covers concurrent work, interrupted replies, target-level revocation, provider cooldowns, stale revisions, media immutability, encryption-key rotation, restoration with later erasures and scope isolation. An Instagram simulation checks a delayed container after two hours and stops before requesting publication. A separate Facebook simulation confirms a previously submitted post after the same delay. See the [release checks](acceptance.md).

### Load samples from 2026-12-21

Two independent Node processes ran four consumers each against PostgreSQL in Docker. A burst of 250 posts to four simulated destinations yielded 501 and 499 claims. The run produced **1,000 confirmed targets, 1,000 receipts and zero duplicate sends**. Median delay to first attempt was 1.21 seconds, p95 was 1.87 seconds and the maximum was 1.92 seconds. Provider throughput and processing delay are outside this test.

A separate loopback HTTP run used 2,000 historical posts, 8,000 targets, four concurrent clients and 160 authenticated requests. Each route was warmed once. Overall throughput in this run was 419 requests per second.

| Operation | Requests | Median | p95 |
| --- | ---: | ---: | ---: |
| `get_overview` | 40 | 10.33 ms | 14.25 ms |
| `get_calendar` | 40 | 8.51 ms | 12.37 ms |
| `get_analytics` | 40 | 8.44 ms | 13.70 ms |
| `get_top_posts` | 40 | 7.57 ms | 13.13 ms |

Host Node.js was 26.12.1 with pnpm 11.25.0, Docker 28.5.1 and Compose 2.40.3. Packaged services use Node.js 24. Load, storage, network and host resources vary. These numbers describe individual local runs. They do not predict hosted performance or guarantee exactly-once behavior on third-party APIs.

## Reproduce

From the repository root, follow the [local installation](../README.md#run-locally) or [Spanish quick start](../README.es.md). The developer verification commands require the locked dependencies, FFmpeg, Playwright's browser and Python 3 on a POSIX host for the pseudo-terminal checks. Keep the demo settings, empty `LIVE_PROVIDERS` and loopback ports. Browser and HTTP checks use port 3411 sequentially.

```sh
pnpm install --frozen-lockfile
pnpm local
pnpm run doctor
pnpm services
pnpm migrate
pnpm migrate
pnpm check
pnpm lint
node scripts/railway.mjs --check
node scripts/notices.mjs --check
pnpm openapi
git diff --exit-code -- docs/openapi.json
pnpm test
pnpm test:integration
pnpm bench
BENCH_CLOUD_BATCH=1000 pnpm bench:cloud
pnpm build
pnpm bench:http
pnpm test:browser
pnpm run up
pnpm test:images
pnpm test:cloud-stack
```

Open [the local dashboard](http://127.0.0.1:3410) and check [health](http://127.0.0.1:3410/api/health). The optional `pnpm test:codex` check uses a temporary client configuration. Follow the [Railway image verification steps](railway.md#deployment-verification) for the other packaging path.

## External validation still required

The four adapters use controlled provider responses in tests. Registration, real OAuth grants, review outcomes, quotas, live posts and comparisons with native analytics remain unverified. TikTok inbox delivery still requires creator action. Public Direct Post and unattended scheduling have separate conditions. YouTube native scheduling is optional. No public SaaS, hosted template or package-registry release is part of this verification.

Account recovery by email is still pending. For the next phase, verify the [provider matrix](providers.md), complete [operator disclosures](operator-policies.md) and run a [controlled account pilot](pilot.md). Keep private credentials, account inventories and test evidence outside the public repository.
