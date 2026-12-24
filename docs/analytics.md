# Reading the numbers

## What each view measures

The studio **Overview** counts posts and destination deliveries independently. One post can have both a published delivery and a failed one. Open its details to see each attempt, confirmed receipt, observation date and retrieval time.

**Analytics** opens on all connected channels in the active brand. Pick a platform to narrow the channel list, then select all its channels or an individual account. The same selection applies to its three tabs. Sync queues a refresh for the active channels in that selection.

**Overview** starts with the totals that matter: views, likes, comments, shares and saves, followed by interactions, engagement rate, views per post, number of posts and followers. Select a total to draw it per day or per week, split by network. Below are one row per channel, the best time to post and the top posts with their cover. It includes posts created outside LoroPost.

Choose what the totals count:

- **Posted in these dates** adds the latest known figures of every post published in the period. Recent posts keep growing.
- **Gained in these dates** adds the new views and interactions of all posts, including older ones. It is the difference between consecutive readings, so it starts when LoroPost first measured the channel. YouTube views come from its own daily report.

Percentages compare with the preceding period of equal length. They appear only when both periods are completely known for every channel in the total. Likes include Facebook reactions, and views include LinkedIn impressions. The engagement rate divides likes, comments, shares and saves by views, using only entries that report both.

YouTube figures are never added to those of other networks, as its [developer policies](https://developers.google.com/youtube/terms/developer-policies) require. They have their own line, bar and list, without an engagement rate. Each card names the networks counted in its main figure.

**Best time to post** groups posts by publication time in three-hour blocks of the brand's time zone and compares the median views. It leaves out the last two days and suggests a block only when at least two have three or more posts.

**Channels** shows the last observed value for each channel. Choose a channel to see all its available metrics. Choose 7, 30 or 90 days, move by a whole period with the arrows or select a date range of up to 90 days. Explicit ranges include both dates. Relative daily YouTube reports end on the latest completed Pacific day. Other counters use UTC.

Where available, the percentage change compares the last reading with the last one in the preceding period of equal length. A missing or zero baseline has no percentage. Turn on the comparison to see the earlier series in dashed lines. Use the chart legend to hide or restore a series. Move the pointer or use the arrow keys to inspect dates. The list below the chart includes exact readings and retrieval times. A gap indicates missing data. A measured zero stays visible.

**Posts** lists every post published in the selected dates, with its cover, publication time and latest known counters. Search by title or channel, filter by format and sort by publication date or any available metric. Select a row to see its history and open it on the network.

**Export CSV** downloads one row per post on Overview and Posts, the account observations on Channels, or the selected post history when inspecting a post. Post rows include publication time, network, channel, format, title, link and counters. Observation rows include channel identity, period, time zone, source, remote ID, metric, value, unit and retrieval timestamp. Mixed exports omit live YouTube channels. A YouTube-only live selection has no export. Keep the data private and apply the provider's rules to any downstream use.

## Collection

| Source | Coverage per successful pass |
| --- | --- |
| Instagram | Profile counters and 25 recent media items with their insights |
| Facebook Pages | Page followers, 25 published posts with their insights and 25 recent Reels |
| TikTok | Profile statistics and 20 public videos permitted by the authorized scopes |
| YouTube | Authorized channel, 50 recent uploads, 20 recent and 30 older local receipts in rotation, plus daily channel reports |
| Demo | Fictional account history and receipts in a separate simulated brand |

Once a day the pass continues through older pages until it covers 185 days or 300 posts per channel. Each post keeps its title, publication date, public link and a small re-encoded cover. Up to 80 missing covers are fetched per pass. A complete pass also drops posts that were removed from the network. Facebook lists a Reel both as a Page post and as a video. LoroPost keeps one entry under the video.

Account history starts when observations are available. A connector may return only a subset of metrics. Permission failures and delayed reports are distinct from an observed zero. YouTube counts are never added to those of other providers.

The worker starts a fresh pass about every six hours and requests an earlier pass after publication. Manual refreshes on live accounts are capped at four requests per five minutes and honor the provider cooldown. A pending manual request survives an in-flight refresh. Each collector holds a ten-minute lease tied to one account. Results from a disconnected, replaced, paused or reclaimed connection cannot overwrite a newer sync. Period, account, provider object and metric identify a snapshot. Later corrections update it in place.

## YouTube

The channel report requests the last 90 completed [Pacific reporting days](https://developers.google.com/youtube/analytics/dimensions#day), including daylight saving changes. Daily views, engaged views, estimated minutes watched and average duration come from [channel reports](https://developers.google.com/youtube/analytics/channel_reports). The latest dates can be missing while YouTube prepares reports. Channel and video totals from the Data API are separate observations. Hidden subscriber counts are omitted.

The [YouTube API developer policies](https://developers.google.com/youtube/terms/developer-policies) require operators to manage authorization, data freshness and deletion. The application purges stale YouTube observations, covers and unconfirmed remote receipt identifiers after 29 days. It refreshes the channel name and verifies the channel on every returned video. An older video absent from a successful ID lookup loses its remote reference and associated metrics. A new upload has a one-day grace period. A failed request never counts as proof of deletion. Internal delivery status and user-authored material stay separate. An expired upload reference is flagged for human reconciliation.

Disconnecting removes the profile, observations, provider references and pending transfers from active use. The operator must also handle access outside the app, backups, user requests and any provider work already accepted. See [provider verification](providers.md) and [recovery](operations.md). Keep a private comparison log for at least three recent pieces where available, including the provider, exact metric definition, account, date range, time zone, collection time and observed delay.
