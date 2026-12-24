import { parse } from "csv-parse/sync";
import { z } from "zod";
import { content, type Input } from "../contracts/index";
import type { ImportRow, ProposedTime } from "../contracts/import";
import { localTime, resolveLocal, validZone } from "../contracts/time";
import { accountList } from "./queries";
import { checkDate, saveDraft, validate } from "./posts";
import { AppError, ensure } from "./security";

const headers = [
  "title",
  "text",
  "accountIds",
  "mediaIds",
  "publishAt",
  "timezone",
  "privacy",
  "madeForKids",
  "synthetic",
] as const;
type Row = Partial<Record<(typeof headers)[number], string>>;
const split = (value: string) => value.split("|").map((id) => id.trim().toLowerCase());
function optionalFlag(value?: string) {
  if (!value?.trim()) return undefined;
  ensure(["true", "false"].includes(value.trim()), "csv_boolean", 422);
  return value.trim() === "true";
}
function records(csv: string): Row[] {
  ensure(Buffer.byteLength(csv) <= 131072, "csv_size", 413);
  ensure(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(csv) && csv.isWellFormed(),
    "csv_invalid",
    422,
  );
  let rows: string[][];
  try {
    rows = parse(csv, { bom: true, skip_empty_lines: true, max_record_size: 16000, to: 52 });
  } catch {
    throw new AppError("csv_invalid", 422);
  }
  const header = rows.shift()?.map((label) => label.trim());
  ensure(
    header &&
      new Set(header).size === header.length &&
      header.every((label) => headers.some((value) => value === label)) &&
      (header.includes("text") || header.includes("mediaIds")),
    "csv_header",
    422,
  );
  ensure(rows.length >= 1 && rows.length <= 50, "csv_count", 422);
  return rows.map((row) => Object.fromEntries(header.map((label, i) => [label, row[i]])));
}
function proposedTime(row: Row, defaultZone: string): ProposedTime | undefined {
  const value = row.publishAt?.trim();
  const zone = row.timezone?.trim() || defaultZone;
  ensure(validZone(zone), "invalid_timezone", 422);
  if (!value) return;
  const parsed = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::00(?:\.0{1,3})?)?(Z|[+-]\d{2}:\d{2})?$/.exec(
    value,
  );
  ensure(parsed, "invalid_time", 422);
  try {
    // Reject invalid dates even if the native Date parser would normalize them.
    resolveLocal(parsed[1], "UTC");
    if (!parsed[2]) {
      checkDate({ at: resolveLocal(parsed[1], zone) });
      return { value: parsed[1], zone };
    }
    const at = parsed[1] + ":00" + parsed[2];
    checkDate({ at });
    const wall = localTime(at, zone);
    const earlier = resolveLocal(wall, zone, "earlier");
    const later = resolveLocal(wall, zone, "later");
    if (earlier === later) return { value: wall, zone };
    return { value: wall, zone, choice: Date.parse(earlier) === Date.parse(at) ? "earlier" : "later" };
  } catch (error) {
    if (error instanceof Error && ["ambiguous_time", "nonexistent_time"].includes(error.message))
      throw new AppError(error.message, 422);
    throw new AppError("invalid_time", 422);
  }
}

export async function importDrafts(
  context: Parameters<typeof validate>[0],
  input: Input<"preview_import">,
  commit: boolean,
) {
  const source = records(input.csv);
  const { db, actor, brand } = context;
  const networks = new Map(
    (await accountList(db, actor, brand.id)).map((row) => [row.id, row.network]),
  );
  const rows: ImportRow[] = [];
  for (const [index, row] of source.entries()) {
    try {
      const accountIds = row.accountIds?.trim() ? split(row.accountIds) : input.accountIds;
      ensure(
        accountIds.length && accountIds.every((id) => networks.has(id)),
        "invalid_destination",
        422,
      );
      const mediaIds = row.mediaIds?.trim() ? split(row.mediaIds) : [];
      ensure(new Set(mediaIds).size === mediaIds.length, "duplicate_media", 422);
      ensure(row.text?.trim() || mediaIds.length, "empty_post", 422);
      const timing = proposedTime(row, brand.timezone);
      const privacy = row.privacy?.trim() || undefined;
      const madeForKids = optionalFlag(row.madeForKids),
        synthetic = optionalFlag(row.synthetic);
      if (privacy || madeForKids !== undefined || synthetic !== undefined) {
        ensure(
          accountIds.some((id) => networks.get(id) === "youtube"),
          "csv_youtube",
          422,
        );
        ensure(!privacy || ["private", "unlisted", "public"].includes(privacy), "invalid_privacy", 422);
      }
      const parsed = content.parse({
        title: row.title,
        text: row.text,
        mediaIds,
        targets: accountIds.map((accountId) =>
          networks.get(accountId) === "youtube"
            ? { accountId, privacy, madeForKids, synthetic }
            : { accountId },
        ),
      });
      const { issues, creatorMode, warnings: advice } = await validate(context, parsed);
      const warnings = new Set([...issues, ...advice].map((item) => item.code));
      if (creatorMode) warnings.add("consent_required");
      rows.push({ index, valid: true, content: parsed, timing, warnings: [...warnings] });
    } catch (error) {
      if (error instanceof AppError || error instanceof z.ZodError) {
        rows.push({ index, valid: false, code: error instanceof AppError ? error.code : "csv_row" });
      } else throw error;
    }
  }
  const valid = rows.every((row) => row.valid);
  if (!commit) return { valid, rows };
  ensure(valid, "csv_errors", 422);
  const drafts = [];
  for (const row of rows) {
    ensure(row.valid, "csv_errors", 422);
    drafts.push(await saveDraft(context, row.content));
  }
  return { drafts };
}
