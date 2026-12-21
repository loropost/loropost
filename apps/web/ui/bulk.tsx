"use client";
import { useState } from "react";
import { CalendarRange } from "lucide-react";
import { useStudio, api, requestId, useAction, useQuery, Modal, Spinner, NetworkIcon } from "./common";
import { type Timing, TimePicker, initialTime, instant } from "./composer";
import type { ListResponse } from "./home";
type Result = {
  valid: boolean;
  rows: { postId?: string; index: number; code?: string; valid: boolean; conflict?: boolean }[];
};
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
function BatchForm({ close }: { close: () => void }) {
  const { brand, t, refresh, notify } = useStudio();
  const [selection, setSelection] = useState<Record<string, Timing>>({}),
    [preview, setPreview] = useState<Result>(),
    [key, setKey] = useState(requestId);
  const { data, error } = useQuery<ListResponse>("get_calendar", {
    brandId: brand.id,
    state: "draft",
    limit: 50,
    order: "recent",
  });
  const { run, busy } = useAction();
  const [issue, setIssue] = useState("");
  const [snapshot, setSnapshot] = useState<unknown>();
  function choose(id: string, value?: Timing) {
    const next = { ...selection };
    if (value) next[id] = value;
    else delete next[id];
    setSelection(next);
    setPreview(undefined);
    setKey(requestId());
    setSnapshot(undefined);
  }
  function submit() {
    void run(async () => {
      try {
        setIssue("");
        if (preview?.valid && snapshot) {
          await api("bulk_schedule", { brandId: brand.id, rows: snapshot, requestId: key });
          notify(t("postScheduled"));
          refresh();
          close();
          return;
        }
        const rows = Object.entries(selection).map(([postId, timing]) => ({
          postId,
          revision: data?.items.find((row) => row.id === postId)?.revision,
          at: instant(timing),
          timezone: timing.zone,
        }));
        const result = await api<Result>("preview_bulk", { brandId: brand.id, rows });
        setSnapshot(rows);
        setPreview(result);
      } catch (error) {
        setIssue(t((error as Error).message));
      }
    });
  }
  return (
    <Modal title={t("bulk")} close={close} wide>
      <div className="modal-body flow">
        <p>
          {t("bulkHelp")} · {brand.timezone}
        </p>
        {error ? (
          <p className="error">{error}</p>
        ) : !data ? (
          <Spinner />
        ) : !data.items.length ? (
          <p>{t("noDrafts")}</p>
        ) : (
          data.items.map((post) => {
            const timing = selection[post.id];
            const result = preview?.rows[Object.keys(selection).indexOf(post.id)];
            return (
              <div className="delivery" key={post.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!timing}
                    onChange={() => choose(post.id, timing ? undefined : initialTime(brand.timezone))}
                  />
                  <b className="truncate">{post.content.title || post.content.text}</b>
                  {post.targets.map((target) => (
                    <NetworkIcon key={target.id} network={target.network} size={20} />
                  ))}
                </label>
                {timing && (
                  <TimePicker timing={timing} change={(next) => choose(post.id, next)} compact />
                )}
                {result && (
                  <small className={result.conflict || !result.valid ? "warning" : ""}>
                    {t(result.conflict ? "slotConflict" : result.code || "valid")}
                  </small>
                )}
              </div>
            );
          })
        )}
        {issue && <p className="error">{issue}</p>}
        <div className="actions">
          <button className="secondary" onClick={close}>
            {t("cancel")}
          </button>
          <button
            className="primary"
            disabled={busy || !Object.keys(selection).length}
            onClick={submit}
          >
            {t(preview?.valid ? "confirm" : "review")} ({Object.keys(selection).length})
          </button>
        </div>
      </div>
    </Modal>
  );
}
