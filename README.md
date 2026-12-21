# LoroPost

Open-source social media scheduling and analytics for humans and AI agents.

LoroPost is a self-hosted application for Instagram, Facebook Pages, YouTube and TikTok. The goal is to manage multiple brands from a single calendar through the same rules in the web interface, HTTP API and MCP tools.

**Development status** · This first checkpoint contains the database, private media pipeline, authentication primitives, contracts and local infrastructure. It is not a production release. Live providers are disabled by default.

## Develop locally

Use Node.js 24 LTS or newer, pnpm 11.25, Docker Compose, FFmpeg and FFprobe.

```sh
pnpm install --frozen-lockfile
pnpm local
pnpm services
pnpm migrate
pnpm check
pnpm test
pnpm test:integration
```

The local setup command creates new secrets in a private environment file and a one-time owner code under `.local/`. Keep both out of version control. The services bind to loopback. Never point tests at a production database.

See the [acceptance criteria](docs/acceptance.md) and [security policy](SECURITY.md).

## License

The platform is licensed under [AGPL-3.0-only](LICENSE). The LoroPost name does not imply endorsement of third-party installations.
