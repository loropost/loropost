"use client";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Eye, EyeOff, MessageCircle, RefreshCw, Reply } from "lucide-react";
import {
  api,
  dateLabel,
  Empty,
  networkLabels,
  requestId,
  Spinner,
  useAction,
  useStudio,
} from "./common";
import "./planning.css";

type Comment = {
  id: string;
  parentId: string | null;
  author: string | null;
  text: string;
  createdAt: string;
  likes: number | null;
  hidden: boolean | null;
  own: boolean;
  answered: boolean;
  post: string | null;
  postId: string | null;
  url: string | null;
};
export function Comments() {
  const { brand, accounts, t, language, notify, navigate, inspect } = useStudio();
  const available = accounts.filter(
    (account) =>
      ["instagram", "facebook", "youtube"].includes(account.network) && account.state === "active",
  );
  const [selected, setSelected] = useState("");
  const accountId = available.find((account) => account.id === selected)?.id ?? available[0]?.id;
  const [state, setState] = useState<{ accountId: string; items?: Comment[]; error?: string }>();
  const [visit, setVisit] = useState(0),
    [open, setOpen] = useState(true),
    [replying, setReplying] = useState(""),
    [text, setText] = useState("");
  // The same request ID is reused after a connection problem, so it cannot post twice. Once the
  // server says that the network did not confirm, sending again is the owner's decision.
  const pending = useRef({ signature: "", id: "" });
  const { busy, run } = useAction();
  // Read on demand. The dashboard's periodic refresh would spend the network's quota.
  useEffect(() => {
    if (!accountId) return;
    const controller = new AbortController();
    setState(undefined);
    void api<{ items: Comment[] }>("list_comments", { brandId: brand.id, accountId }, controller.signal)
      .then(({ items }) => setState({ accountId, items }))
      .catch((error) => {
        if (!controller.signal.aborted) setState({ accountId, error: error.message });
      });
    return () => controller.abort();
  }, [brand.id, accountId, visit]);
  if (!accountId)
    return (
      <Empty icon={<MessageCircle />} title={t("noCommentAccounts")} detail={t("commentsHelp")}>
        <button className="primary" onClick={() => navigate("connections")}>
          {t("connections")}
        </button>
      </Empty>
    );
  const items = state?.accountId === accountId ? state.items : undefined;
  const threads = (items ?? []).filter((item) => !item.parentId && (!open || !item.answered));
  const send = (comment: Comment) =>
    run(async () => {
      const signature = JSON.stringify([accountId, comment.id, text]);
      if (pending.current.signature !== signature) pending.current = { signature, id: requestId() };
      await api("reply_to_comment", {
        brandId: brand.id,
        requestId: pending.current.id,
        accountId,
        commentId: comment.id,
        text,
      }).catch((error) => {
        if (error.message === "reply_unconfirmed") {
          pending.current = { signature: "", id: "" };
          setVisit((value) => value + 1);
        }
        throw error;
      });
      setReplying("");
      setText("");
      notify(t("replySent"));
      setVisit((value) => value + 1);
    });
  const hide = (comment: Comment, hidden: boolean) =>
    run(async () => {
      if (hidden && !window.confirm(t("hideCommentConfirm"))) return;
      await api("hide_comment", {
        brandId: brand.id,
        requestId: requestId(),
        accountId,
        commentId: comment.id,
        hidden,
      });
      notify(t(hidden ? "commentHidden" : "commentShown"));
      setVisit((value) => value + 1);
    });
  const entry = (comment: Comment, nested = false) => (
    <article
      className={"comment-entry" + (nested ? " reply" : "")}
      key={comment.id}
      aria-label={(comment.author ?? t("unknownAuthor")) + ": " + comment.text.slice(0, 60)}
    >
      <div className="row wrap">
        <b dir="auto">{comment.author ?? t("unknownAuthor")}</b>
        <small>{dateLabel(comment.createdAt, language, brand.timezone)}</small>
        {comment.own && <span className="state active">{t("yourReply")}</span>}
        {comment.hidden && <span className="state paused">{t("hiddenComment")}</span>}
        {!!comment.likes && (
          <small>
            {t("likes")} · {comment.likes.toLocaleString(language)}
          </small>
        )}
      </div>
      <p dir="auto">{comment.text}</p>
      {!nested && comment.post && (
        <small>
          {comment.postId ? (
            <button className="text-btn" onClick={() => inspect(comment.postId!)}>
              <span className="truncate">{comment.post}</span>
            </button>
          ) : (
            comment.post
          )}
        </small>
      )}
      <div className="row wrap">
        {!nested && (
          <button
            className="text-btn"
            onClick={() => {
              setReplying(replying === comment.id ? "" : comment.id);
              setText("");
            }}
          >
            <Reply size={15} />
            {t("replyComment")}
          </button>
        )}
        {!comment.own && comment.hidden !== true && (
          <button className="text-btn" disabled={busy} onClick={() => hide(comment, true)}>
            <EyeOff size={15} />
            {t("hideComment")}
          </button>
        )}
        {!comment.own && comment.hidden !== false && (
          <button className="text-btn" disabled={busy} onClick={() => hide(comment, false)}>
            <Eye size={15} />
            {t("showComment")}
          </button>
        )}
        {comment.url && (
          <a className="text-btn" href={comment.url} target="_blank" rel="noopener noreferrer">
            {t("link")}
            <ExternalLink size={14} />
          </a>
        )}
      </div>
      {replying === comment.id && (
        <form
          method="post"
          className="flow"
          onSubmit={(event) => {
            event.preventDefault();
            void send(comment);
          }}
        >
          <label className="field">
            <span>{t("replyText")}</span>
            <textarea
              required
              rows={3}
              maxLength={2200}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <div className="actions">
            <button className="primary" disabled={busy || !text.trim()}>
              {t("publishReply")}
            </button>
          </div>
        </form>
      )}
    </article>
  );
  return (
    <div className="flow">
      <div className="toolbar-row wrap">
        <div className="filters comment-filters">
          <select
            aria-label={t("account")}
            value={accountId}
            onChange={(event) => {
              setSelected(event.target.value);
              setReplying("");
            }}
          >
            {available.map((account) => (
              <option key={account.id} value={account.id}>
                {networkLabels[account.network]} · {account.name}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={open} onChange={(event) => setOpen(event.target.checked)} />
            {t("onlyUnanswered")}
          </label>
        </div>
        <button className="secondary" onClick={() => setVisit((value) => value + 1)}>
          <RefreshCw size={15} />
          {t("refresh")}
        </button>
      </div>
      <section className="card padded">
        {state?.error ? (
          <p className="error">{t(state.error)}</p>
        ) : !items ? (
          <Spinner />
        ) : threads.length ? (
          threads.map((thread) => (
            <div key={thread.id}>
              {entry(thread)}
              {items
                .filter((item) => item.parentId === thread.id)
                .reverse()
                .map((item) => entry(item, true))}
            </div>
          ))
        ) : (
          <Empty icon={<MessageCircle />} title={t(open ? "noUnanswered" : "noComments")} />
        )}
      </section>
      <small>{t("commentsHelp")}</small>
    </div>
  );
}
