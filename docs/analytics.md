# Reading the numbers

## What each view measures

**Overview** counts posts and destination deliveries independently. One post can have both a published delivery and a failed one. Open its details to see each attempt, confirmed receipt, observation date and retrieval time.

**Analytics** shows one account at a time. Choose 7, 30 or 90 days. The account and post series use the value observed on each date. A gap means that no observation is available for that date. Zero is a value. Open the list below the chart for exact numbers and the time zone.

The ranking uses the latest available value of the selected metric per post in the chosen period. A current lifetime view count may include activity before that period. It is never the sum of daily snapshots. Selecting one item opens its history. Format filters affect the ranking. The source can include posts created outside LoroPost.

CSV export includes the period, time zone, source, remote ID, metric, value, unit and retrieval timestamp. Live YouTube metrics have no CSV export. Keep the data private and apply the provider's rules to any downstream use.

## Collection

| Source | Coverage per successful pass |
| --- | --- |
| Instagram | Profile counters, up to 25 recent media items and insights for the first 10 when available |
| Facebook Pages | Page followers, up to 25 published posts, view insights for the first 10 and up to 25 recent Reels |
| TikTok | Profile statistics and up to 20 public videos permitted by the authorized scopes |
| YouTube | Authorized channel, up to 25 recent uploads, 20 recent and 30 older local receipts in rotation, plus daily channel reports |
| Demo | Fictional account history and receipts in a separate simulated brand |

This is a bounded recent inventory. Account history starts when observations are available. A connector may return only a subset of metrics. Permission failures and delayed reports are distinct from an observed zero. Counts are never added across providers.

The worker starts a fresh pass about every six hours and requests an earlier pass after publication. Manual refreshes on live accounts are capped at four requests per five minutes and honor the provider cooldown. A pending manual request survives an in-flight refresh. Each collector holds a ten-minute lease tied to one account. Results from a disconnected, replaced, paused or reclaimed connection cannot overwrite a newer sync. Period, account, provider object and metric identify a snapshot. Later corrections update it in place.

## YouTube

The channel report requests the last 90 completed [Pacific reporting days](https://developers.google.com/youtube/analytics/dimensions#day), including daylight saving changes. Daily views, engaged views, estimated minutes watched and average duration come from [channel reports](https://developers.google.com/youtube/analytics/channel_reports). The latest dates can be missing while YouTube prepares reports. Channel and video totals from the Data API are separate observations. Hidden subscriber counts are omitted.

The [YouTube API developer policies](https://developers.google.com/youtube/terms/developer-policies) require operators to manage authorization, data freshness and deletion. The application purges stale YouTube observations and unconfirmed remote receipt identifiers after 29 days. It refreshes the channel name and verifies the channel on every returned video. An older video absent from a successful ID lookup loses its remote reference and associated metrics. A new upload has a one-day grace period. A failed request never counts as proof of deletion. Internal delivery status and user-authored material stay separate. An expired upload reference is flagged for human reconciliation.

Disconnecting removes the profile, observations, provider references and pending transfers from active use. The operator must also handle access outside the app, backups, user requests and any provider work already accepted. See [provider verification](providers.md) and [recovery](operations.md). Keep a private comparison log for at least three recent pieces where available, including the provider, exact metric definition, account, date range, time zone, collection time and observed delay.
