# Move an authorized Cloud installation

The portable stack runs the same reviewed Web and Worker images with a one-shot migrator. It accepts PostgreSQL and S3-compatible services independently of the compute host. Start with [the closed Cloud runbook](cloud.md). A new Hetzner host requires explicit provisioning, backups, network policy and monitoring.

## Rehearse without live credentials

Use Docker Compose with support for raw environment files and health check start intervals. Test with locally built images from the same commit.

```sh
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app build web worker
pnpm test:cloud-stack
```

The rehearsal creates a unique Compose project with a private network and two temporary PostgreSQL clusters. It applies the migrations twice and checks the worker heartbeat, closed signup, a Spanish public page and denial of a session endpoint on the public host. It then stops Web and Worker, writes synthetic records and restores a custom-format archive into the second empty cluster. The check compares schema digests, the Cloud marker, erasure records, webhook receipts, usage, publishing attempts and suspended access. A fresh migration provisions new runtime credentials and verifies restricted permissions on both clusters. Cleanup touches only the generated project. Production data and external providers stay outside this test.

Test real storage and external integrations separately. The repository's local recovery commands target the development Compose services only. Use the private migration procedure below for an authorized managed deployment.

## Install on another host

1. Build on a trusted host from a clean Git archive. Pin the reviewed tag, verify the registry or image checksums, and use only the correct architecture. Restrict SSH and administrative control. Expose only the TLS reverse proxy. Keep PostgreSQL, the Docker socket, the worker and all metrics on private networks.
2. Place `web.env`, `worker.env` and `migrate.env` in a private directory outside the checkout, mode 0700, files 0600. Populate from [the inventory](../infra/railway/cloud.variables.example) with *resolved* values. Raw env files contain one unquoted assignment per line. Railway references do not resolve outside Railway. Do not copy production credentials to a test restore. Use the same keyring for an approved move of the same installation. Use a new keyring for every independent installation.
3. For an empty destination, provision a dedicated PostgreSQL cluster of a compatible version and a private S3 bucket. On a replacement host keep registration, deliveries and email disabled. Keep network egress restricted during restoration because worker cleanup and revocation also run independently of delivery. Do not start a runtime against a recovered snapshot before reconciliation.
4. Use this sequence on the target with the reviewed source present. When transporting prebuilt images instead, import the pinned images and skip the build. Keep the environment file directory on the deploying host.

```sh
export LOROPOST_TAG="$(git rev-parse --verify HEAD)"
export LOROPOST_SECRETS=/etc/loropost-cloud
export LOROPOST_PORT=3410
docker compose -f infra/cloud/compose.yaml config --quiet
docker compose -f infra/cloud/compose.yaml build web worker
docker compose -f infra/cloud/compose.yaml run --rm --no-deps migrate
docker compose -f infra/cloud/compose.yaml up --no-build -d --wait web worker
curl --fail --silent http://127.0.0.1:3410/api/health
```

The Web service binds to loopback. Adapt the [reverse proxy example](../infra/cloud/Caddyfile.example). Use the exact hostnames configured on Web. Terminate TLS and overwrite `X-Real-IP` at the trusted edge. The example assumes a direct connection to the proxy. If another proxy is present, explicitly trust only its documented address ranges. Do not log query strings. Recheck host routing, CSP, callbacks and signed CORS from an external browser.

## Rehearse a restore and cut over

- **Inventory.** Record the release SHA, schema digests, key versions, stored bytes, counts of active workspaces, queued targets, live grants, media objects, unsettled Stripe events and provider reservations. Preserve a restricted independent record of post-backup erasure and revocation requests. Confirm the capture time, recovery objective, support owner and rollback window.
- **Copy storage.** First pre-copy immutable originals and previews to an empty private destination. Retain the same object keys and MIME types. With a private rclone profile use `rclone copy source:bucket target:bucket` and verify with `rclone check source:bucket target:bucket --download`. Reconcile deletions and any extra destination objects separately. Keep transfer logs private. ETags alone are unreliable for multipart objects. Account for the cost and time of a full verification.
- **Freeze writes.** Stop new checkouts and enrollment, drain requests, disable delivery, stop all workers and then block writes, including API, webhook and assistant endpoints. Allow signed uploads to expire and reconcile pending provider operations. Maintain provider retry windows and replay signed notifications through their documented methods. Never start the target worker while the old worker is active.
- **Snapshot.** Use provider backups plus an independent encrypted PostgreSQL archive. From a restricted private network, use `pg_dump --format=custom --no-owner --no-acl --file=cloud.dump` against the verified source with a compatible client. Avoid secrets in shell history. Keep plaintext only on an encrypted temporary volume. Store separate copies of the keyring, backup manifest, operation log and object inventory. Finish the storage delta and verify it after the freeze.
- **Restore.** On an empty, isolated database use `pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname=loropost cloud.dump` with the destination owner. Reapply later deletion records before opening access. The `cloud_erased` table inside a snapshot only knows about erasures at its timestamp. Reconcile later closures, canceled renewals, revoked grants and deleted provider content. Expire login and approval challenges, validate the restored keyring, compare inventories, and rerun Migrate to provision the destination roles. Never return a stale workspace to service.
- **Verify.** Compare row counts, media hashes, worker status and the latest delivery receipts. Check actual Stripe subscriptions against local status and match outstanding social operations to remote IDs. Treat an unknown outcome as a manual review item. Do not replay a possibly successful post. Run the signed storage probe for the new origin before permitting uploads.
- **Switch.** Preserve public hostnames whenever possible. Move TLS and traffic gradually, keep the old installation read-only, prove login, subscription controls, exports and manual posting on an authorized workspace, then resume one publishing region. Increase workers only after monitoring database connections, queue age, processor limits and proxy timeouts. Enable registrations last.
- **Rollback.** Pause the target, capture its delta, reconcile any accepted writes or externally successful deliveries, then restore one authoritative database and one active worker pool. Reversing DNS alone can lose receipts or publish twice. Keep original backups until the approved recovery and retention window has elapsed.

## Move an existing personal host

If `app.loropost.com` still serves a personal installation, keep it there during the isolated preview. Reserve `private.loropost.com` for the personal instance and `app.loropost.com` for Cloud. Use a separate preview hostname until ready. Never copy a personal database or OAuth grants into Cloud.

1. Back up the private installation. Prepare DNS and a certificate on its current service. Add the new exact private redirect, revocation and media verification URLs to its own provider applications while retaining a tested rollback path. Update the private bucket's allowed origin and any registered assistant callbacks.
2. Quiesce private authorizations and reconcile pending deliveries. Move the private `APP_URL`, links and origin-specific settings together. Verify the owner can sign in afresh, view all brands and profiles, access media and retain scheduled work. Cookies are host-bound. Verify the original personal provider credentials still identify the intended private applications. Keep the old host available for rollback until these checks pass.
3. Only release the old host after the private verification. Move the application and public site to Cloud with the correct policies, Stripe webhook destination, email, CORS and provider settings. Check the [review matrix](cloud-review.md). Use fresh authorizations for the Cloud apps if the operator chooses to bring their own brands to Cloud. Migrate one brand at a time and retire its old queue before starting the new one. Keep the personal installation and its historical data accessible.
