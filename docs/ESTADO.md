# Implementation and verification

Development preview, checked 2026-12-21. The following checks use isolated data and include the two-host website and an interactive administrative password reset on disposable installations. Real social accounts were never used in these checks.

## Local verification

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

## Local load samples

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
pnpm build
pnpm bench:http
pnpm test:browser
pnpm run up
pnpm test:images
```

Open [the local dashboard](http://127.0.0.1:3410) and check [health](http://127.0.0.1:3410/api/health). The optional `pnpm test:codex` check uses a temporary client configuration. Follow the [Railway image verification steps](railway.md#deployment-verification) for the other packaging path.

## External validation still required

The four adapters use controlled provider responses in tests. Registration, real OAuth grants, review outcomes, quotas, live posts and comparisons with native analytics remain unverified. TikTok inbox delivery still requires creator action. Public Direct Post and unattended scheduling have separate conditions. YouTube native scheduling is optional. No public SaaS, hosted template or package-registry release is part of this verification.

See the [Cloud launch backlog](backlog.md) for future account recovery. For the next phase, verify the [provider matrix](providers.md), complete [operator disclosures](operator-policies.md) and run a [controlled account pilot](pilot.md). Keep private credentials, account inventories and test evidence outside the public repository.
