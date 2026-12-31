# LoroPost

[Website](https://loropost.com/) · [Español](README.es.md) · [Verification](docs/ESTADO.md) · [Changelog](CHANGELOG.md) · [GitHub Actions](https://github.com/loropost/loropost/actions/workflows/ci.yml)

**Source-available social media scheduling and analytics for humans and AI agents.**

[Self-host for free](#run-locally) for yourself or your organization under the [Elastic License 2.0](LICENSE). Offering LoroPost as a SaaS to third parties requires separate permission from the rights holder. [Licensing details](#license).

Plan one post for several accounts, review each version, and see exactly which delivery needs attention. Manage multiple brands through the same publishing rules in the English and Spanish dashboard, the HTTP API and MCP tools.

**Development preview** · The local workflow is functional with simulated Instagram, Facebook, YouTube, TikTok and LinkedIn accounts. Live publication is disabled by default. This is not a production release.

**Cloud preview** · [Closed deployment](docs/cloud.md) · [Provider review checklist](docs/cloud-review.md) · [Migration and recovery](docs/cloud-migration.md). An independent Cloud deployment uses its own database, storage and provider credentials. Keep a personal installation in self-hosted mode.

![LoroPost dashboard with fictional scheduled posts and delivery counts](docs/images/overview.png)

[Dark mode](docs/images/dark.png) · [Setup guide](docs/images/setup-guide.png) · [Sample analytics](docs/images/analytics.png) · [Mobile dashboard](docs/images/mobile.png) · [Railway guide](docs/railway.md) · [Backup and recovery](docs/operations.md)

## Run locally

Install Git, Docker Compose and Node.js 24 LTS or newer. To start a new installation, run

```sh
git clone https://github.com/loropost/loropost.git
cd loropost
node scripts/local.mjs
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app up -d --build --wait
```

Open [the local dashboard](http://127.0.0.1:3410) and create the owner using the one-time code in `.local/setup-code`. Choose a simulated brand. Select **Start with four simulated accounts** for a sample calendar, illustrated media, a recoverable partial failure and 90 days of fictional analytics. Leave it unchecked for an empty brand. Add destinations in **Connections**. Choose **Fail the first attempt** on one to exercise recovery. Keep the environment file, setup code, client keys and signed media URLs private. Enable [two-step verification](docs/operations.md#secure-the-owner-account) in Settings and save the one-time recovery codes separately.

Already cloned the project? Start with `node scripts/local.mjs` in the repository root. The script keeps an existing `.env`. With pnpm 11.25, the equivalent commands are `pnpm local` and `pnpm run up`. Run `pnpm run stop` to stop all four services and retain the volumes. The app binds to loopback. Review the [provider configuration](docs/providers.md) before enabling real accounts.

Use **Calendar → Schedule in bulk** to [import drafts from CSV](docs/import.md), review account-specific content and confirm a batch of up to 50 schedules. Importing a file never schedules it automatically.

## Connect your first account

On a self-hosted installation, sign in as the owner and open **Connections → Start guide** under Instagram, Facebook, YouTube, TikTok or LinkedIn. Follow the links to the developer console, copy the exact redirect URI and permissions, then set the credentials on your server. Return to **Check setup** and authorize the account for a live brand. The [five-step guides](docs/providers.md#guided-setup) remember where you left off for each network. You can explore them from a simulated brand without sending anything.

The dashboard starts in light mode. Use the moon or sun next to the language selector to switch themes. The sign-in page and workspace share this browser preference.

## Plan and monitor posts

Search the **Calendar** by title, caption, channel or account-specific text. Open **Blocked deliveries** to see which accounts need attention and inspect each destination. In **Schedule in bulk**, select drafts, choose the first time and apply a [posting interval](docs/import.md). Review any overlaps before confirming. The **Media library** and attachment picker support filename search, format and status filters, and sorting by date or size.

Open **Automation** to create weekly queues, repeat a post, turn an RSS feed into drafts, manage labels and [send alerts](docs/operations.md#receive-alerts-outside-the-dashboard) to Slack or Discord. **Comments** reads and answers recent comments on Instagram, Facebook Pages and YouTube once you [enable the permission](docs/providers.md#comments).

Use **Settings → Sessions** to sign out other browsers while keeping your current session open. Filter **Access history** by access type and result to investigate failed sign-ins. Manage API and MCP keys separately.

## Operator guides

| Task | Guide |
| --- | --- |
| Filter by platform and channel, compare periods and explore post performance | [Analytics](docs/analytics.md) |
| Check media permissions and provider review requirements | [Social connectors](docs/providers.md) and [operator policies](docs/operator-policies.md) |
| Plan a controlled migration from another scheduler | [Account pilot](docs/pilot.md) |
| Run a local installation or prepare a deployment | [Operations](docs/operations.md), [upgrades](docs/upgrading.md) and [Railway](docs/railway.md) |
| Recover a forgotten owner password | [Interactive server, Docker and Railway commands](docs/operations.md#reset-a-forgotten-owner-password) |
| Serve a public homepage with the existing web service | [Optional public site](docs/railway.md#optional-public-website) |
| Integrate a client | [MCP and Codex](docs/mcp.md), [OpenAPI](docs/openapi.json) and [JavaScript SDK](clients/sdk) |

## Develop

For a host development server, install pnpm 11.25, FFmpeg and FFprobe. The offline `doctor` command checks configuration without connecting to external services. Stop the packaged web and worker first.

```sh
pnpm install --frozen-lockfile
pnpm local
pnpm run doctor
pnpm services
pnpm migrate
pnpm dev
```

In a second terminal run `pnpm worker`. Use `pnpm build` and `pnpm start` to run the optimized web server.

## Use an agent

Open **API & MCP** on a public HTTPS installation. **Connect to Claude** opens a prefilled form. **Connect to ChatGPT** opens the plugin listing configured for this installation. Install it if prompted and select **Connect**. If the operator has no listing, **Set up ChatGPT manually** shows the custom server details. Both assistants use OAuth. Select the brand and approve only the permissions you need. See the [connection guide](docs/mcp.md#connect-claude-or-chatgpt).

For a local client or an integration that needs a specific set of accounts, create a brand-scoped MCP key in **API & MCP**. Start with read-only permissions. Configure a Streamable HTTP client with the installation's `/mcp` endpoint and the key as a bearer token. Follow the [Codex and MCP guide](docs/mcp.md) for a working example. Issue a separate API key to use the [HTTP API](docs/openapi.json) or the [JavaScript and TypeScript client](clients/sdk).

## Verify

The owner recovery tests use Python 3 and a POSIX pseudo-terminal with a disposable local database.

```sh
pnpm check
pnpm lint
pnpm test
pnpm test:integration
pnpm bench
pnpm build
pnpm bench:http
pnpm test:browser
```

The integration suite, load test and browser scenarios each create and dispose of an isolated database against the local demo services. Browser tests require Chrome on macOS or Playwright Chromium elsewhere. Run `pnpm test:images` to repeat them against the locally built containers. Run `pnpm test:codex` with an installed Codex CLI for a separate, local MCP interoperability check. Each uses port 3411. Run them sequentially. See [acceptance criteria](docs/acceptance.md), [implementation status](docs/ESTADO.md) and [security policy](SECURITY.md).

## Contributing

See the [contribution guide](CONTRIBUTING.md), [brand guidelines](TRADEMARK.md) and [third-party notices](THIRD_PARTY.md). Check [operator responsibilities](docs/operator-policies.md) before enabling real authorizations.

## License

The LoroPost platform, including the code for self-hosting and Cloud, is source-available under the [Elastic License 2.0 (ELv2)](LICENSE). Its SPDX identifier is `Elastic-2.0`.

- You may inspect, modify and self-host LoroPost for free for your own or your organization's use, including on rented infrastructure. Infrastructure and network fees may apply.
- You need separate authorization from the rights holder to provide LoroPost to third parties as a hosted or managed service that gives them access to a substantial set of its features or functionality. This includes offering LoroPost as a SaaS, even for free.
- Keep licensing and copyright notices intact, include the license when distributing copies, flag modified copies and respect the license-key protections. See [LICENSE](LICENSE) for the full terms.
- The independent [JavaScript and TypeScript SDK](clients/sdk) remains under [Apache-2.0](clients/sdk/LICENSE). [Third-party components](THIRD_PARTY.md) retain their own licenses. [Brand guidelines](TRADEMARK.md) apply separately.

The change applies from the licensing commit forward. Prior releases and snapshots retain their original terms. See the [previous revision's license](https://github.com/loropost/loropost/blob/98cc68ed5a01b54fe6376349d102f26403338be6/LICENSE) and [v0.1.0 license](https://github.com/loropost/loropost/blob/v0.1.0/LICENSE).
