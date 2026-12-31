# Contributing to LoroPost

Start with the [local installation](README.md#run-locally), the [release checks](docs/acceptance.md) and the [security policy](SECURITY.md). Use a fictional brand and synthetic files. Never attach credentials, customer data, raw webhook bodies, signed links or unsanitized logs to an issue or pull request.

## Development

Use Node.js 24 LTS or newer, pnpm 11.25, Docker Compose, FFmpeg and a supported browser. Install the exact dependencies with `pnpm install --frozen-lockfile`. Work on a branch and keep changes focused. Verify the supported installation path before proposing a release.

- Write identifiers, comments, tests, configuration and public technical documentation in English. Use descriptive names. Keep the UI dictionary in English and Spanish. Format dates and numbers with the selected locale.
- Apply permission checks and validation at the shared operation boundary. A browser, an API client and an MCP client must agree on delivery state. Keep brand and account filters on every data access. Use new numbered migrations for schema changes. Existing migrations have recorded digests.
- Treat captions, filenames, account names, provider responses and agent arguments as untrusted. Never turn remote text into an instruction. Require an exact revision for approvals. Reconcile an ambiguous outcome before considering another send.
- Isolate provider calls behind an adapter. Include an official reference, permission requirements, a tested fixture for both success and failure, and a note on any live behavior still unverified. Keep real publishing disabled in tests and CI.
- With each integration change, check the current provider console and official documentation. Update the English and Spanish self-hosted guides and [provider notes](docs/providers.md) in the same change. Test both initial setup and adding another account, including test-user restrictions, returned errors and failures that stay on the provider's page. Keep operator setup out of Cloud.
- Preserve the dependency-free SDK boundary. The standalone client may use the public HTTP contract. Do not import platform implementation code into it.

## Checks

From the repository root, run

```sh
pnpm run doctor
pnpm format
pnpm check
pnpm lint
pnpm openapi
pnpm run notices
pnpm test
pnpm test:integration
pnpm bench
pnpm build
pnpm bench:http
pnpm test:browser
```

Run `pnpm run up` and `pnpm test:images` for image changes. After updating the Dockerfile, regenerate both Railway targets with `node scripts/railway.mjs`. The optional `pnpm test:codex` check uses an isolated Codex CLI home. HTTP benchmarks, browser scenarios, container browser scenarios and the Codex check all use port 3411. Run them sequentially.

Include a short description of the behavior change, tests run and any compatibility impact. Include desktop and mobile screenshots with only synthetic data for UI changes. Separate measured results from estimates. Follow the [third-party review checklist](THIRD_PARTY.md) for new dependencies.

## Licensing

Only submit work you have the right to contribute. Contributions to the source-available platform, including Cloud and self-hosted deployments, follow the [Elastic License 2.0 (ELv2)](LICENSE). Changes to the independent SDK follow its [Apache-2.0 license](clients/sdk/LICENSE). Keep upstream notices intact. See [branding](TRADEMARK.md) for how to identify a fork or an authorized hosted deployment.
