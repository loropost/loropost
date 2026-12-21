"use client";
import { useState, useRef } from "react";
import { UploadNotice } from "./policy";
import { Creator, Agreement } from "./creator";
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  Save,
  Send,
  Images,
  X,
  Clock3,
} from "lucide-react";
import {
  type Account,
  type Asset,
  type Content,
  type Variant,
  effectiveContent,
} from "@loro/contracts/index";
import { localTime, resolveLocal } from "@loro/contracts/time";
import {
  type Editor,
  api,
  requestId,
  Group,
  Modal,
  NetworkIcon,
  MediaThumb,
  ZoneSelect,
  useStudio,
  useAction,
  networkLabels,
} from "./common";
import { FileUpload, MediaGrid } from "./library";
type Saved = { postId: string; revision: number };
type Review = {
  nativeEligible: boolean;
  creatorMode?: "inbox" | "direct";
  valid: boolean;
  issues: { accountId: string; code: string }[];
};
export type Timing = { value: string; zone: string; choice?: "earlier" | "later" };
export function initialTime(zone: string, date?: string): Timing {
  const time = localTime(new Date(Math.ceil((Date.now() + 1800000) / 900000) * 900000), zone);
  return { value: date && date !== time.slice(0, 10) ? date + "T10:00" : time, zone };
}
export const instant = (timing: Timing) => resolveLocal(timing.value, timing.zone, timing.choice);
export function TimePicker({
  timing,
  change,
  compact,
}: {
  timing: Timing;
  change: (next: Timing) => void;
  compact?: boolean;
}) {
  const { t } = useStudio();
  let issue = "";
  try {
    instant({ ...timing, choice: undefined });
  } catch (error) {
    issue = (error as Error).message;
  }
  return (
    <div className="time-picker">
      <Group label={t("scheduledTime")}>
        <input
          type="datetime-local"
          value={timing.value}
          onChange={(event) => change({ ...timing, value: event.target.value, choice: undefined })}
        />
      </Group>
      {!compact && (
        <ZoneSelect
          value={timing.zone}
          change={(zone) => change({ ...timing, zone, choice: undefined })}
          t={t}
        />
      )}
      {issue === "ambiguous_time" && (
        <Group label={t(issue)}>
          <select
            value={timing.choice || ""}
            onChange={(event) => change({ ...timing, choice: event.target.value as Timing["choice"] })}
          >
            <option value="">{t("select")}</option>
            <option value="earlier">{t("first")}</option>
            <option value="later">{t("second")}</option>
          </select>
        </Group>
      )}
      {issue === "nonexistent_time" && <p className="error">{t(issue)}</p>}
    </div>
  );
}
function MediaOrder({ ids, change }: { ids: string[]; change: (ids: string[]) => void }) {
  const { t } = useStudio();
  function move(index: number, delta: number) {
    const result = ids.slice();
    result.splice(index + delta, 0, ...result.splice(index, 1));
    change(result);
  }
  return (
    <div className="media-order">
      {ids.map((id, index) => (
        <div key={id}>
          <MediaThumb id={id} />
          <div>
            <button
              type="button"
              disabled={!index}
              aria-label={t("moveLeft")}
              onClick={() => move(index, -1)}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              aria-label={t("remove")}
              onClick={() => change(ids.filter((item) => item !== id))}
            >
              <X size={14} />
            </button>
            <button
              type="button"
              disabled={index === ids.length - 1}
              aria-label={t("moveRight")}
              onClick={() => move(index, 1)}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
function VariantFields({
  account,
  target,
  content,
  update,
  pick,
}: {
  account: Account;
  target: Variant;
  content: Content;
  update: (patch: Partial<Variant>) => void;
  pick: (cover: boolean) => void;
}) {
  const { t, brand } = useStudio();
  const youtube = account.network === "youtube";
  return (
    <details
      className="variant"
      open={!brand.simulated && (youtube || account.network === "tiktok") ? true : undefined}
    >
      <summary>
        <NetworkIcon network={account.network} size={20} />
        {account.name}
      </summary>
      <div className="flow">
        {youtube && (
          <Group label={t("postTitle")}>
            <input
              maxLength={100}
              value={target.title ?? ""}
              placeholder={content.title || t("titleHint")}
              onChange={(e) => update({ title: e.target.value || undefined })}
            />
          </Group>
        )}
        <Group label={t("caption")}>
          <textarea
            rows={3}
            value={target.text ?? ""}
            placeholder={content.text || t("inherit")}
            onChange={(e) => update({ text: e.target.value || undefined })}
          />
        </Group>
        <div className="row wrap">
          <button className="secondary" onClick={() => pick(false)}>
            <Images size={15} />
            {t("selectMedia")}
          </button>
          {target.mediaIds && (
            <button className="text-btn" onClick={() => update({ mediaIds: undefined })}>
              {t("remove")}
            </button>
          )}
          {["youtube", "instagram"].includes(account.network) && (
            <button className="secondary" onClick={() => pick(true)}>
              {t("cover")}
            </button>
          )}
          {target.coverId && (
            <button className="cover" onClick={() => update({ coverId: undefined })}>
              <MediaThumb id={target.coverId} />
              <X size={15} />
            </button>
          )}
        </div>
        {target.mediaIds && (
          <MediaOrder ids={target.mediaIds} change={(mediaIds) => update({ mediaIds })} />
        )}
        {youtube && (
          <>
            <Group label={t("privacy")}>
              <select
                value={target.privacy || ""}
                onChange={(e) => update({ privacy: e.target.value as Variant["privacy"] })}
              >
                <option value="">{t("select")}</option>
                {["private", "unlisted", "public"].map((key) => (
                  <option key={key} value={key}>
                    {t(key)}
                  </option>
                ))}
              </select>
            </Group>
            {(["madeForKids", "synthetic"] as const).map((field) => (
              <Group key={field} label={t(field === "madeForKids" ? "kids" : "synthetic")}>
                <select
                  value={target[field] === undefined ? "" : String(target[field])}
                  onChange={(e) =>
                    update({ [field]: e.target.value ? e.target.value === "true" : undefined })
                  }
                >
                  <option value="">{t("select")}</option>
                  <option value="true">{t("yes")}</option>
                  <option value="false">{t("no")}</option>
                </select>
              </Group>
            ))}
          </>
        )}
        {account.network === "tiktok" && !brand.simulated && (
          <Creator target={target} update={update} />
        )}
      </div>
    </details>
  );
}
export function Composer({ editor, close }: { editor: Editor; close: () => void }) {
  const { brand, accounts, t, notify, refresh, inspect, language } = useStudio();
  const { post, asset } = editor,
    brandId = brand.id;
  const { busy, run } = useAction();
  const [content, setContent] = useState<Content>(
    post?.content ?? { title: "", text: "", targets: [], mediaIds: asset ? [asset.id] : [] },
  );
  const [consent, setConsent] = useState(false);
  const [saved, setSaved] = useState<Saved | undefined>(
    post ? { postId: post.id, revision: post.revision } : undefined,
  );
  const [review, setReview] = useState<Review>();
  const [picker, setPicker] = useState<{ accountId?: string; cover?: boolean }>();
  const [timing, setTiming] = useState<Timing>(
    post?.scheduledAt
      ? { value: localTime(post.scheduledAt, post.timezone), zone: post.timezone }
      : initialTime(brand.timezone, editor.date),
  );
  const [later, setLater] = useState(true),
    [error, setError] = useState("");
  const [decisionKey, setDecisionKey] = useState(requestId);
  const pendingSave = useRef<{ signature: string; id: string } | null>(null);
  const active = accounts.filter(
    (a) => a.state === "active" || content.targets.some((target) => target.accountId === a.id),
  );
  function updateTarget(accountId: string, patch: Partial<Variant>) {
    setContent((current) => ({
      ...current,
      targets: current.targets.map((target) =>
        target.accountId === accountId ? { ...target, ...patch } : target,
      ),
    }));
  }
  function toggle(accountId: string) {
    const included = content.targets.some((target) => target.accountId === accountId);
    setContent({
      ...content,
      targets: included
        ? content.targets.filter((target) => target.accountId !== accountId)
        : [...content.targets, { accountId }],
    });
  }
  function add(asset: Asset) {
    setContent((value) =>
      value.mediaIds.length >= 10 || value.mediaIds.includes(asset.id)
        ? value
        : { ...value, mediaIds: [...value.mediaIds, asset.id] },
    );
  }
  const chosen = picker?.accountId
    ? content.targets.find((target) => target.accountId === picker.accountId)
    : undefined;
  const selected = picker?.cover
    ? chosen?.coverId
      ? [chosen.coverId]
      : []
    : (chosen?.mediaIds ?? content.mediaIds);
  function pick(asset: Asset) {
    if (chosen && picker?.cover) {
      if (!asset.mime.startsWith("image/")) {
        setError(t("invalid_cover"));
        return;
      }
      updateTarget(chosen.accountId, { coverId: asset.id });
      setPicker(undefined);
      return;
    }
    const next = selected.includes(asset.id)
      ? selected.filter((id) => id !== asset.id)
      : [...selected, asset.id].slice(0, 10);
    if (chosen) updateTarget(chosen.accountId, { mediaIds: next });
    else setContent({ ...content, mediaIds: next });
  }
  function action(work: () => Promise<void>) {
    setError("");
    void run(async () => {
      try {
        await work();
      } catch (error) {
        setError(t((error as Error).message));
      }
    });
  }
  function save(reviewing: boolean) {
    action(async () => {
      if (!content.targets.length) throw new Error("chooseAccount");
      // Preserve the key across transport errors. A material edit starts a new operation.
      const signature = JSON.stringify([brandId, saved, content]);
      if (pendingSave.current?.signature !== signature)
        pendingSave.current = { signature, id: requestId() };
      const result = await api<Saved>(saved ? "update_draft" : "create_draft", {
        brandId,
        ...saved,
        requestId: pendingSave.current.id,
        content,
      });
      setSaved({ postId: result.postId, revision: result.revision });
      refresh();
      if (!reviewing) {
        notify(t("draftSaved"));
        close();
        return;
      }
      setConsent(false);
      setDecisionKey(requestId());
      setReview(
        await api<Review>("preview_post", {
          brandId,
          postId: result.postId,
          revision: result.revision,
        }),
      );
    });
  }
  function confirm() {
    action(async () => {
      if (review?.creatorMode && !consent) throw new Error("consent_required");
      const common = { brandId, requestId: decisionKey, ...saved, creatorMode: review?.creatorMode };
      await api(
        later ? "schedule_post" : "publish_now",
        later ? { ...common, at: instant(timing), timezone: timing.zone } : common,
      );
      notify(t(later ? "postScheduled" : "postQueued"));
      refresh();
      inspect(saved!.postId);
    });
  }
  const title = picker ? t("selectMedia") : review ? t("reviewPost") : t(post ? "editPost" : "newPost");
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) {
          if (picker) setPicker(undefined);
          else close();
        }
      }}
      wide
    >
      <div className="modal-body flow">
        {picker ? (
          <>
            <MediaGrid selected={selected} choose={pick} />
            <div className="actions">
              <button className="primary" onClick={() => setPicker(undefined)}>
                <Check size={16} />
                {t("continue")} ({selected.length})
              </button>
            </div>
          </>
        ) : review ? (
          <>
            <div className="preview-grid">
              {content.targets.map((target) => {
                const account = accounts.find((a) => a.id === target.accountId)!;
                const variant = effectiveContent(content, target);
                return (
                  <section className="card preview" key={target.accountId}>
                    <div className="row">
                      <NetworkIcon network={account.network} />
                      <b>{account.name}</b>
                    </div>
                    {variant.mediaIds.map((id) =>
                      account.network === "tiktok" && !brand.simulated ? (
                        <video
                          controls
                          playsInline
                          key={id}
                          preload="metadata"
                          className="preview-file"
                          src={"/api/media/" + id + "?original"}
                        />
                      ) : (
                        <MediaThumb large key={id} id={id} />
                      ),
                    )}
                    {variant.title && <strong>{variant.title}</strong>}
                    <p>{variant.text}</p>
                    {variant.privacy && (
                      <small>
                        {t("privacy")} · {t(variant.privacy)}
                      </small>
                    )}
                    {review.issues
                      .filter((issue) => issue.accountId === target.accountId)
                      .map((issue) => (
                        <p className="error" key={issue.code}>
                          {t(issue.code)}
                        </p>
                      ))}
                  </section>
                );
              })}
            </div>
            <div className="segmented fit">
              <button
                aria-pressed={later}
                onClick={() => {
                  setLater(true);
                  setConsent(false);
                  setDecisionKey(requestId());
                }}
              >
                <CalendarClock size={16} />
                {t("schedule")}
              </button>
              <button
                aria-pressed={!later}
                onClick={() => {
                  setLater(false);
                  setConsent(false);
                  setDecisionKey(requestId());
                }}
              >
                <Send size={16} />
                {t("publish")}
              </button>
            </div>
            {later && (
              <TimePicker
                timing={timing}
                change={(next) => {
                  setTiming(next);
                  setConsent(false);
                  setDecisionKey(requestId());
                }}
              />
            )}
            {brand.simulated && <div className="notice">{t("sandboxHelp")}</div>}
            <UploadNotice contents={[content]} />
            {later &&
              review.nativeEligible &&
              content.targets.length === 1 &&
              content.targets[0].privacy === "public" && (
                <p className="notice">{t("nativeAvailable")}</p>
              )}
            {review.creatorMode && (
              <>
                <Agreement branded={content.targets.some((target) => !!target.branded)} />
                <label className="check">
                  <input
                    type="checkbox"
                    checked={consent}
                    disabled={!review.valid || busy}
                    onChange={(event) => setConsent(event.target.checked)}
                  />
                  {t(review.creatorMode === "inbox" ? "inboxConsent" : "directConsent")}
                </label>
              </>
            )}
            <div className="toolbar-row">
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  setReview(undefined);
                  setError("");
                }}
              >
                <ArrowLeft size={16} />
                {t("back")}
              </button>
              <button
                className="primary"
                disabled={!review.valid || busy || (!!review.creatorMode && !consent)}
                onClick={confirm}
              >
                {later ? <Clock3 size={16} /> : <Send size={16} />}
                {t(later ? "schedule" : "publish")}
              </button>
            </div>
          </>
        ) : (
          <>
            {post?.status === "scheduled" && saved?.revision === post.revision && (
              <div className="notice">{t("editNotice")}</div>
            )}
            <div className="composer-layout">
              <div className="flow">
                <Group label={t("postTitle")}>
                  <input
                    value={content.title}
                    maxLength={200}
                    onChange={(e) => setContent({ ...content, title: e.target.value })}
                    placeholder={t("titleHint")}
                  />
                </Group>
                <Group label={t("caption")}>
                  <textarea
                    rows={7}
                    maxLength={10000}
                    placeholder={t("textHint")}
                    value={content.text}
                    onChange={(e) => setContent({ ...content, text: e.target.value })}
                  />
                  <small>{content.text.length.toLocaleString(language)} / 10 000</small>
                </Group>
                <div className="row wrap">
                  <FileUpload onReady={add} />
                  <button className="secondary" onClick={() => setPicker({})}>
                    <Images size={16} />
                    {t("library")}
                  </button>
                </div>
                <MediaOrder
                  ids={content.mediaIds}
                  change={(mediaIds) => setContent({ ...content, mediaIds })}
                />
              </div>
              <div className="flow">
                <div className="choice-stack">
                  <b>{t("targets")}</b>
                  {active.map((account) => {
                    const checked = content.targets.some((target) => target.accountId === account.id);
                    return (
                      <button
                        key={account.id}
                        className="choice"
                        aria-pressed={checked}
                        onClick={() => toggle(account.id)}
                      >
                        <NetworkIcon network={account.network} size={28} />
                        <span>
                          <b className="truncate">{account.name}</b>
                          <small>{networkLabels[account.network]}</small>
                        </span>
                        <i className="checkbox">{checked && <Check size={13} />}</i>
                      </button>
                    );
                  })}
                </div>
                {content.targets.length > 0 && (
                  <div className="choice-stack">
                    <b>{t("customize")}</b>
                    {content.targets.map((target) => (
                      <VariantFields
                        key={target.accountId}
                        target={target}
                        account={accounts.find((a) => a.id === target.accountId)!}
                        content={content}
                        update={(patch) => updateTarget(target.accountId, patch)}
                        pick={(cover) => setPicker({ accountId: target.accountId, cover })}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="actions">
              <button className="secondary" disabled={busy} onClick={() => save(false)}>
                <Save size={16} />
                {t("saveDraft")}
              </button>
              <button className="primary" disabled={busy} onClick={() => save(true)}>
                {t("review")}
                <ArrowRight size={16} />
              </button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
