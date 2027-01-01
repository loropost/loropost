"use client";
import { useEffect, useState, useRef } from "react";
import {
  Trash2,
  Copy,
  Edit3,
  ExternalLink,
  CalendarDays,
  Ban,
  RotateCcw,
  RefreshCw,
  Repeat,
} from "lucide-react";
import { type Target, type Post, effectiveContent } from "@loro/contracts/index";
import {
  useStudio,
  reserveSlot,
  api,
  requestId,
  useQuery,
  useAction,
  dateLabel,
  Modal,
  NetworkIcon,
  State,
  MediaThumb,
  Spinner,
  Group,
} from "./common";
import { PostLabels, RepeatForm } from "./planning";
import { UploadNotice } from "./policy";
import { VariantSummary } from "./variant-summary";
import { initialTime, instant, storedTiming, TimePicker, type Review } from "./composer";
import { Agreement } from "./creator";

function RetryTikTok({
  target,
  post,
  busy,
  perform,
}: {
  target: Target;
  post: Post;
  busy: boolean;
  perform: (work: () => Promise<unknown>) => void;
}) {
  const { brand, t } = useStudio();
  const [review, setReview] = useState<Review>();
  const [accepted, setAccepted] = useState(false);
  const query = { brandId: brand.id, postId: post.id, revision: post.revision };
  const variant = review?.variants.find((v) => v.accountId === target.accountId);
  const refresh = () =>
    perform(async () => {
      setAccepted(false);
      setReview(undefined);
      setReview(await api<Review>("preview_post", { ...query, retryAccountId: target.accountId }));
      return false;
    });
  if (!review || !variant)
    return (
      <button className="secondary" disabled={busy} onClick={refresh}>
        {t("reviewRetry")}
      </button>
    );
  return (
    <div className="flow">
      <strong>{variant.account}</strong>
      <div className="preview-media">
        {variant.mediaIds.map((id) => (
          <video
            controls
            playsInline
            key={id}
            preload="metadata"
            className="preview-file"
            src={"/api/media/" + id + "?original"}
          />
        ))}
      </div>
      <p dir="auto" className="multiline">
        {variant.text}
      </p>
      <VariantSummary network="tiktok" variant={variant} direct={review.creatorMode === "direct"} />
      {review.issues.map((i) => (
        <p className="error" key={i.code}>
          {t(i.code)}
        </p>
      ))}
      {review.warnings.map((i) => (
        <p className="warning" key={i.code}>
          {t(i.code)}
        </p>
      ))}
      {review.valid && review.creatorMode && (
        <>
          <p>{t("retryNowNotice")}</p>
          <Agreement branded={!!variant.branded} />
          <label className="check">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            {t(review.creatorMode === "inbox" ? "inboxConsent" : "directConsent")}
          </label>
          <button
            className="primary"
            disabled={!accepted || busy}
            onClick={() =>
              perform(async () => {
                setAccepted(false);
                setReview(undefined);
                await api("retry_failed_targets", {
                  ...query,
                  accountIds: [target.accountId],
                  creatorMode: review.creatorMode,
                  requestId: requestId(),
                });
              })
            }
          >
            <RotateCcw size={15} />
            {t("retryNow")}
          </button>
        </>
      )}
      <button type="button" className="text-btn" disabled={busy} onClick={refresh}>
        {t("refresh")}
      </button>
    </div>
  );
}
export function Detail({ id, close }: { id: string; close: () => void }) {
  const { brand, edit, inspect, t, language, refresh, notify, navigate, cloudRole } = useStudio();
  const canEdit = cloudRole !== "viewer";
  const query = { brandId: brand.id, postId: id };
  const { data: post, error, refetch } = useQuery<Post>("get_post_results", query);
  const waitingFor = useRef("");
  const { busy: acting, run } = useAction();
  const shown = useRef<Post>(undefined);
  const [outdated, setOutdated] = useState<Post>();
  // A change can raise the revision. Keep the buttons off until the new one is on screen.
  const busy = acting || (!!post && post === outdated);
  const [moving, setMoving] = useState(false),
    [timing, setTiming] = useState(() => initialTime(brand.timezone));
  const [resolve, setResolve] = useState<Target>(),
    [remoteId, setRemoteId] = useState("");
  const [issue, setIssue] = useState(""),
    // The version on screen when the form opened. Later changes must not be approved unseen.
    [repeating, setRepeating] = useState<Post>();
  useEffect(() => {
    shown.current = post;
  }, [post]);
  useEffect(() => {
    if (!post) return;
    const pending = post.targets.filter(({ state }) =>
      ["queued", "processing", "sending"].includes(state),
    );
    if (!pending.length) {
      if (waitingFor.current === post.id) refresh();
      waitingFor.current = "";
      return;
    }
    waitingFor.current = post.id;
    // The dashboard refreshes on visibility changes and every 30 seconds. Only poll this
    // post near its deadline. Refresh the rest of the dashboard once deliveries settle.
    if (pending.every((target) => target.blockedReason)) return;
    const queued = pending.every((target) => target.state === "queued");
    const until = queued && post.scheduledAt ? Date.parse(post.scheduledAt) - Date.now() : 0;
    if (until > 30000) return;
    const delay = pending.every((target) => target.state === "processing") ? 5000 : 1800;
    const timer = setTimeout(
      () => {
        if (!document.hidden) refetch();
      },
      Math.max(delay, until + 250),
    );
    return () => clearTimeout(timer);
  }, [post, refresh, refetch]);
  function perform(work: () => Promise<unknown>) {
    void run(async () => {
      setIssue("");
      try {
        if ((await work()) === false) return;
        setOutdated(shown.current);
        refresh();
        setResolve(undefined);
        setMoving(false);
      } catch (error) {
        setIssue(t((error as Error).message));
      }
    });
  }
  const base = { ...query, revision: post?.revision };
  const editable =
    canEdit &&
    post?.targets.every(
      (target) =>
        ["draft", "queued", "cancelled"].includes(target.state) ||
        (target.state === "action_required" &&
          !target.attempt &&
          !target.remoteId &&
          ["approval_revoked", "too_late"].includes(target.errorCode ?? "")),
    );
  return (
    <Modal title={t("postDetail")} close={close}>
      <div className="modal-body flow">
        {error ? (
          <p className="error">{error}</p>
        ) : !post ? (
          <Spinner />
        ) : resolve ? (
          <>
            <h3>{resolve.name}</h3>
            <div className="notice">{t("resolvedBody")}</div>
            <Group label={t("remoteId")}>
              <input
                value={remoteId}
                onChange={(event) => setRemoteId(event.target.value)}
                maxLength={180}
              />
            </Group>
            <div className="actions wrap">
              <button className="text-btn" onClick={() => setResolve(undefined)}>
                {t("back")}
              </button>
              <button
                className="secondary"
                disabled={busy || !!remoteId}
                onClick={() =>
                  perform(async () => {
                    if (window.confirm(t("resolvedBody")))
                      await api("resolve_target", {
                        ...base,
                        requestId: requestId(),
                        targetId: resolve.id,
                        resolution: "not_published",
                      });
                  })
                }
              >
                {t("not_published")}
              </button>
              <button
                className="primary"
                disabled={busy || !remoteId.trim()}
                onClick={() =>
                  perform(() =>
                    api("resolve_target", {
                      ...base,
                      requestId: requestId(),
                      targetId: resolve.id,
                      resolution: "published",
                      remoteId,
                    }),
                  )
                }
              >
                {t("published")}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="toolbar-row">
              <State value={post.state} />
              <small>
                {t("revision")} {post.revision}
              </small>
              <button aria-label={t("refresh")} className="icon-btn" onClick={refresh}>
                <RefreshCw size={16} />
              </button>
            </div>
            <div>
              <h2>{post.content.title}</h2>
              <p className="multiline">{post.content.text}</p>
            </div>
            <PostLabels post={post} />
            {post.content.mediaIds.length > 0 && (
              <div className="row wrap">
                {post.content.mediaIds.map((id) => (
                  <a key={id} href={"/api/media/" + id + "?original"} target="_blank" rel="noreferrer">
                    <MediaThumb id={id} />
                  </a>
                ))}
              </div>
            )}
            {post.scheduledAt && (
              <div>
                <div className="row wrap">
                  <CalendarDays size={16} />
                  {dateLabel(post.scheduledAt, language, post.timezone)} · {post.timezone}
                </div>
                {post.timezone !== "UTC" && (
                  <small>
                    {t("timeEquivalent")} ·{" "}
                    {new Date(post.scheduledAt).toISOString().slice(0, 16).replace("T", " ")}
                  </small>
                )}
              </div>
            )}
            {canEdit && (moving || post.targets.some((target) => target.state === "failed")) && (
              <UploadNotice contents={[post.content]} />
            )}
            <div className="choice-stack">
              {post.targets.map((target) => {
                const variant = effectiveContent(
                  post.content,
                  post.content.targets.find((item) => item.accountId === target.accountId)!,
                  target.network,
                );
                return (
                  <div key={target.id} className="delivery">
                    <div className="toolbar-row">
                      <div className="row">
                        <NetworkIcon network={target.network} size={26} />
                        <b>{target.name}</b>
                      </div>
                      <State value={target.state} />
                    </div>
                    {variant.title !== post.content.title && (
                      <strong dir="auto">{variant.title}</strong>
                    )}
                    {variant.text !== post.content.text && (
                      <p className="multiline" dir="auto">
                        {variant.text}
                      </p>
                    )}
                    {variant.mediaIds !== post.content.mediaIds && (
                      <div className="row wrap">
                        <small>
                          {t("otherMedia")} · {variant.mediaIds.length}
                        </small>
                        {variant.mediaIds.map((id) => (
                          <a
                            key={id}
                            href={"/api/media/" + id + "?original"}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <MediaThumb id={id} />
                          </a>
                        ))}
                      </div>
                    )}
                    {variant.coverId && (
                      <div className="row">
                        <MediaThumb id={variant.coverId} />
                        <small>{t("cover")}</small>
                      </div>
                    )}
                    <VariantSummary
                      network={target.network}
                      variant={variant}
                      direct={!!variant.privacy}
                    />
                    {target.blockedReason && (
                      <div className="notice wrap">
                        <span className="grow">{t(target.blockedReason)}</span>
                        <button
                          className="text-btn"
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            close();
                            navigate(
                              target.blockedReason?.startsWith("account_") ? "connections" : "settings",
                            );
                          }}
                        >
                          {t(target.blockedReason.startsWith("account_") ? "connections" : "settings")}
                        </button>
                      </div>
                    )}
                    {target.errorCode && (
                      <small className={target.state === "published" ? "warning" : undefined}>
                        {t(target.errorCode)}
                      </small>
                    )}
                    {target.network === "tiktok" &&
                      variant.text &&
                      ["processing", "action_required", "published"].includes(target.state) && (
                        <button
                          className="text-btn"
                          type="button"
                          onClick={() =>
                            perform(async () => {
                              await navigator.clipboard.writeText(variant.text);
                              notify(t("captionCopied"));
                              return false;
                            })
                          }
                        >
                          <Copy size={14} />
                          {t("copyCaption")}
                        </button>
                      )}
                    {target.nativeAt && target.state !== "published" && (
                      <p className="notice">{t("nativeSchedule")}</p>
                    )}
                    {target.remoteId && (
                      <small>
                        {t("remoteId")} · {target.remoteId}
                      </small>
                    )}
                    {target.state === "published" && !target.remoteId && (
                      <small>{t("receiptExpired")}</small>
                    )}
                    {target.publishedAt && (
                      <small>{dateLabel(target.publishedAt, language, brand.timezone)}</small>
                    )}
                    {!!target.metrics?.length && (
                      <div className="row wrap">
                        {target.metrics.map((sample) => (
                          <span
                            className="state"
                            key={sample.metric}
                            title={sample.source + " · " + sample.period}
                          >
                            {t(sample.metric)} · {sample.value.toLocaleString(language)}
                          </span>
                        ))}
                      </div>
                    )}
                    {!!target.metrics?.length && (
                      <details>
                        <summary>{t("metricsDetails")}</summary>
                        {target.metrics.map((sample) => (
                          <p key={sample.metric}>
                            <b>{t(sample.metric)}</b> · {sample.source} · {t(sample.unit)}
                            <br />
                            <small>
                              {t("reportingDay")} · {sample.period} · {t("capturedAt")} ·{" "}
                              {dateLabel(sample.collectedAt, language, brand.timezone)} ·{" "}
                              {brand.timezone}
                            </small>
                          </p>
                        ))}
                      </details>
                    )}
                    {target.remoteUrl?.startsWith("https://") && (
                      <a className="text-btn" target="_blank" rel="noreferrer" href={target.remoteUrl}>
                        {t("link")}
                        <ExternalLink size={14} />
                      </a>
                    )}
                    {target.attempts && target.attempts.length > 0 && (
                      <details>
                        <summary>
                          {t("attempts")} · {target.attempt}
                        </summary>
                        {target.attempts.map((attempt, index) => (
                          <small key={index}>
                            {dateLabel(attempt.startedAt, language, brand.timezone)} ·{" "}
                            {t(attempt.operation)} · {t(attempt.outcome || "pending")}
                          </small>
                        ))}
                      </details>
                    )}
                    {canEdit &&
                      target.state === "failed" &&
                      (target.network === "tiktok" && !brand.simulated ? (
                        <RetryTikTok
                          target={target}
                          post={post}
                          busy={busy}
                          perform={perform}
                          key={post.revision + "-" + target.attempt}
                        />
                      ) : (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() =>
                            perform(() =>
                              api("retry_failed_targets", {
                                ...base,
                                requestId: requestId(),
                                accountIds: [target.accountId],
                              }),
                            )
                          }
                        >
                          <RotateCcw size={15} />
                          {t("retryFailed")}
                        </button>
                      ))}
                    {canEdit &&
                      !target.remoteId &&
                      ["uncertain", "action_required"].includes(target.state) && (
                        <button className="secondary" onClick={() => setResolve(target)}>
                          {t("resolve")}
                        </button>
                      )}
                  </div>
                );
              })}
            </div>
            {!canEdit ? null : moving ? (
              <>
                <TimePicker timing={timing} change={setTiming} />
                <div className="actions">
                  <button className="secondary" onClick={() => setMoving(false)}>
                    {t("back")}
                  </button>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      perform(() =>
                        reserveSlot(
                          "reschedule_post",
                          {
                            ...query,
                            revision: post.revision,
                            requestId: requestId(),
                            at: instant(timing),
                            timezone: timing.zone,
                          },
                          t,
                        ),
                      )
                    }
                  >
                    {t("confirm")}
                  </button>
                </div>
              </>
            ) : (
              <div className="row wrap">
                {editable && (
                  <button className="primary" onClick={() => edit({ post })}>
                    <Edit3 size={15} />
                    {t("edit")}
                  </button>
                )}
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    perform(async () => {
                      const result = await api<{ postId: string }>("duplicate_post", {
                        ...query,
                        requestId: requestId(),
                      });
                      notify(t("draftSaved"));
                      inspect(result.postId);
                    })
                  }
                >
                  <Copy size={15} />
                  {t("duplicate")}
                </button>
                {!post.targets.some((target) => target.blockedReason) && (
                  <button className="secondary" onClick={() => setRepeating(post)}>
                    <Repeat size={15} />
                    {t("repeatPost")}
                  </button>
                )}
                {["draft", "cancelled"].includes(post.status) &&
                  post.targets.every((target) => !target.attempt && !target.attempts?.length) && (
                    <button
                      className="text-btn danger"
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(t("deleteDraftConfirm"))) return;
                        perform(async () => {
                          await api("delete_draft", { ...base, requestId: requestId() });
                          notify(t("draftDeleted"));
                          close();
                        });
                      }}
                    >
                      <Trash2 size={15} />
                      {t("deleteDraft")}
                    </button>
                  )}
                {(editable ||
                  post.targets.some(
                    (target) =>
                      target.nativeAt &&
                      ["processing", "uncertain", "action_required"].includes(target.state),
                  )) &&
                  post.status === "scheduled" && (
                    <>
                      {editable && (
                        <button
                          className="secondary"
                          onClick={() => {
                            if (
                              !brand.simulated &&
                              post.targets.some((target) => target.network === "tiktok")
                            )
                              return edit({ post });
                            if (post.scheduledAt)
                              setTiming(storedTiming(post.scheduledAt, post.timezone));
                            setMoving(true);
                          }}
                        >
                          {t("reschedule")}
                        </button>
                      )}
                      <button
                        className="text-btn danger"
                        disabled={busy}
                        onClick={() =>
                          perform(async () => {
                            if (window.confirm(t("cancelConfirm")))
                              await api("cancel_schedule", { ...base, requestId: requestId() });
                          })
                        }
                      >
                        <Ban size={15} />
                        {t("cancelSchedule")}
                      </button>
                    </>
                  )}
              </div>
            )}
          </>
        )}
        {issue && (
          <p role="alert" className="error">
            {issue}
          </p>
        )}
        {repeating && <RepeatForm post={repeating} close={() => setRepeating(undefined)} />}
      </div>
    </Modal>
  );
}
