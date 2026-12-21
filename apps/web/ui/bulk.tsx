"use client";
import { useState } from "react";
import { CalendarRange, FileUp } from "lucide-react";
import type { Content, Input } from "@loro/contracts/index";
import { useStudio, api, requestId, useAction, useQuery, Modal, Spinner, NetworkIcon } from "./common";
import { type Timing, TimePicker, initialTime, instant } from "./composer";
import type { ListResponse } from "./home";
import { CsvImport } from "./import";
import { UploadNotice } from "./policy";
import { BatchContent } from "./batch-content";
type Result = {
  valid: boolean;
  rows: {
    postId?: string;
    index: number;
    code?: string;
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
  const { brand, t, refresh, notify } = useStudio();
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
  const entries = Object.entries(selection);
  function choose(id: string, value?: Selection[string]) {
    const next = { ...selection };
    if (value) next[id] = value;
    else delete next[id];
    setSelection(next);
    setPreview(undefined);
    setIssue("");
  }
  function submit() {
    void run(async () => {
      try {
        setIssue("");
        if (preview?.result.valid) {
          await api("bulk_schedule", { brandId: brand.id, rows: preview.rows, requestId: preview.key });
          notify(t("postScheduled"));
          refresh();
          close();
          return;
        }
        const rows = entries.map(([postId, { timing, revision }]) => ({
          postId,
          revision,
          at: instant(timing),
          timezone: timing.zone,
        }));
        const result = await api<Result>("preview_bulk", { brandId: brand.id, rows });
        setPreview({ rows, result, key: requestId() });
      } catch (error) {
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
            disabled={busy || !entries.length || preview?.result.valid === false}
            onClick={submit}
          >
            {busy ? <Spinner /> : t(preview?.result.valid ? "confirm" : "review")} ({entries.length})
          </button>
        </div>
      </div>
    </Modal>
  );
}
