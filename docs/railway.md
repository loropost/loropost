# Railway installation

The repository includes two service configurations, Dockerfiles and a variable reference example. The configurations have been validated against the Railway schema. Both images have passed browser tests on a local Docker network. A hosted template and a live Railway deployment still require a separate release and production verification.

## Infrastructure

1. Create a Railway project with a PostgreSQL service named `Postgres` and a private storage bucket named `Bucket`. Pick a region close to the application. Review [PostgreSQL](https://docs.railway.com/databases/postgresql) and [bucket credentials](https://docs.railway.com/storage-buckets). Use the private database URL. Avoid a public database port. Use a separate database and bucket per environment.
2. Connect two services to the same repository and commit. Keep the repository root as the build context. Set the **Config file path** for each service as shown below. Never expose the worker or assign it a public domain.
3. Set up a single HTTPS origin for Web. Fill in [the reference variables](../infra/railway/variables.example). Select the actual S3 API bucket name, region and endpoint in **Credentials**. New buckets generally use virtual-hosted URLs. Keep `S3_FORCE_PATH_STYLE=false` for these buckets. Set it to `true` for path-style credentials. Supply the base S3 endpoint without a bucket name or path.
4. Generate secrets for a new installation with `node scripts/railway-secrets.mjs` on a private host. It prints only a path. Copy `TOKEN_KEYS` from the private file to both services via sealed variables. Copy `BOOTSTRAP_HASH` only to Web. Keep the owner code off the hosting platform. Store credentials outside the repository. Never replace the keyring during an upgrade.
5. Use [the offline configuration check](operations.md#host-and-runtime) with resolved service settings in a private environment. The worker runs migrations before deployment. Deploy it first. Keep delivery disabled until the web health check, database and bucket checks pass. Web uses `PORT` and the health endpoint. Verify the heartbeat from the owner dashboard. Neither service should sleep.
6. In the bucket CORS settings, allow only the HTTPS web origin for browser requests. Allow `PUT` with `Content-Type` and allow `GET` and `HEAD` for signed previews and media. Check the browser preflight, upload, download, anonymous access denial and range reads. The browser never receives bucket credentials. If supported, apply a two-day lifecycle rule to `incoming/` only.
7. Create the first owner using the private one-time code. Remove the bootstrap secret after setup. Enable simulated delivery by setting `DISABLE_DELIVERIES=false` on the worker with `LIVE_PROVIDERS` empty. Test a failed delivery, retry and browser upload. Use the [provider checklist](providers.md) before enabling real capabilities.
8. For production, configure operational alerts, backups, a documented retention policy, public privacy and deletion information and each provider's exact callback URLs. Isolate real accounts from demos. Recheck deployment SHA, active callbacks and granted scopes whenever an application changes.

| Service | Config file | Role |
| --- | --- | --- |
| Web | [`/infra/railway/web.json`](../infra/railway/web.json) | Next.js, dashboard, API, MCP, OAuth and webhooks |
| Worker | [`/infra/railway/worker.json`](../infra/railway/worker.json) | Migrations, durable delivery, media verification, cleanup and observations |

Use Railway’s [config-as-code reference](https://docs.railway.com/config-as-code/reference) and [Dockerfile guide](https://docs.railway.com/builds/dockerfiles). The service Dockerfiles are generated from the same source as Compose. Run `node scripts/railway.mjs` after changing the root Dockerfile. The worker has a 130-second drain window. For a service managed by Railway use platform and database backups alongside independent bucket copies. The bundled snapshot tool targets local Compose only.

## Cost model

Reference prices checked on 2026-12-21. [Bucket billing](https://docs.railway.com/storage-buckets/billing) lists USD 0.015 per GB-month. Holding 100 GB for a full month would cost USD 1.50 for object storage alone. Bucket requests and outgoing bucket traffic are free. Outgoing traffic from the worker or web service can be billable, including uploads to the bucket and file transfers to provider APIs.

At the [resource rates](https://docs.railway.com/pricing) consulted, estimate monthly usage in USD as

```text
10 × average RAM in GB
+ 20 × average vCPU
+ 0.15 × volume GB-months
+ 0.05 × outbound service GB
+ 0.015 × bucket GB-months
```

Include PostgreSQL, Web and Worker usage, log retention, backups, staging environments, plan minimums and included credits. The example sets `STORAGE_USD_PER_GB_MONTH=0.015` for the optional original-media estimate in **Settings → System health**. Update the rate if pricing changes. Measure a representative week before sizing. The formula is a planning estimate, not a quoted bill.

Clients upload directly with signed URLs. The default verifier copies the incoming object inside the bucket and reads that private copy before making it available. This avoids uploading the original again. `S3_COPY_ON_VERIFY=false` falls back to uploading the exact verified local file for stores without [CopyObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CopyObject.html). The worker still generates and uploads thumbnails.

Configure the web service's [public policies and notices](operator-policies.md) before enabling real authorizations. These values are public. Keep OAuth client secrets and encryption keys in the relevant services' private variables.

## Deployment verification

```sh
docker build -t loropost-worker:railway-check -f infra/railway/worker.Dockerfile .
docker build -t loropost-web:railway-check -f infra/railway/web.Dockerfile .
TEST_RAILWAY_IMAGES=1 pnpm test:images
```

Run these checks against the local demo services. A passing run exercises the two application images. A hosted rehearsal must still test private DNS, TLS, actual bucket CORS, provider reachability, service limits, restarts and recovery. Create a reusable [Railway template](https://docs.railway.com/templates/create) only from an empty project with all secrets removed and fresh variables for each installer.
