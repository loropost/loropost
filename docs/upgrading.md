# Upgrade an installation

Keep a recoverable copy of the running release and the exact database state. Test an upgrade on a separate installation before switching production.

## Before replacing a release

1. Read the [changelog](../CHANGELOG.md) and compare the old configuration with [the example](../.env.example). Preserve secrets, operator policies and versioned keys. Use the same release for Web and Worker. Never copy a fresh example over an existing `.env`.
2. Record the current revision, active workers, paused accounts, pending deliveries, native schedules, in-flight uploads and unresolved results. Schedule maintenance before any deadlines. Pause new work and verify the pause. Reconcile requests already accepted by providers independently.
3. Stop the web and worker processes while keeping PostgreSQL and object storage available. For the local Compose stack, from a private installation terminal run

```sh
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app stop web worker
```

4. Follow [backup and recovery](operations.md#back-up-a-local-compose-installation). Include the keyring, external deletion records and object-store backup in the recovery plan. Confirm the restore rehearsal. For managed installations, follow the provider's own database and object-store backup procedures as well.

## Apply the selected revision

Use a clean checkout pinned to the reviewed revision. For local Compose, retain the same project name and volumes. Set `DISABLE_DELIVERIES=true` before bringing the application up. Keep public access closed during the upgrade.

```sh
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run up
curl --fail --silent http://127.0.0.1:3410/api/health
```

Docker reuses the FFmpeg layer until the base image in `Dockerfile` changes. To install its latest security fixes between releases, rebuild the worker without the cache and run `pnpm run up` again.

```sh
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app build --no-cache worker
```

The migration service runs before the packaged worker and web server. The migrator takes a PostgreSQL advisory lock, verifies earlier migration digests and applies new files transactionally. A second run with the same files leaves the schema unchanged. If a digest differs, inspect the release history and restore the original migration file. Deliver changes through a new numbered migration. For Railway, follow [the service deployment order](railway.md) and prevent old workers from claiming work during the change.

## Verify and resume

- Check the release, data volumes, access grants, recent drafts, worker heartbeat, per-network capability switches and outstanding provider reservations. Check blocked or late deliveries before releasing them. Old pending retries without a recorded retry author use their original scheduling window.
- Upload a synthetic file in a separate simulated brand. Check the original and preview. Verify a read-only MCP request and confirm the owner can see system health.
- Restore the prior delivery flags only after reconciling all pending work. Recreate containers to apply environment changes. Confirm active worker flags before resuming the workspace. Observe the first scheduled delivery and compare the receipt against its source.
- On failure, stop claims and leave public access closed. Return to the previous code only if its schema compatibility was tested. Otherwise use a verified isolated restore, reapply later erasures and reconcile work that may have completed since the snapshot. Never run two independent copies against the same live accounts.
