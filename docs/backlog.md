# Product backlog

## LoroPost Cloud launch

- [ ] **Recover a forgotten password by email.** Send a short-lived, single-use link to the verified owner address. Record only a digest of the random token, enforce expiration and atomic redemption, and invalidate older links after a successful reset. Keep requests rate-limited with a uniform response for unknown addresses. Retain the existing second factor, revoke old browser sessions and preserve approved deliveries. Test expired links, concurrent use and replay before launch.

This item is deferred. Self-hosted installations currently use the [interactive server command](operations.md#reset-a-forgotten-owner-password).
