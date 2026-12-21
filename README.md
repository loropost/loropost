# LoroPost

**Open-source social media scheduling and analytics for humans and AI agents.**

Plan one post for several accounts, review each version, and see exactly which delivery needs attention. Manage multiple brands through the same publishing rules in the English and Spanish dashboard, the HTTP API and MCP tools.

**Development preview** · The local workflow is functional with simulated Instagram, Facebook, YouTube and TikTok accounts. Live publication is disabled by default. This is not a production release.

## Run locally

Use Node.js 24 LTS or newer, pnpm 11.25, Docker Compose, FFmpeg and FFprobe.

```sh
pnpm install --frozen-lockfile
pnpm local
pnpm services
pnpm migrate
pnpm build
pnpm start
```

In a second terminal in the same folder, run `pnpm worker`. Open [the local dashboard](http://127.0.0.1:3410), create the owner using the one-time code in `.local/setup-code` and choose a simulated brand. Add destinations in **Connections**. Choose **Fail the first attempt** on one of them to exercise recovery. Keep the environment file, setup code, client keys and signed media URLs private.

Use `pnpm dev` in place of the production server for development. Run `docker compose stop` to stop the database and storage without deleting data.

## Use an agent

Create a brand-scoped MCP key in **Settings → API & MCP access**. Start with read-only permissions. Configure a Streamable HTTP client with the installation's `/mcp` endpoint and the key as a bearer token. Issue a separate API key to use the [HTTP API](docs/openapi.json).

## Verify

```sh
pnpm check
pnpm test
pnpm test:integration
pnpm bench
pnpm test:browser
```

Use dedicated local test services with all real integrations disabled. Browser tests require a production build and Chrome on macOS or Playwright Chromium on other platforms. They create and dispose of an isolated database. See [acceptance criteria](docs/acceptance.md), [implementation status](docs/ESTADO.md) and [security policy](SECURITY.md).

## License

The platform is licensed under [AGPL-3.0-only](LICENSE). The LoroPost name does not imply endorsement of third-party installations.
