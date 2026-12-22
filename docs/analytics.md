# Reading the numbers

## What each view measures

**Overview** counts posts and destination deliveries independently. One post can have both a published delivery and a failed one. Open its details to see each attempt, confirmed receipt, observation date and retrieval time.

**Analytics** opens on all connected channels in the active brand. Pick a platform to narrow the channel list, then select all its channels or an individual account. The same selection applies to both tabs. Sync queues a refresh for the active channels in that selection. Each live YouTube channel has its own report.

**Overview** shows the last observed value for each channel. Choose a channel to see all its available metrics. Choose 7, 30 or 90 days, move by a whole period with the arrows or select a date range of up to 90 days. Explicit ranges include both dates. Relative daily YouTube reports end on the latest completed Pacific day. Other counters use UTC.

Where available, the percentage change compares the last reading with the last one in the preceding period of equal length. A missing or zero baseline has no percentage. Turn on the comparison to see the earlier series in dashed lines. Use the chart legend to hide or restore a series. Move the pointer or use the arrow keys to inspect dates. The list below the chart includes exact readings and retrieval times. A gap indicates missing data. A measured zero stays visible.

**Posts** shows up to 200 recently measured items per channel in the selected window, including posts created outside LoroPost. Search by title or channel, filter by format and sort by an available metric or observation date. Select a row to inspect the post history. Dates describe observations. A lifetime count may include activity before the selected period. Each post contributes only its latest available value for each metric.

For an individual channel, the post summary shows coverage for each counter. Average views uses only posts with a view count. Engagement divides the sum of likes or reactions, comments and shares by the sum of views for posts with all those counters observed on the same day and at least one view. Live YouTube reports show provider readings only.

**Export CSV** downloads account observations on Overview, the filtered post readings on Posts, or the selected post history when inspecting a post. The file includes channel identity, period, time zone, source, remote ID, metric, value, unit and retrieval timestamp. Mixed exports omit live YouTube channels. A YouTube-only live selection has no export. Keep the data private and apply the provider's rules to any downstream use.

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
