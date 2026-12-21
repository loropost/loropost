# Move one account at a time

Use this checklist only after the account owner has approved live testing. Choose one person to stop deliveries and another way to reach them during the change. Keep the migration ledger outside the repository. Never copy a provider token, cookie or signed media URL from a former scheduler.

## Inventory and rehearsal

1. Record each brand, network, exact account or channel ID, time zone, required formats, visibility, owner and current scheduling system. Include old drafts, platform-native reservations and items still processing.
2. Use the source system's approved exports. Retain the original media and authorship records where allowed. Link each local media ID to its source checksum in a private ledger. Resolve unavailable files before planning the transfer.
3. Rehearse with synthetic assets in a simulated brand. Use [CSV import](import.md) to create drafts in batches of at most 50. Check destination IDs, variant text, cover, intended local time, UTC instant and daylight saving ambiguity. Do not mix real account data into public demo fixtures.
4. Rehearse [restoration](operations.md#restore-and-rehearse) with delivery disabled. Confirm that restored work is quarantined. Check the owner login, second factor, source revision, uploads, account pause, worker heartbeat and operational alerts.
5. Review [provider access](providers.md), [public policies](operator-policies.md) and [operating costs](railway.md#cost-model). Use the operator's own OAuth registrations and approved test accounts. Start with `DISABLE_DELIVERIES=true` and restrict `LIVE_PROVIDERS` to the integration under test. Review every pending destination before starting a worker with delivery enabled.

## First live test

Begin with one authorized professional Instagram account and one new piece absent from all other queues. Use an account-specific key with read access to verify the result through MCP. Keep publishing approvals with the owner during the pilot.

- Verify the account identity, granted scopes and accessible media. Test one approved immediate delivery, one future delivery, an edit and a cancellation with a separate test draft.
- Check every receipt against the actual platform. Record post identity, time to first attempt, time to confirmed publication, visibility and permanent link when available. A receipt for an uploaded file does not establish publication.
- Compare three recent posts when available in [Analytics](analytics.md) with the provider's own view. Record metric definitions, date boundaries, reporting zone, retrieval times, delays and permission gaps. Repeat the sync twice and check for duplicate records. Keep YouTube observations separate by channel.
- Test authorization loss and reconnection with a designated test account. Inspect remaining remote work before disconnecting. Verify that no other account was paused or reassigned.
- Expand to another account or network only after resolving discrepancies. For YouTube, separately verify a private upload, a public booking, the precise `publishAt` value and cancellation if native scheduling is enabled. For TikTok, record inbox transfer, direct visibility, scheduling permission and analytics separately. An inbox transfer still needs the creator.

## Cutover ledger

Keep one row per **destination**, even for a shared post. Include enough information to check ambiguous outcomes without retaining unnecessary provider data. Apply the relevant erasure policy. A minimal private ledger can use these fields.

```text
brand,network,account,sourceReference,scheduledLocal,timezone,scheduledUtc,systemOfRecord,sourceCancellationVerified,postId,revision,targetId,outcome,verifiedAt
```

Set a precise cutover instant per account. Prefer letting the previous scheduler finish existing work while LoroPost takes new work scheduled after that boundary. For each move, first confirm cancellation in the former scheduler and at any native provider. Then authorize the matching LoroPost revision and verify the schedule. Reconcile daylight saving transitions explicitly. The conflict warning in LoroPost cannot see another scheduler's queue.

## Observation and rollback

Use 14 days as an initial observation period. Review queue age, provider processing time, confirmed failures, ambiguous states, manual transfers and cost daily. A useful initial target is for 95% of ordinary local sends to start within 60 seconds of their scheduled time. Record remote processing and native publication separately. Recheck actual infrastructure and maintenance costs after a week and after a month.

Pause the affected account when a discrepancy appears. A native booking can survive a pause, credential revocation or worker stop. Verify current provider state before resolving a target. Return only future, confirmed unsent work to the previous scheduler. Confirm the local cancellation and the absence of a remote booking before authorizing a replacement.

Finish the pilot only when all required accounts, formats, scheduled delivery modes, MCP access and metrics have been verified. Require zero duplicates, zero unresolved uncertain results, no missing schedules and a successful recovery rehearsal. Document exceptions. Retain the former service for any remaining use cases until its owner explicitly decides to retire it.
