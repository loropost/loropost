import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Temporal } from "@js-temporal/polyfill";
import { closeDb, pool } from "../../packages/db/index";
import { execute } from "../../packages/core/operations";
import { grant, authenticate } from "../../packages/core/security";
import { fixture } from "./fixture";
after(closeDb);

test("CSV import is private, atomic and idempotent and never schedules a delivery", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const other = await fixture();
  t.after(other.dispose);
  const { actor, brandId, workspaceId } = context;
  const facebook = await context.addAccount("success", "facebook");
  const youtube = await context.addAccount("success", "youtube");
  const unauthorized = await other.addAccount("success", "facebook");
  const meta = { brandId, accountIds: [facebook] };
  const sample = await readFile("apps/web/public/loropost.csv", "utf8");
  const template = await execute(actor, "preview_import", { ...meta, csv: sample });
  assert.equal(template.rows[0].content.text, "Hello, world!");
  assert.equal(template.rows[1].content.text, "Line one\nLine two");
  const csv = `\uFEFFtitle,text,accountIds,publishAt,timezone,privacy,madeForKids,synthetic\r\nLoro,"First, draft",,,,,,\r\nTest,"Hello\nworld",${youtube}|${facebook},${new Date(Date.now() + 86400000).toISOString().slice(0, 16)}Z,Europe/Madrid,unlisted,false,true`;
  const preview = await execute(actor, "preview_import", { ...meta, csv });
  assert.equal(preview.valid, true);
  assert.deepEqual(preview.rows[0].content.targets, [{ accountId: facebook }]);
  assert.deepEqual(preview.rows[1].content.targets, [
    { accountId: youtube, privacy: "unlisted", madeForKids: false, synthetic: true },
    { accountId: facebook },
  ]);
  const invalid = csv.replace(youtube, unauthorized);
  const check = await execute(actor, "preview_import", { ...meta, csv: invalid });
  assert.equal(check.valid, false);
  assert.equal(check.rows[1].code, "invalid_destination");
  await assert.rejects(
    execute(actor, "import_drafts", { ...meta, csv: invalid, requestId: randomUUID() }),
    /csv_errors/,
  );
  const drafts = async () => (await execute(actor, "get_calendar", { brandId, state: "draft" })).items;
  assert.equal((await drafts()).length, 0);
  const input = { ...meta, csv, requestId: randomUUID() };
  const [a, b] = await Promise.all([
    execute(actor, "import_drafts", input),
    execute(actor, "import_drafts", input),
  ]);
  assert.deepEqual(a, b);
  assert.equal(a.drafts.length, 2);
  assert.equal((await drafts()).length, 2);
  assert.equal(
    (
      await pool().query("SELECT 1 FROM post_targets WHERE workspace_id=$1 AND state<>'draft'", [
        workspaceId,
      ])
    ).rowCount,
    0,
  );
  assert.equal(
    (await pool().query("SELECT 1 FROM approvals WHERE workspace_id=$1", [workspaceId])).rowCount,
    0,
  );
  await assert.rejects(
    execute(actor, "import_drafts", { ...input, csv: sample }),
    /idempotency_conflict/,
  );
  const client = await grant(pool(), actor, {
    kind: "token",
    audience: "api",
    label: "Importer",
    scopes: ["read", "draft", "publish"],
    brandId,
    seconds: 3600,
  });
  const agent = await authenticate(client.token, "api");
  await assert.rejects(execute(agent, "preview_import", { ...meta, csv }), /forbidden/);
  await assert.rejects(execute(agent, "import_drafts", input), /forbidden/);
});

test("CSV limits, identifiers, per-row failures and ambiguous wall times", async (t) => {
  const context = await fixture();
  t.after(context.dispose);
  const { actor, brandId } = context;
  const account = await context.addAccount("success", "facebook");
  const review = (csv: string) =>
    execute(actor, "preview_import", { brandId, accountIds: [account], csv });
  for (const [csv, code] of [
    ["text,text\nx,x", "csv_header"],
    ["title\nx", "csv_header"],
    ["__proto__,text\nx,x", "csv_header"],
    ["text\nx,y", "csv_invalid"],
    ['text\n"x', "csv_invalid"],
    ["text\nx\0", "csv_invalid"],
    ["text\n", "csv_count"],
    ["text\n" + "x\n".repeat(51), "csv_count"],
    ["text\n" + "ä".repeat(65535), "csv_size"],
  ]) {
    await assert.rejects(review(csv), new RegExp(code));
  }
  assert.equal((await review("text\n" + "x\n".repeat(50))).valid, true);
  for (const [csv, code] of [
    [`text,mediaIds\npost,${randomUUID()}`, "media_not_ready"],
    ["text,mediaIds\npost,https://example.invalid/x", "csv_row"],
    [`text,accountIds\npost,${account}|${account}`, "duplicate_destination"],
    ["text,synthetic\nx,Y", "csv_boolean"],
    ["text,privacy\nx,public", "csv_youtube"],
    ["text,publishAt\nx,2020-03-01T10:00", "invalid_time"],
    ["text,publishAt\nx,2045-03-01T10:00", "invalid_time"],
    ["text,publishAt\nx,2030-01-01T01:02:03Z", "invalid_time"],
    ["text,timezone\nx,Unknown/Zone", "invalid_timezone"],
  ]) {
    const result = await review(csv);
    assert.equal(result.rows[0].code, code);
  }
  const year = Temporal.Now.zonedDateTimeISO("Europe/Madrid").year + 1;
  function lastSunday(month: string) {
    const end = Temporal.PlainDate.from(`${year}-${month}-31`);
    return end.subtract({ days: end.dayOfWeek % 7 }).toString() + "T02:30";
  }
  const skipped = lastSunday("03"),
    fold = lastSunday("10");
  const cutovers = await review(
    `text,publishAt\nspring,${skipped}\nfall,${fold}\nearlier,${fold}+02:00\nlater,${fold}+01:00`,
  );
  assert.equal(cutovers.rows[0].code, "nonexistent_time");
  assert.equal(cutovers.rows[1].code, "ambiguous_time");
  assert.deepEqual(cutovers.rows[2].timing, { value: fold, zone: "Europe/Madrid", choice: "earlier" });
  assert.deepEqual(cutovers.rows[3].timing, { value: fold, zone: "Europe/Madrid", choice: "later" });
});
