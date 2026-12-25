# Operating LoroPost

Follow the [upgrade checklist](upgrading.md) when replacing an existing release. Use the [pilot checklist](pilot.md) before transferring responsibility for live schedules.

## Host and runtime

Keep the database and bucket private. The packaged web and worker run as the Node user with a read-only root filesystem in Compose. Only the worker image contains FFmpeg. Use the same release, database, storage configuration, flags and token keyring on both. The bundled Compose stack is for one computer. It gives browsers a loopback address for files and has no HTTPS, so do not open its ports or publish it through a proxy. For a public installation use [Railway](railway.md) or your own HTTPS host, database and bucket. A production installation needs a public HTTPS origin with the exact provider callback URLs, a private database and a bucket with browser access limited to signed requests.

- After installing the locked dependencies, run `pnpm run doctor` to check both services offline, or `pnpm run doctor web` and `pnpm run doctor worker` against their own resolved environments. It lists invalid variable names without values. In the packaged worker use `node --import tsx scripts/doctor.ts worker`. This check does not connect to storage, check credentials or verify external permissions.
- `GET /api/health` checks web configuration, the application schema and database connection. An HTTP 200 response does not imply worker or provider health.
- In **Settings**, check the worker heartbeat, late queue age, workspace pause and credential history. A heartbeat expires after 45 seconds. Each packaged worker also maintains a process-local health file. Alert on missed heartbeats, rising queue delay, errors per provider, pending revocations and failed syncs.
- Reserve a database connection budget for all replicas. `DB_POOL_SIZE` defaults to eight connections per process. Keep worker concurrency below the available connections for claim, heartbeat and media work.
- `MAX_LATE_SECONDS` defaults to 3600. Use a whole number of seconds. Late sends require review. Automatic backoff keeps the original deadline, even when a network asks the worker to wait. An explicit retry starts a new window for the selected failed destinations. A prepared media container or unfinished upload cannot trigger a new transfer or publication after the deadline. Read-only receipt checks continue. An in-flight transfer can still finish, so verify remote state before approving another attempt. Worker startup rejects malformed settings. Boolean switches accept only `true` and `false`. With live providers, explicitly set `DISABLE_DELIVERIES` on every worker, initially to `true`. Keep clocks synchronized. Set `DISABLE_DELIVERIES=true` on every worker for an emergency stop. This stops local claims. In-flight requests, already transferred inbox items and remote schedules require independent checks.
- Uploads go to a private `incoming/` prefix. A signed PUT expires in ten minutes. The worker verifies bytes, hashes the original and writes separate immutable `verified/` objects. Pending reservations default to 24 per workspace. `MAX_UPLOAD_MB` controls the individual file limit. `MAX_STORAGE_MB` caps reserved original bytes per workspace, excluding transient copies and previews. The example files set 20480, which is 20 GB. Raise it to match your bucket, or leave it empty for no cap. Set a bucket budget and keep room for temporary files, backups and egress. The Compose worker has 1152 MiB of temporary space and 1536 MiB of memory. Adjust both before raising upload limits.
- Abandoned uploads expire after one hour. Replayed incoming objects are cleaned after the signing window. Invalid metadata expires after one day. Add a bucket rule for `incoming/` older than two days when supported. Never apply that rule to verified media.
- Sign-in attempts and refused MCP token requests are limited per minute. Set `CLIENT_IP_HEADER` on Web to the header in which your own proxy writes the visitor address, for example `x-real-ip`. Each address then has its own attempts, and a burst from one place cannot lock out the owner. A shared limit ten times higher still protects the server. IPv6 addresses count per /64 network. Only a digest is stored, for a few minutes. Name a header only if the proxy overwrites the value sent by the visitor. Without this setting, everyone shares one counter. A browser that has already signed in keeps its own counter for a year in an encrypted cookie, so even an attempt spread over many addresses cannot lock it out. That cookie never opens a session.
- Change the owner password in **Settings**. Other browser sessions and outstanding OAuth flows are invalidated. Review and revoke API and MCP keys separately. Review pending native YouTube schedules at the provider before changing credentials.

## Read system health

**Settings → System health** requires an owner session. An online worker can still have delivery disabled, or have no support enabled for a specific provider. The workspace summary includes all brands, active workers, revocations awaiting a response, original media sizes and outstanding uploads. Worker flags reflect the latest heartbeat. A pause is a separate control. Check every native reservation at YouTube before an emergency stop or handoff.

The network panels are scoped to the current brand. They show current confirmed failures, items requiring review, overdue work and sync issues. Confirmed deliveries, rate-limit responses and local start delays cover the last 24 hours. Start delay is measured from the selected schedule to the recorded start of the active revision, including time lost before a manual retry. A dash means no sample. P95 measures the 95th percentile of those delays. It excludes native scheduling and does not measure provider processing time.

Set `STORAGE_USD_PER_GB_MONTH` for an optional estimate of the monthly cost of holding the current verified originals, priced per decimal GB. The display also reports reserved capacity in binary units. Account for previews, transient files, snapshots, database volumes, compute and outgoing service traffic separately. Verify actual usage in the hosting dashboard.

### Receive alerts outside the dashboard

The overview lists unread alerts. **Automation → External alerts** also sends them to Slack, Discord or another service. Choose the events, save the address and use **Send test**. Only the owner can manage these destinations. LoroPost encrypts the address and shows only its host. It accepts public HTTPS hosts on port 443, checks the resolved address on every connection and never follows redirects.

A destination that does not answer with a 2xx status gets up to six attempts over about ten hours. Alerts can arrive more than once, so discard repeats by `id`. Pausing a destination drops what was waiting. Alerts are deleted after 90 days.

The JSON format includes the event, account, post and a readable `text`. Check `LoroPost-Signature` before trusting it. The header holds `t`, the time in seconds, and `v1`, the hexadecimal HMAC-SHA256 of `t`, a dot and the raw body, keyed with the secret shown at creation. Reject old times and compare the values in constant time.

Accounts that must be reconnected by hand raise an alert seven days ahead and again on the last day. YouTube warns two days ahead, because access granted in Google's testing mode only lasts seven.

### Resolve blocked deliveries

Open **Blocked deliveries** to show the affected posts. The count is per queued destination, so one post can account for several blocked deliveries. Open the post to check each account. Resume a paused workspace in **Settings** or review the account in **Connections**. If no eligible worker is available, check its heartbeat, delivery setting and support for the brand's mode and network. A worker serving another network leaves the job queued. The original delivery deadline still applies.

An unready attachment stops a new send with `media_not_ready`. If provider progress cannot be read (`checkpoint_unavailable`) or a receipt is already assigned (`receipt_conflict`), inspect the network and existing receipts before taking action. For an uncertain result, preserve the provider evidence and reconcile the destination in the dashboard. Avoid scheduling a replacement until the remote outcome is known.

## Export or erase drafts

An owner can download each brand from **Settings → Brand**. The private NDJSON stream includes the brand, local account IDs and networks, ready asset metadata, current authored content, schedule and delivery states. It excludes credentials, provider IDs, checkpoints, signed links, imported metrics and file bytes. Download original files from the library. Each nonempty line is a JSON object. Require the final `end` record and compare the reported totals before using the export. This is a paged view of current data. Edits during export can change later pages. Use a protected snapshot for recovery.

Only an owner can delete a local draft or a cancelled item. The server checks its current revision and every past delivery. A send attempt, remote evidence or active reservation prevents erasure through this action. Deleting a draft erases its revision history while keeping the media library intact. Remove unused media separately. Audit records and a deletion ledger retain IDs without draft content. Preserve later erasures separately from old archives.

## Review access

Open **API & MCP** in the sidebar to [connect Claude or ChatGPT](mcp.md#connect-claude-or-chatgpt). On upgrades, apply migration `018_mcp_clients.sql` before serving the new dashboard. On Railway, deploy the worker with its migration step first. Assistant grants can renew for up to 30 days. Revocation ends access and renewal immediately.

Use **API & MCP** to inspect the scope, account list, expiration and pending local approvals for each credential. Expired keys remain visible while they have active work. Revoking a key cancels its pending local approvals and the specific retries that key authorized. If separate keys approved the original schedule and a retry, either revocation blocks the retry. A successful delivery to another account is preserved. Look up any in-flight sends or native reservations with the provider before retrying or replacing them. Ending another browser session in **Settings → Sessions** invalidates that browser's future requests. Session sign-out preserves approvals the owner has already given. Change the password and review all grants if access is unexpected.

Use **Settings → Sessions → Sign out other sessions** to keep only the current browser session for this owner in the workspace. Review **Access history** by access type and result. A rejected password or factor for the owner records a failed sign-in without the submitted address, password or code. A normal prompt for the second factor has no failure entry. On HTTP 429, wait for the remaining seconds in `Retry-After` before trying again. See OWASP guidance on [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html#simultaneous-session-logons) and [data to exclude from logs](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude).

## Secure the owner account

1. Open **Settings → Brand → Set up authenticator** and verify your current password. In the next five minutes, scan the QR code with a trusted authenticator app or enter the setup key manually. The server renders the QR code locally. Confirm one six-digit code to enable the factor.
2. Keep the ten recovery codes in a secure place separate from this installation. Each works once alongside your password. Sign in again with a fresh app code to verify enrollment. Your other sessions close when you enable or change the factor.
3. To replace a lost device, sign in with a recovery code. Use another unused recovery code with your password to disable the old authenticator. Enroll the new device immediately. Replace the remaining recovery codes while you still have access to your factor. Enabling or replacing recovery codes does not revoke machine keys. Review those separately.
4. Keep host and phone clocks synchronized. Time-based codes follow [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238) with a 30-second step. Only the current or immediately preceding step can pass and a consumed step cannot be replayed. Password changes in the dashboard also require a fresh code. The enrollment seed stays encrypted with the server keyring. Recovery codes have high entropy and are stored as one-way digests. See [OWASP's MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html) for operational considerations.

An installation backup contains sensitive credentials even if the backup is encrypted. Restoration deliberately clears authenticator enrollment and recovery codes along with sessions. Re-enroll before exposing the recovered application. There is no email or support bypass.

## Reset a forgotten owner password

Use a private, interactive terminal on a trusted host with administrative access to the intended database. Check the target installation first. Anyone with this access can change the owner's password. Turn off terminal recording and screen sharing. Keep passwords out of commands, shell history, chat, logs, environment variables and files.

With dependencies and the correct database configuration on the server, run the following command at the repository root.

```sh
pnpm owner:reset-password
```

For the running Docker Compose installation, use the worker. Keep the terminal attached.

```sh
docker compose -f compose.yaml -f infra/compose-app.yaml --profile app exec worker node --import tsx scripts/owner-reset-password.ts
```

On Railway, confirm the linked project and target environment. Use [Railway SSH](https://docs.railway.com/cli/ssh) with an authorized key to open the deployed worker shell. Substitute your service and environment names.

```sh
railway status
railway ssh --service Worker --environment production
```

Inside that shell, run the command below. The private database URL is already available in the worker.

```sh
cd /app
node --import tsx scripts/owner-reset-password.ts
exit
```

1. Enter a new password twice at the hidden prompts. Use 12–256 characters. The command rejects redirected input, arguments, mismatches and reuse of the current password. Press Ctrl+C at a prompt to cancel. No previous password, email, setup code or provider credential is required.
2. On success, sign in with the existing owner email and the new password. Two-step verification stays enabled if configured. You still need the authenticator or an unused recovery code.
3. Check the activity log for `owner_password_reset`. The transaction changes only the installation owner's password, revokes that owner's web sessions and clears outstanding authorization flows. It creates no session. Existing API and MCP keys, connected accounts, posts, approvals and delivery times remain intact. Review machine keys separately if compromise is suspected.

For a new installation, finish setup with the private one-time code first. Use the reset command on the running installation only. Restoring a backup clears additional data and credentials.

## Rotate credential encryption keys

Keep `TOKEN_KEYS` in a secret manager outside the database. Use independent 32-byte random values encoded as base64url and a unique numeric version for every key.

1. Add the new version to the end of the current list on every instance. Reload all instances so they can decrypt both versions.
2. On every instance, move the new version to the front, for example `2:<new>,1:<old>`. Wait until all old processes have drained.
3. Run `pnpm run rotate` with the same environment, or `node --import tsx scripts/rotate.ts` in a maintenance worker. It rewrites authenticator seeds, social grants, recovery checkpoints and pending revocations in batches. Exit status 2 means old keys are still needed by open flows or locked rows. Repeat after outstanding work finishes.
4. Only retire active access to a previous key when counts are zero and the new deployment is stable. Follow the retention policy for offline backups. Changing an encryption key by itself does not revoke a provider grant.

## Back up a local Compose installation

Install the locked Node dependencies first. Use a protected host and encrypted storage. The following tools are intentionally restricted to the bundled Compose PostgreSQL and S3 endpoints. A managed database or a different bucket needs its own backup procedure. No scheduler is installed.

```sh
pnpm run backup
pnpm run restore:verify .local/backups/snapshot-EXAMPLE
```

Use the directory printed by the first command. The first run creates a private binary recovery key at `.local/recovery.key` unless `BACKUP_KEY_FILE` specifies another location. Keep a separate protected copy of the key off the machine. Keep service secrets and the recovery key separate from the backup. Losing the key means losing access to the snapshot.

The backup exports a repeatable-read [PostgreSQL snapshot](https://www.postgresql.org/docs/18/app-pgdump.html) in custom format. The same snapshot provides the manifest of verified originals and previews. Each archive member is streamed through authenticated encryption with its own nonce. A final authenticated index marks completion. A missing object, byte-count discrepancy or hash mismatch fails the run. Only keep completed snapshots. Protect them as sensitive data, enforce deletion deadlines and expire old backups.

## Restore and rehearse

Only restore archives from your own trusted system. [PostgreSQL restore](https://www.postgresql.org/docs/18/app-pgrestore.html) processes executable database statements. Verify provenance and use an isolated host. Allow disk space for the database archive, one decrypted object, the restored database and its media. Run `restore:verify` regularly. It creates a new database, validates media by reading back new object keys, checks the quarantine state and disposes of the rehearsal copy.

For an actual restoration, use an isolated Compose installation with `LIVE_PROVIDERS` empty, `DISABLE_DELIVERIES=true` and no web or worker processes. Start the private services with `pnpm services`. Supply a JSON array of media and post UUIDs erased after the backup, including requests recorded outside the failed installation. The tool also consults the current local database for erased posts and deleted or pending-deletion media.

```sh
pnpm run restore .local/backups/snapshot-EXAMPLE .local/erased-items.json
```

The command creates a new `loropost_recovery_*` database. It never switches or replaces the active one. It pauses workspaces, invalidates approvals, cancels queued deliveries, flags in-flight items as uncertain, revokes sessions and machine keys, pauses repeating posts and feeds, deletes external alert destinations, removes provider credentials and live network observations, clears remote identities and generates a new password file for the existing owner. Authored posts and simulated examples remain unless excluded by the erasure ledger. Verify later takedowns and workspace-level erasure requests independently before allowing access. Native schedules and remote grants survive outside this installation.

1. Check the printed counts. Record the previous connection settings. Point `POSTGRES_DATABASE` and the database name in `DATABASE_URL` at the new database. Keep a fresh token keyring and independent service credentials.
2. Start the local stack with `pnpm run up`. Use the recovery password file to sign in and immediately change the password. Enroll a new authenticator. Recheck account deletions, restored content and the activity log. Remove the temporary password file securely.
3. Reconcile all remote and uncertain deliveries before reauthorizing accounts. Recreate required machine keys with minimal scopes. Only approve reviewed drafts again, one destination at a time. Enable delivery and resume the workspace after a supervised rehearsal.
4. A rollback must also start paused. Do not start a previous database against live credentials while another installation can own the same queue.

For updates, make a verified backup before applying migrations. A migration digest mismatch blocks startup. Never edit an applied migration. Add a forward migration and rehearse recovery from the previous release.
