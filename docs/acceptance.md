# Release checks

All ordinary tests use a local, simulated workspace. A successful response to an upload, a scheduled remote post and an inbox draft each fall short of publication. A provider must return a verifiable post identifier after confirming publication.

1. From empty volumes, create the owner and a fictional brand. Upload a short MP4 once using the private S3 signing flow. Verify its contents in the worker.
2. Connect two simulated destinations. Create a draft with an MCP client and approve the exact revision and time. Replay the request with its original key. Expect the same operation. Reject the same key with changed input.
3. Read the web calendar. Exit and restart the worker before the deadline. Deliver to one account and fail once on the other. The first receipt stays intact while the second account alone is retried. Check API, UI and MCP results.
4. Reject stale approvals, foreign brands, revoked keys, the wrong audience and untrusted input. Verify cancellation, timezone folds and gaps, lost replies and duplicate worker claims.
5. Exercise two workers under a burst of 1,000 simulated deliveries. Report the observed distribution of start delays and count independent remote receipts. Test restoration with outbound delivery disabled.
6. With a production build, run `pnpm bench:http`. It creates a separate demo installation with 2,000 historical posts and 8,000 historical destinations in addition to the example data. Four clients share one authenticated browser session for 160 requests. Each route is warmed once. Every result is checked. Timings include HTTP, parsing, authorization and database access on loopback. Keep the port free until this finishes.
7. Revoke a machine key between initial authentication and transaction execution. Both new writes and replayed responses must be blocked. Changing a password or authenticator must invalidate the previous browser session.
8. Check that malformed worker switches and lateness settings leave the queue untouched. Verify diagnostics never print secret values. Reject invalid callback registrations, including fragments and non-loopback HTTP.
9. Discover input and output schemas for all 27 public tools. Check serialized and structured results against each other. A read-only client can inspect a draft with misleading instructions in its title but cannot publish it. A stale revision must ask the caller to refresh its preview.
10. At mobile width, hold a media upload and a draft save in progress. Review waits for verified files and shows the saved account variants. Choose the second occurrence of a repeated local time, reopen it, reschedule, cancel and publish a new revision. Check exactly one receipt per destination.
11. Simulate a provider cooldown longer than the initial send window. The worker must stop for review. A new approved retry can reset the window for one destination. Revoke a separate retry key before execution and verify that only its pending destination is cancelled.
12. Restart two hours after an Instagram container was created. Read its status, retain the checkpoint and require review without requesting publication. In a separate case, confirm an already accepted Facebook post after the same delay.
13. Open setup with scripts disabled. The credentials and submit control must be unavailable. With scripts enabled, accepting and withdrawing consent must toggle submission. Verify the setup request uses POST and the address stays free of credentials.

Production verification requires explicitly authorized accounts, provider approvals and a separate pilot.
