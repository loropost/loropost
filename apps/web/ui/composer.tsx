"use client";
import { useState, useRef, useEffect, useCallback } from "react";
import { VariantSummary } from "./variant-summary";
import { UploadNotice } from "./policy";
import { Creator, Agreement } from "./creator";
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Save,
  Send,
  Images,
  X,
  Clock3,
  Layers,
  SquarePen,
  UsersRound,
  Image as ImageIcon,
  CircleAlert,
} from "lucide-react";
import {
  type Account,
  type Asset,
  type Content,
  type Variant,
  type Network,
  effectiveContent,
  validOption,
} from "@loro/contracts/index";
import { localTime, resolveLocal } from "@loro/contracts/time";
import {
  type Editor,
  reserveSlot,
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
  dateLabel,
} from "./common";
import { type Queue, useQueues } from "./planning";
import { FileUpload, MediaGrid } from "./library";
import { AccountBadge, Destinations } from "./composer-destinations";
import "./composer.css";
type Saved = { postId: string; revision: number };
export type Review = Saved & {
  nativeEligible: boolean;
  usage?: { sends: number; transferBytes: number };
  variants: (Variant & {
    account: string;
    network: Network;
    title: string;
    text: string;
    mediaIds: string[];
  })[];
  creatorMode?: "inbox" | "direct";
  valid: boolean;
  issues: { accountId: string; code: string }[];
  warnings: { accountId: string; code: string }[];
};
// Assignable YouTube categories. The network rejects any other identifier.
const categories = [
  "22",
  "28",
  "27",
  "26",
  "24",
  "25",
  "23",
  "10",
  "20",
  "17",
  "1",
  "2",
  "15",
  "19",
  "29",
];
export type Timing = { value: string; zone: string; choice?: "earlier" | "later" };
export function initialTime(zone: string, date?: string): Timing {
  const time = localTime(new Date(Math.ceil((Date.now() + 1800000) / 900000) * 900000), zone);
  return { value: date && date !== time.slice(0, 10) ? date + "T10:00" : time, zone };
}
export const instant = (timing: Timing) => resolveLocal(timing.value, timing.zone, timing.choice);
export function storedTiming(at: string, zone: string): Timing {
  const value = localTime(at, zone);
  const earlier = resolveLocal(value, zone, "earlier");
  const later = resolveLocal(value, zone, "later");
  if (earlier === later) return { value, zone };
  return { value, zone, choice: Date.parse(at) >= Date.parse(later) ? "later" : "earlier" };
}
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
  let utc = "";
  if (!compact && (!issue || (issue === "ambiguous_time" && timing.choice))) {
    const value = new Date(instant(timing));
    if (Number.isFinite(value.valueOf())) utc = value.toISOString().slice(0, 16).replace("T", " ");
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
      {utc && (
        <small className="instant" aria-live="polite">
          {t("timeEquivalent")} · {utc}
        </small>
      )}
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
function TextField({
  title = false,
  comment = false,
  value,
  limit,
  placeholder,
  change,
}: {
  title?: boolean;
  comment?: boolean;
  value: string;
  limit: number;
  placeholder: string;
  change: (value: string) => void;
}) {
  const { t, language } = useStudio();
  const label = t(title ? "postTitle" : comment ? "firstComment" : "caption");
  const props = { value, maxLength: limit, placeholder, "aria-label": label, dir: "auto" };
  return (
    <label className="field composer-field">
      <span className="composer-line">
        {label}
        <small aria-hidden="true">
          {value.length.toLocaleString(language)} / {limit.toLocaleString(language)}
        </small>
      </span>
      {title ? (
        <input {...props} onChange={(event) => change(event.target.value)} />
      ) : (
        <textarea {...props} rows={comment ? 3 : 5} onChange={(event) => change(event.target.value)} />
      )}
    </label>
  );
}

function YouTubeOptions({
  target,
  update,
}: {
  target: Variant;
  update: (patch: Partial<Variant>) => void;
}) {
  const { t } = useStudio();
  const [tags, setTags] = useState(() => target.tags?.join(", ") ?? "");
  return (
    <details className="youtube-options">
      <summary>{t("moreOptions")}</summary>
      <div className="youtube-fields">
        <Group label={t("tags")}>
          <input
            value={tags}
            maxLength={700}
            dir="auto"
            placeholder={t("tagsHint")}
            onChange={(event) => {
              setTags(event.target.value);
              const list = event.target.value
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean);
              update({ tags: list.length ? [...new Set(list)] : undefined });
            }}
          />
          {!validOption("tags", target.tags) && <small className="error">{t("invalidTags")}</small>}
        </Group>
        <Group label={t("category")}>
          <select
            value={target.category ?? ""}
            onChange={(event) => update({ category: event.target.value || undefined })}
          >
            <option value="">{t("networkDefault")}</option>
            {categories.map((id) => (
              <option key={id} value={id}>
                {t("category_" + id)}
              </option>
            ))}
          </select>
        </Group>
        <Group label={t("videoLanguage")}>
          <input
            value={target.language ?? ""}
            maxLength={35}
            placeholder="es, en, it, es-MX"
            onChange={(event) => update({ language: event.target.value.trim() || undefined })}
          />
          {!validOption("language", target.language) && (
            <small className="error">{t("invalidLanguage")}</small>
          )}
        </Group>
        <label className="check field">
          <input
            type="checkbox"
            checked={target.notifySubscribers !== false}
            onChange={(event) =>
              update({ notifySubscribers: event.target.checked ? undefined : false })
            }
          />
          {t("notifySubscribers")}
        </label>
      </div>
    </details>
  );
}

function VariantFields({
  account,
  target,
  content,
  update,
  pick,
  back,
}: {
  account: Account;
  target: Variant;
  content: Content;
  update: (patch: Partial<Variant>) => void;
  pick: (cover: boolean) => void;
  back: () => void;
}) {
  const { t, brand } = useStudio();
  const youtube = account.network === "youtube";
  const covers = account.network !== "tiktok";
  const inherited = effectiveContent(content, target, account.network);
  return (
    <section className="variant composer-stack" aria-label={account.name}>
      <div className="variant-head">
        <button className="text-btn" type="button" onClick={back}>
          <ArrowLeft size={15} />
          {t("backToShared")}
        </button>
        <div className="row">
          <AccountBadge account={account} />
          <div>
            <h3 dir="auto">{account.name}</h3>
            <small>
              {[networkLabels[account.network], account.handle !== account.name && account.handle]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
        </div>
        <p>{t("sharedHint")}</p>
      </div>
      {youtube && (
        <div className="youtube-fields">
          <Group label={t("privacy")}>
            <select
              value={target.privacy || ""}
              onChange={(e) => update({ privacy: (e.target.value || undefined) as Variant["privacy"] })}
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
        </div>
      )}
      {account.network === "tiktok" && !brand.simulated && (
        <div className="creator-fields">
          <Creator target={target} update={update} />
        </div>
      )}
      {youtube && (
        <TextField
          title
          value={target.title ?? ""}
          limit={100}
          placeholder={content.title || t("titleHint")}
          change={(value) => update({ title: value || undefined })}
        />
      )}
      <TextField
        value={target.text ?? ""}
        limit={account.network === "tiktok" ? 2200 : 10000}
        placeholder={content.text || t("inherit")}
        change={(value) => update({ text: value || undefined })}
      />
      {covers && (
        <>
          {target.firstComment !== "" && (
            <TextField
              comment
              value={target.firstComment ?? ""}
              limit={10000}
              placeholder={content.firstComment || t("firstCommentHint")}
              change={(value) => update({ firstComment: value || undefined })}
            />
          )}
          {(content.firstComment || target.firstComment === "") && (
            <label className="check">
              <input
                type="checkbox"
                checked={target.firstComment === ""}
                onChange={(event) => update({ firstComment: event.target.checked ? "" : undefined })}
              />
              {t("skipComment")}
            </label>
          )}
        </>
      )}
      {youtube && <YouTubeOptions target={target} update={update} />}
      <div className="variant-files">
        <div className="composer-line">
          <b>
            {t(target.mediaIds ? "otherMedia" : "sharedFiles")} ·{" "}
            {(target.mediaIds ?? content.mediaIds).length}
          </b>
          {target.mediaIds && (
            <button className="text-btn" onClick={() => update({ mediaIds: undefined })}>
              {t("useSharedFiles")}
            </button>
          )}
        </div>
        {target.mediaIds ? (
          <MediaOrder ids={target.mediaIds} change={(mediaIds) => update({ mediaIds })} />
        ) : (
          content.mediaIds.length > 0 && (
            <div className="row wrap">
              {content.mediaIds.map((id) => (
                <MediaThumb id={id} key={id} />
              ))}
            </div>
          )
        )}
        <div className="row wrap">
          <button type="button" className="secondary" onClick={() => pick(false)}>
            <Images size={16} />
            {t("selectMedia")}
          </button>
          {covers && (
            <button type="button" className="secondary" onClick={() => pick(true)}>
              <ImageIcon size={16} />
              {t("cover")}
            </button>
          )}
          {target.coverId && (
            <button
              type="button"
              className="cover"
              aria-label={t("remove") + " · " + t("cover")}
              onClick={() => update({ coverId: undefined })}
            >
              <MediaThumb id={target.coverId} />
              <X size={15} />
            </button>
          )}
          {!target.coverId && inherited.coverId && (
            <span className="cover row">
              <MediaThumb id={inherited.coverId} />
              <small>{t("sharedCover")}</small>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}

function PostPreview({ review, edit }: { review: Review; edit: (accountId: string) => void }) {
  const { t, brand, allAccounts } = useStudio();
  const byId = new Map(allAccounts.map((account) => [account.id, account]));
  return (
    <section className="composer-paper" aria-label={t("preview")}>
      <div className="composer-line">
        <h3>{t("preview")}</h3>
        <small className="saved-draft">
          <Check size={15} />
          {t("draftSaved")} · {t("revision")} {review.revision}
        </small>
      </div>
      {!review.valid && (
        <p className="error">
          <CircleAlert size={16} />
          {t("reviewProblems")}
        </p>
      )}
      <div className="preview-grid">
        {review.variants.map((variant) => {
          const account = byId.get(variant.accountId);
          const issues = review.issues.filter((issue) => issue.accountId === variant.accountId);
          const warnings = review.warnings.filter((item) => item.accountId === variant.accountId);
          return (
            <section
              className={"card preview" + (issues.length ? " has-issues" : "")}
              key={variant.accountId}
            >
              <div className="row">
                {account ? (
                  <AccountBadge account={account} />
                ) : (
                  <NetworkIcon network={variant.network} />
                )}
                <div className="grow">
                  <b dir="auto">{variant.account}</b>
                  <small>
                    {[
                      networkLabels[variant.network],
                      account?.handle && !variant.account.includes(account.handle) && account.handle,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
                {account && account.state !== "disconnected" && (
                  <button
                    className="text-btn"
                    type="button"
                    aria-label={t("edit") + " · " + variant.account}
                    onClick={() => edit(variant.accountId)}
                  >
                    <SquarePen size={15} />
                    {t("edit")}
                  </button>
                )}
              </div>
              {issues.map((issue) => (
                <p className="error" key={issue.code}>
                  {t(issue.code)}
                </p>
              ))}
              {warnings.map((item) => (
                <p className="warning" key={item.code}>
                  {t(item.code)}
                </p>
              ))}
              {variant.mediaIds.length > 0 && (
                <div className="preview-media">
                  {variant.mediaIds.map((id) =>
                    variant.network === "tiktok" && !brand.simulated ? (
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
                </div>
              )}
              {variant.coverId && (
                <div className="row">
                  <MediaThumb id={variant.coverId} />
                  <small>{t("cover")}</small>
                </div>
              )}
              {variant.title && <strong dir="auto">{variant.title}</strong>}
              {variant.text && <p dir="auto">{variant.text}</p>}
              <VariantSummary
                network={variant.network}
                variant={variant}
                direct={review.creatorMode === "direct"}
              />
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function Composer({ editor, close }: { editor: Editor; close: () => void }) {
  const { brand, allAccounts: accounts, t, language, notify, refresh, inspect } = useStudio();
  const { post, asset } = editor,
    brandId = brand.id;
  const { busy, run } = useAction();
  const [content, setContent] = useState<Content>(
    post?.content ?? { title: "", text: "", targets: [], mediaIds: asset ? [asset.id] : [] },
  );
  const [baseline, setBaseline] = useState(() => JSON.stringify(content));
  const [uploading, setUploading] = useState(false);
  const dirty = baseline !== JSON.stringify(content);
  useEffect(() => {
    if (!dirty && !uploading) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, uploading]);
  const [consent, setConsent] = useState(false);
  const [saved, setSaved] = useState<Saved | undefined>(
    post ? { postId: post.id, revision: post.revision } : undefined,
  );
  const [review, setReview] = useState<Review>();
  const [chosenQueue, setChosenQueue] = useState<Queue>();
  const listed = useQueues(!!review).data?.items ?? [];
  // The choice stays when the list cannot be read. It must never turn into an exact time.
  const queue = listed.find((item) => item.id === chosenQueue?.id) ?? chosenQueue;
  const queues = queue && !listed.includes(queue) ? [...listed, queue] : listed;
  const [picker, setPicker] = useState<{ accountId?: string; cover?: boolean }>();
  const [editing, setEditing] = useState<string>();
  const variant = content.targets.find((target) => target.accountId === editing);
  const account = variant && accounts.find((item) => item.id === variant.accountId);
  const [timing, setTiming] = useState<Timing>(() =>
    post?.scheduledAt
      ? storedTiming(post.scheduledAt, post.timezone)
      : initialTime(brand.timezone, editor.date),
  );
  const [later, setLater] = useState(true),
    [error, setError] = useState("");
  const [decisionKey, setDecisionKey] = useState(requestId);
  const pendingSave = useRef<{ signature: string; id: string } | null>(null);
  function updateTarget(accountId: string, patch: Partial<Variant>) {
    setContent((current) => ({
      ...current,
      targets: current.targets.map((target) =>
        target.accountId === accountId ? { ...target, ...patch } : target,
      ),
    }));
  }
  const editAccount = useCallback((id?: string) => {
    setError("");
    setEditing(id);
  }, []);
  const toggle = useCallback((accountId: string) => {
    setEditing((current) => (current === accountId ? undefined : current));
    setError("");
    setContent((current) => ({
      ...current,
      targets: current.targets.some((target) => target.accountId === accountId)
        ? current.targets.filter((target) => target.accountId !== accountId)
        : [...current.targets, { accountId }],
    }));
  }, []);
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
  const currentCover = chosen ? chosen.coverId : content.coverId;
  const selected = picker?.cover
    ? currentCover
      ? [currentCover]
      : []
    : (chosen?.mediaIds ?? content.mediaIds);
  function pick(asset: Asset) {
    if (picker?.cover) {
      if (!asset.mime.startsWith("image/")) {
        setError(t("invalid_cover"));
        return;
      }
      setError("");
      if (chosen) updateTarget(chosen.accountId, { coverId: asset.id });
      else setContent({ ...content, coverId: asset.id });
      setPicker(undefined);
      return;
    }
    if (!selected.includes(asset.id) && selected.length >= 10) {
      setError(t("mediaLimit"));
      return;
    }
    setError("");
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
      if (uploading) throw new Error("waitingMedia");
      if (!content.targets.length) throw new Error("chooseAccount");
      for (const target of content.targets) {
        if (!validOption("tags", target.tags)) throw new Error("invalidTags");
        if (!validOption("language", target.language)) throw new Error("invalidLanguage");
      }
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
      setBaseline(JSON.stringify(content));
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
      if (
        !review ||
        !saved ||
        review.revision !== saved.revision ||
        review.postId !== saved.postId ||
        dirty
      )
        throw new Error("stale_revision");
      if (review.creatorMode && !consent) throw new Error("consent_required");
      const common = { brandId, requestId: decisionKey, ...saved, creatorMode: review?.creatorMode };
      if (later && queue) {
        const { scheduled } = await api<{ scheduled: { scheduledAt: string }[] }>("add_to_queue", {
          brandId,
          requestId: decisionKey,
          queueId: queue.id,
          rows: [{ ...saved, creatorMode: review.creatorMode }],
        });
        notify(
          t("postScheduled") + " · " + dateLabel(scheduled[0].scheduledAt, language, queue.timezone),
        );
        refresh();
        inspect(saved.postId);
        return;
      }
      if (later) {
        if (
          !(await reserveSlot(
            "schedule_post",
            { ...common, at: instant(timing), timezone: timing.zone },
            t,
          ))
        )
          return;
      } else await api("publish_now", common);
      notify(t(later ? "postScheduled" : "postQueued"));
      refresh();
      inspect(saved.postId);
    });
  }
  const title = picker ? t("selectMedia") : review ? t("reviewPost") : t(post ? "editPost" : "newPost");
  const count = content.targets.length;
  const view = picker ? "picker" : review ? "review" : editing || "shared";
  const previousView = useRef(view);
  const panel = useRef<HTMLDivElement>(null);
  function showSidebar() {
    const side = panel.current?.querySelector("aside");
    side?.focus({ preventScroll: true });
    side?.scrollIntoView({ block: "start" });
  }
  useEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    if (panel.current) {
      panel.current.scrollTop = 0;
      panel.current.querySelector(".composer-paper")?.scrollTo(0, 0);
      panel.current.focus({ preventScroll: true });
    }
  }, [view]);
  function returnToEditor(id?: string) {
    setReview(undefined);
    setConsent(false);
    editAccount(id);
  }
  function finishPicking() {
    setPicker(undefined);
    setError("");
  }
  const HeaderIcon = picker ? Images : review ? CalendarClock : SquarePen;
  const controlsDisabled = busy || uploading || !count;
  const incompleteDisclosure = content.targets.some(
    (target) => target.commercial && !target.ownBrand && !target.branded,
  );
  return (
    <Modal
      title={title}
      className="post-composer"
      heading={
        <>
          <div className="composer-heading">
            <span className="composer-symbol">
              <HeaderIcon size={21} />
            </span>
            <div>
              <h2>{title}</h2>
              <small className="truncate" dir="auto">
                {brand.name}
              </small>
            </div>
          </div>
          {!picker && (
            <div className="composer-steps">
              <span aria-current={review ? undefined : "step"}>
                <i>{review ? <Check size={14} /> : 1}</i>
                {t("composeStep")}
              </span>
              <span aria-current={review ? "step" : undefined}>
                <i>2</i>
                {t("review")}
              </span>
            </div>
          )}
        </>
      }
      close={() => {
        if (!busy) {
          if (picker) finishPicking();
          else if (
            (!dirty && !uploading) ||
            window.confirm(t(uploading ? "discardUpload" : "discardChanges"))
          )
            close();
        }
      }}
    >
      <fieldset className="composer-controls" disabled={busy} aria-busy={busy}>
        <div className="composer-frame">
          <div
            ref={panel}
            tabIndex={-1}
            role="group"
            aria-label={account && !review && !picker ? account.name : title}
            className={"composer-body" + (picker ? " picking" : review ? " reviewing" : "")}
          >
            {picker ? (
              <div className="composer-picker">
                <MediaGrid selected={selected} choose={pick} />
              </div>
            ) : review ? (
              <>
                <PostPreview review={review} edit={returnToEditor} />
                <aside
                  className="composer-timing composer-stack"
                  tabIndex={-1}
                  aria-label={t("postingTime")}
                >
                  <h3>{t("postingTime")}</h3>
                  <div className="segmented">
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
                  {queues.length > 0 && (
                    <Group label={t("scheduleWith")}>
                      <select
                        value={(later && queue?.id) || ""}
                        disabled={!later}
                        onChange={(event) => {
                          setChosenQueue(queues.find((item) => item.id === event.target.value));
                          setConsent(false);
                          setDecisionKey(requestId());
                        }}
                      >
                        <option value="">{t("exactTime")}</option>
                        {queues.map((queue) => (
                          <option key={queue.id} value={queue.id}>
                            {t("toQueue")} · {queue.name}
                          </option>
                        ))}
                      </select>
                    </Group>
                  )}
                  {later && queue && (
                    <p className="notice">
                      {queue.nextSlots[0]
                        ? t("nextFree") +
                          " " +
                          dateLabel(queue.nextSlots[0], language, queue.timezone) +
                          " · " +
                          queue.timezone +
                          (queue.spreadMinutes
                            ? " · " + t("spreadUpTo").replace("{n}", String(queue.spreadMinutes))
                            : "")
                        : t("queue_full")}
                    </p>
                  )}
                  {later && !queue && (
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
                  {review.usage && (
                    <p className="notice">
                      {language === "es"
                        ? "Reserva para el mes de entrega (UTC)"
                        : "Reservation for delivery month (UTC)"}{" "}
                      · {review.usage.sends}{" "}
                      {language === "es"
                        ? review.usage.sends === 1
                          ? "envío"
                          : "envíos"
                        : review.usage.sends === 1
                          ? "delivery"
                          : "deliveries"}{" "}
                      ·{" "}
                      {(review.usage.transferBytes / 1e6).toLocaleString(language, {
                        maximumFractionDigits: 2,
                      })}{" "}
                      MB
                    </p>
                  )}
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
                </aside>
              </>
            ) : (
              <>
                <section className="composer-paper" key="edit">
                  {post?.status === "scheduled" && saved?.revision === post.revision && (
                    <div className="notice">{t("editNotice")}</div>
                  )}
                  <div className="composer-stack shared-content" hidden={!!account}>
                    <div className="composer-line">
                      <h3 className="row">
                        <Layers size={18} />
                        {t("sharedPost")}
                      </h3>
                      <button
                        className="jump-destinations text-btn"
                        type="button"
                        onClick={showSidebar}
                      >
                        {t("targets")} · {count}
                        <ChevronDown size={15} />
                      </button>
                    </div>
                    <TextField
                      title
                      value={content.title}
                      limit={200}
                      placeholder={t("titleHint")}
                      change={(title) => setContent({ ...content, title })}
                    />
                    <TextField
                      value={content.text}
                      limit={10000}
                      placeholder={t("textHint")}
                      change={(text) => setContent({ ...content, text })}
                    />
                    <TextField
                      comment
                      value={content.firstComment ?? ""}
                      limit={10000}
                      placeholder={t("firstCommentHint")}
                      change={(value) => setContent({ ...content, firstComment: value || undefined })}
                    />
                    <div className="variant-files">
                      <div className="composer-line">
                        <b>{t("mediaFiles")}</b>
                        <small>{content.mediaIds.length} / 10</small>
                      </div>
                      <MediaOrder
                        ids={content.mediaIds}
                        change={(mediaIds) => setContent({ ...content, mediaIds })}
                      />
                      <FileUpload
                        onReady={add}
                        onPending={setUploading}
                        onError={setError}
                        remaining={10 - content.mediaIds.length}
                        dropZone={
                          <button
                            type="button"
                            className="secondary"
                            disabled={uploading}
                            onClick={() => {
                              setError("");
                              setPicker({});
                            }}
                          >
                            <Images size={16} />
                            {t("library")}
                          </button>
                        }
                      />
                      <div className="row wrap">
                        <button
                          type="button"
                          className="secondary"
                          disabled={uploading}
                          onClick={() => {
                            setError("");
                            setPicker({ cover: true });
                          }}
                        >
                          <ImageIcon size={16} />
                          {t("cover")}
                        </button>
                        {content.coverId ? (
                          <button
                            type="button"
                            className="cover"
                            aria-label={t("remove") + " · " + t("cover")}
                            onClick={() => setContent({ ...content, coverId: undefined })}
                          >
                            <MediaThumb id={content.coverId} />
                            <X size={15} />
                          </button>
                        ) : (
                          <small>{t("sharedCoverHint")}</small>
                        )}
                      </div>
                    </div>
                  </div>
                  {account && variant && (
                    <VariantFields
                      key={account.id}
                      target={variant}
                      account={account}
                      content={content}
                      back={() => editAccount()}
                      update={(patch) => updateTarget(account.id, patch)}
                      pick={(cover) => {
                        if (uploading) return setError(t("waitingMedia"));
                        setError("");
                        setPicker({ accountId: account.id, cover });
                      }}
                    />
                  )}
                </section>
                <Destinations
                  targets={content.targets}
                  toggle={toggle}
                  editing={editing}
                  edit={editAccount}
                />
              </>
            )}
          </div>
          <div className="composer-footer">
            {review && !picker && (
              <button type="button" className="jump-timing text-btn" onClick={showSidebar}>
                <CalendarClock size={15} />
                {later && queue
                  ? queue.name
                  : later && timing.value
                    ? timing.value.replace("T", " ") + " · " + timing.zone
                    : t("postingTime")}
                <ChevronDown size={15} />
              </button>
            )}
            {uploading && <small role="status">{t("waitingMedia")}</small>}
            {error && (
              <p role="alert" className="error">
                <CircleAlert size={16} />
                {error}
              </p>
            )}
            <div className="composer-buttons">
              {picker ? (
                <>
                  <span className="truncate">
                    {picker.cover ? t("cover") : account?.name || t("sharedPost")}
                  </span>
                  <button type="button" className="primary" onClick={finishPicking}>
                    <Check size={16} />
                    {t("continue")} ({selected.length})
                  </button>
                </>
              ) : review ? (
                <>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => returnToEditor(editing)}
                  >
                    <ArrowLeft size={16} />
                    {t("back")}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    title={incompleteDisclosure ? t("invalid_disclosure") : undefined}
                    disabled={
                      !review.valid ||
                      busy ||
                      incompleteDisclosure ||
                      (!!review.creatorMode && !consent)
                    }
                    onClick={confirm}
                  >
                    {later ? <Clock3 size={16} /> : <Send size={16} />}
                    {t(later ? "schedule" : "publish")}
                  </button>
                </>
              ) : (
                <>
                  {account ? (
                    <button
                      type="button"
                      className="text-btn variant-done"
                      onClick={() => editAccount()}
                    >
                      <Check size={16} />
                      {t("done")}
                    </button>
                  ) : (
                    <small className="destination-total">
                      <UsersRound size={16} />
                      {count} {t(count === 1 ? "destination" : "targets").toLocaleLowerCase()}
                    </small>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    disabled={controlsDisabled}
                    onClick={() => save(false)}
                  >
                    <Save size={16} />
                    {t("saveDraft")}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    title={incompleteDisclosure ? t("invalid_disclosure") : undefined}
                    disabled={controlsDisabled || incompleteDisclosure}
                    onClick={() => save(true)}
                  >
                    {t("review")}
                    <ArrowRight size={16} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </fieldset>
    </Modal>
  );
}
