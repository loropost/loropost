# Product backlog

## Priority

The first live posts on YouTube, Instagram and Facebook went out on 24 December 2026, including one scheduled and moved to a new time. These gaps come before anything else in this file.

- [ ] **Turn on first comments** for Instagram, Facebook Pages and YouTube. The code is ready, but the connected accounts have not granted the permission, so a post cannot carry its sources or links in a comment. Add the [permissions](providers.md#first-comments-and-covers) to each provider app and to the Meta login configurations, set `ENGAGEMENT_PROVIDERS` on Web and Worker, review the public policy text, change `POLICY_VERSION` and reconnect each account. Then confirm one real comment on each network.
- [ ] **Turn on covers for Facebook Reels.** They need the same Facebook permissions and the same reconnection. Until then a Reel is published without the chosen cover. Confirm the result on the Page.
- [ ] **Test TikTok with a real video.** Send one to the inbox of a connected account, finish it in the app and record what the creator has to add by hand.

## LoroPost Cloud launch

LoroPost runs today as an installation with a single owner. This list collects what a hosted service open to the public still needs. Nothing here is scheduled, and self-hosted installations do not depend on it. Provider rules were checked on 24 December 2026. Check them again before acting on them.

### Suggested order

1. Finish the [controlled account pilot](pilot.md) on a self-hosted installation, with real posts on each network.
2. Build sign-up, teams and customer isolation. Run a free closed beta with a few people outside the project, within the limits each network sets for unreviewed apps.
3. Request the provider reviews once the beta can be shown. Google and Meta ask for recordings of the working app.
4. Add billing after the beta confirms regular use, then open registration.

### Accounts and teams

- [ ] **Open registration.** Setup creates one user, one workspace and a single `installation` row. Add sign-up with a verified email address, one workspace per customer and protection against automated accounts. Keep the one-time setup code for self-hosted installations.
- [ ] **Send email.** No mail delivery exists yet. Choose a provider, authenticate the sending domain and cover verification, invitations, password recovery, expiring connections and failed posts. Keep it optional for self-hosted installations.
- [ ] **Recover a forgotten password by email.** Send a short-lived, single-use link to the verified owner address. Record only a digest of the random token, enforce expiration and atomic redemption, and invalidate older links after a successful reset. Keep requests rate-limited with a uniform response for unknown addresses. Retain the existing second factor, revoke old browser sessions and preserve approved deliveries. Test expired links, concurrent use and replay before launch. Self-hosted installations currently use the [interactive server command](operations.md#reset-a-forgotten-owner-password).
- [ ] **Invite people to a workspace.** The schema accepts the owner, editor and viewer roles, but only an owner can sign in. Define what each role can do, add invitations and removal, and let one person belong to several workspaces.
- [ ] **Close an account.** Brands can be exported. Add the export and deletion of a whole workspace, covering media, provider access, remote reservations and the retention of backups.

### Isolation and fair use

- [ ] **Test isolation in every operation.** Records carry a workspace ID and some tests already use a second workspace, for example in account lists, filters, imports and access history. Extend this to every API and MCP operation, media links, exports, webhooks, RSS feeds and background jobs. Evaluate PostgreSQL row-level security as a second barrier.
- [ ] **Share the delivery queue fairly.** Workers claim due posts from all workspaces in order of time. Prevent one customer with a large batch from delaying the others and measure the delay per workspace.
- [ ] **Set limits per plan.** `MAX_STORAGE_MB`, `MAX_UPLOAD_MB` and `MAX_PENDING_UPLOADS` apply the same value to every workspace. Add limits for storage, accounts, brands, scheduled posts and API calls that depend on the plan.
- [ ] **Review the shared rate limits.** Sign-in and the exchange of MCP tokens each have one counter for the whole installation, so a burst from one person could block everyone. Count by address and by account as well.
- [ ] **Get an independent security review** before opening registration, including the storage of provider credentials, key rotation and outgoing requests to addresses entered by customers.

### Provider approval

Use separate provider apps and credentials for Cloud. Keep those of existing self-hosted installations unchanged. See the [provider notes](providers.md).

- [ ] **Google and YouTube.** Verify the app. The review of [sensitive scopes](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) usually takes up to 10 days and needs a recording of the full authorization. Until then the app shows a warning and accepts 100 users at most. A project starts with [100 video uploads a day](https://developers.google.com/youtube/data/getting-started) shared by all customers. A higher limit requires a [compliance audit](https://developers.google.com/youtube/data/guides/quota_and_compliance_audits). Check in the [policy history](https://developers.google.com/youtube/terms/revision-history) whether storing analytics history needs its own permission.
- [ ] **Meta.** Complete [Business Verification](https://developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps/) and request [Advanced Access](https://developers.facebook.com/docs/graph-api/overview/access-levels) through App Review for every Instagram and Facebook permission in use, comments included. Test the connection with a business outside the operator's portfolio.
- [ ] **TikTok.** Pass the audit for Direct Post. Without it, direct posts stay private and only five people can post in 24 hours. The [guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines) reject tools limited to the accounts of the operator's own team and ask for a wide audience, so apply with the public service. They also require a preview, explicit consent and a visibility chosen by the creator. Keep inbox delivery available meanwhile.
- [ ] **LinkedIn.** Request the [Community Management API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview) to publish as company Pages. [Only registered organizations](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review) with a verified business email can apply. Access starts in a development tier with limited calls. The standard tier needs a second request with a recording of each use.

### Plans and billing

- [ ] **Define plans** from the cost measured during the beta, including storage, video transfer and support. Avoid promises of unlimited accounts, since provider quotas are shared.
- [ ] **Charge customers.** Add subscriptions, invoices with the applicable taxes, trials, failed payments, plan changes and cancellation. Decide what happens to scheduled posts when a subscription ends and tell people in advance.

### Legal and privacy

Have a professional review these texts before the first external customer. The current [policy pages](operator-policies.md) describe a private installation.

- [ ] **Write the customer terms and privacy policy** for the hosted service, naming the company responsible, every external processor and the retention periods.
- [ ] **Prepare a data processing agreement** and the records required by the GDPR, with a procedure for access, deletion and breach requests.
- [ ] **Publish acceptable use rules** and a way to report abuse.

### Operations

- [ ] **Create a separate Cloud environment** with `DEPLOYMENT_MODE=cloud`, its own database, bucket, encryption keys and domain. Do not convert an existing private installation.
- [ ] **Build an operator dashboard** to find a workspace, see its delivery problems, change its plan and suspend it. Record each access by support staff and never show provider credentials.
- [ ] **Monitor the service from outside** with alerts for downtime, queue delay, failed deliveries and provider quotas, and publish a status page.
- [ ] **Test with realistic load.** Run many workspaces with simulated accounts, increase the number of workers and record the point where deliveries start to run late.
- [ ] **Rehearse recovery** of the database and media with data from several customers, and set the recovery times to promise.
- [ ] **Prepare onboarding and support** with a help center in English and Spanish, a contact channel and a guided first connection that needs no developer console.

### Before opening registration

- [ ] The pilot and the beta finished without duplicate posts, lost schedules or data shown to the wrong customer.
- [ ] Every network offered to customers has its approval, or its limits are explained before connecting.
- [ ] Payments, cancellation, account deletion and recovery were tested from start to finish.
- [ ] The terms, privacy policy and processing agreement are published and accepted at sign-up.
