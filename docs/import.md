# Import and schedule a batch

Open **Calendar → Schedule in bulk → Import CSV** as the owner. [Download the template](../apps/web/public/loropost.csv) or use the link in the dialog. Importing creates ordinary drafts. It never schedules a delivery or approves a revision.

1. Choose a UTF-8, comma-separated file with a header and 1–50 records. The limit is 128 KiB. Quote fields containing a comma, a line break or a double quote. Write two quotes for a literal double quote.
2. Select fallback accounts for rows without explicit destinations. The dialog shows the current brand's account IDs. Open a verified file in **Media** to see its media ID. Use a vertical bar between IDs.
3. Choose **Review file**. Inspect the content for each destination. A red error blocks the entire import. Warnings mark drafts that require edits or a separate consent step. Correct errors in the file and select it again.
4. Choose **Create drafts**. Rows with a valid future date and no warnings are preselected for the next step. Dates are temporary suggestions in this dialog. Closing it leaves the drafts unscheduled.
5. Select any other drafts. To space them evenly, set the first time, choose **Time between posts** and select **Apply interval**. This replaces the selected times in selection order. Each row keeps its own time zone. The interval measures elapsed minutes, so local clocks can jump or repeat at daylight saving transitions.
6. Choose **Review**. Check the content, local time and destinations of each row. Two posts conflict if they share an account and an instant, even with different time zone offsets. Change the times or explicitly accept the highlighted rows. **Confirm** checks again. A new conflict on another row, a stale revision, an invalid time, missing permissions or required creator consent blocks the entire batch.

## Columns

Use the exact case shown. Include `text` or `mediaIds`. Omit unused headers.

| Header | Meaning |
| --- | --- |
| `title` | Optional title, up to 200 characters. Real YouTube uploads have a lower limit. |
| `text` | Caption or body, up to 10,000 characters before network-specific checks. Each row needs text or an existing file. |
| `accountIds` | Up to 32 distinct account UUIDs in this brand. Explicit IDs replace the checked fallback accounts for that row. |
| `mediaIds` | Up to 10 distinct, verified file UUIDs in this brand, in order. External URLs are never fetched. |
| `publishAt` | Future time within five years, to the minute. Use `2030-07-14T16:30` for local time, or include `Z` or a UTC offset to specify an instant. |
| `timezone` | IANA zone such as `Europe/Madrid`. Defaults to the brand time zone. Absolute instants are shown in this zone. An ambiguous local time requires an explicit offset. Nonexistent local times are rejected. |
| `privacy` | YouTube only. Use `private`, `unlisted` or `public`. |
| `madeForKids` | YouTube only. Use `true` or `false` after reviewing the audience. |
| `synthetic` | YouTube only. Use `true` or `false` after reviewing altered or synthetic material. |

For a real TikTok destination, open its saved draft in the individual editor to review current creator controls and consent. The importer does not supply these decisions. Other account-specific text and media overrides can also be edited there.

Each confirmation uses an idempotency key. A network retry in the same form reuses the key. Starting a new import of the same file intentionally creates new drafts. Check the calendar before repeating an interrupted import. Treat all third-party CSV files as untrusted text, especially before opening them in spreadsheet software.
