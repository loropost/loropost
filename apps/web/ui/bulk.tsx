"use client";
import { useState } from "react";
import { CalendarRange, FileUp } from "lucide-react";
import type { Content, Input } from "@loro/contracts/index";
import { useStudio, api, requestId, useAction, useQuery, Modal, Spinner, NetworkIcon } from "./common";
import { type Timing, TimePicker, initialTime, instant, storedTiming } from "./composer";
import type { ListResponse } from "./home";
import { CsvImport } from "./import";
import { UploadNotice } from "./policy";
import { Agreement } from "./creator";
import { BatchContent } from "./batch-content";
type Result = {
  valid: boolean;
  rows: {
    postId?: string;
    index: number;
    code?: string;
    creatorMode?: "inbox" | "direct";
    valid: boolean;
    conflict?: boolean;
    fields?: { code: string }[];
  }[];
};
type Selection = Record<string, { timing: Timing; revision: number; content: Content }>;
export function Bulk() {
  const [open, setOpen] = useState(false);
  const { t } = useStudio();
  return (
    <>
      <button className="secondary" onClick={() => setOpen(true)}>
        <CalendarRange size={15} />
        {t("bulk")}
      </button>
      {open && <BatchForm close={() => setOpen(false)} />}
    </>
  );
}
const limit = 50;
function BatchForm({ close }: { close: () => void }) {
  const { brand, t, language, refresh, notify } = useStudio();
  const [selection, setSelection] = useState<Selection>({}),
    [preview, setPreview] = useState<{
      result: Result;
      rows: Input<"bulk_schedule">["rows"];
      key: string;
    }>(),
    [offset, setOffset] = useState(0),
    [importing, setImporting] = useState(false),
    [imported, setImported] = useState(0);
  const { data, error } = useQuery<ListResponse>(
    "get_calendar",
    {
      brandId: brand.id,
      state: "draft",
      limit,
      offset,
      order: "recent",
    },
    !importing && !preview,
  );
  const { run, busy } = useAction();
  const [issue, setIssue] = useState("");
  const [spacing, setSpacing] = useState(60);
  const [acceptOverlap, setAcceptOverlap] = useState(false);
  const [consent, setConsent] = useState(false);
  const inbox = preview?.rows.some((row) => row.creatorMode) ?? false;
  const conflicts = preview?.result.rows.some((row) => row.conflict) ?? false;
  const entries = Object.entries(selection);
  function choose(id: string, value?: Selection[string]) {
    const next = { ...selection };
    if (value) next[id] = value;
    else delete next[id];
    setSelection(next);
    setPreview(undefined);
    setIssue("");
  }
  function distribute() {
    try {
      const start = Date.parse(instant(entries[0][1].timing));
      const next = Object.fromEntries(
        entries.map(([id, item], index) => {
          const at = new Date(start + index * spacing * 60000).toISOString();
          return [id, { ...item, timing: storedTiming(at, item.timing.zone) }];
        }),
      );
      setSelection(next);
      setPreview(undefined);
      setIssue("");
    } catch (error) {
      setIssue(t(error instanceof RangeError ? "invalid_time" : (error as Error).message));
    }
  }
  function submit() {
    void run(async () => {
      try {
        setIssue("");
        if (preview?.result.valid) {
          if ((conflicts && !acceptOverlap) || (inbox && !consent)) return;
          await api("bulk_schedule", {
            brandId: brand.id,
            rows: preview.rows,
            requestId: preview.key,
            avoidConflicts: true,
            acceptedConflictIds: preview.result.rows
              .filter((row) => row.conflict)
              .map((row) => preview.rows[row.index].postId),
          });
          notify(t("postScheduled"));
          refresh();
          close();
          return;
        }
        const rows: Input<"bulk_schedule">["rows"] = entries.map(([postId, { timing, revision }]) => ({
          postId,
          revision,
          at: instant(timing),
          timezone: timing.zone,
        }));
        let result = await api<Result>("preview_bulk", { brandId: brand.id, rows });
        // Direct TikTok posts need individual choices. Inbox uploads share one confirmation below.
        const pending = result.rows.filter((row) => row.creatorMode === "inbox");
        if (pending.length) {
          for (const row of pending) rows[row.index].creatorMode = "inbox";
          result = await api<Result>("preview_bulk", { brandId: brand.id, rows });
        }
        setAcceptOverlap(false);
        setConsent(false);
        setPreview({ rows, result, key: requestId() });
      } catch (error) {
        if ((error as Error).message === "slot_conflict") setPreview(undefined);
        setIssue(t((error as Error).message));
      }
    });
  }
  if (importing)
    return (
      <CsvImport
        close={close}
        back={() => setImporting(false)}
        complete={(review, result) => {
          const selected: Selection = {};
          for (const [index, row] of review.rows.entries()) {
            if (row.valid && row.timing && row.warnings.length === 0) {
              const { postId, revision } = result.drafts[index];
              selected[postId] = { timing: row.timing, content: row.content, revision };
            }
          }
          setSelection(selected);
          setImported(result.drafts.length);
          setOffset(0);
          setImporting(false);
          refresh();
        }}
      />
    );
  return (
    <Modal
      title={t("bulk")}
      close={() => {
        if (!busy) close();
      }}
      wide
    >
      <div className="modal-body flow">
        {imported > 0 && (
          <p className="notice" role="status">
            {t("csvImported")} ({imported})
          </p>
        )}
        <p>
          {t(preview ? "batchReview" : "batchHelp")} · {brand.timezone}
        </p>
        {!preview && (
          <div className="toolbar-row">
            {!entries.length ? (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setImported(0);
                  setIssue("");
                  setImporting(true);
                }}
              >
                <FileUp size={16} />
                {t("importCsv")}
              </button>
            ) : (
              <button
                className="text-btn"
                disabled={busy}
                onClick={() => {
                  setSelection({});
                  setIssue("");
                }}
              >
                {t("batchClear")} ({entries.length})
              </button>
            )}
            <div className="row">
              {offset > 0 && (
                <button className="secondary" disabled={busy} onClick={() => setOffset(offset - limit)}>
                  {t("previous")}
                </button>
              )}
              {data?.hasMore && (
                <button className="secondary" disabled={busy} onClick={() => setOffset(offset + limit)}>
                  {t("next")}
                </button>
              )}
            </div>
          </div>
        )}
        {!preview && entries.length > 1 && (
          <div className="batch-spacing">
            <div className="grow">
              <b>{t("spaceDrafts")}</b>
              <small>
                {t("startWith")} · {entries[0][1].timing.value.replace("T", " ")} ·{" "}
                {entries[0][1].timing.zone}
              </small>
            </div>
            <div className="row wrap">
              <select
                aria-label={t("interval")}
                disabled={busy}
                value={spacing}
                onChange={(event) => setSpacing(Number(event.target.value))}
              >
                {[15, 30, 60, 120, 180, 360, 720, 1440].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {new Intl.NumberFormat(language, {
                      style: "unit",
                      unit: minutes >= 60 ? "hour" : "minute",
                      unitDisplay: "long",
                    }).format(minutes >= 60 ? minutes / 60 : minutes)}
                  </option>
                ))}
              </select>
              <button type="button" className="secondary" disabled={busy} onClick={distribute}>
                {t("applyInterval")}
              </button>
            </div>
          </div>
        )}
        {preview ? (
          entries.map(([id, item], index) => {
            const result = preview.result.rows[index];
            return (
              <div key={id} className="delivery batch-item">
                <b dir="auto">{item.content.title || item.content.text || t("posts")}</b>
                <span>
                  {item.timing.value.replace("T", " ")} · {item.timing.zone} · {preview.rows[index].at}
                </span>
                <BatchContent content={item.content} />
                <small className={result.conflict || !result.valid ? "warning" : ""}>
                  {t(result.conflict ? "slotConflict" : result.code || "valid")}
                </small>
                {result.fields?.map((field, index) => (
                  <small key={index} className="warning">
                    {t(field.code)}
                  </small>
                ))}
                {!result.valid && (
                  <button className="text-btn" disabled={busy} onClick={() => choose(id)}>
                    {t("remove")}
                  </button>
                )}
              </div>
            );
          })
        ) : error ? (
          <p className="error">{error}</p>
        ) : !data ? (
          <Spinner />
        ) : !data.items.length ? (
          <p>{t("noDrafts")}</p>
        ) : (
          data.items.map((post) => {
            const item = selection[post.id];
            const content = item?.content ?? post.content;
            return (
              <div className="delivery batch-item" key={post.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!item}
                    disabled={busy || (!item && entries.length >= limit)}
                    onChange={() =>
                      choose(
                        post.id,
                        item
                          ? undefined
                          : {
                              timing: initialTime(brand.timezone),
                              revision: post.revision,
                              content: post.content,
                            },
                      )
                    }
                  />
                  <b className="truncate">{content.title || content.text || t("posts")}</b>
                  <span className="social-stack">
                    {post.targets.slice(0, 4).map((target) => (
                      <NetworkIcon key={target.id} network={target.network} size={20} />
                    ))}
                  </span>
                </label>
                {item && (
                  <>
                    {item.revision !== post.revision && (
                      <small className="warning">{t("stale_revision")}</small>
                    )}
                    <fieldset disabled={busy}>
                      <legend>{item.timing.zone}</legend>
                      <TimePicker
                        timing={item.timing}
                        change={(timing) => choose(post.id, { ...item, timing })}
                        compact
                      />
                    </fieldset>
                  </>
                )}
              </div>
            );
          })
        )}
        {issue && (
          <p className="error" role="alert">
            {issue}
          </p>
        )}
        {preview?.result.valid && conflicts && (
          <label className="notice check">
            <input
              type="checkbox"
              disabled={busy}
              checked={acceptOverlap}
              onChange={(event) => setAcceptOverlap(event.target.checked)}
            />
            {t("allowOverlap")}
          </label>
        )}
        {preview?.result.valid && inbox && (
          <div className="choice-stack">
            <Agreement
              branded={entries.some(([, item]) => item.content.targets.some((row) => !!row.branded))}
            />
            <label className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              {t("inboxConsentBatch")}
            </label>
          </div>
        )}
        {preview && <UploadNotice contents={entries.map(([, item]) => item.content)} />}
        <div className="actions batch-actions">
          <button
            className="secondary"
            disabled={busy}
            onClick={
              preview
                ? () => {
                    setPreview(undefined);
                    setIssue("");
                  }
                : close
            }
          >
            {t(preview ? "back" : "cancel")}
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              !entries.length ||
              preview?.result.valid === false ||
              (conflicts && !acceptOverlap) ||
              (preview?.result.valid && inbox && !consent)
            }
            onClick={submit}
          >
            {busy ? <Spinner /> : t(preview?.result.valid ? "confirm" : "review")} ({entries.length})
          </button>
        </div>
      </div>
    </Modal>
  );
}
