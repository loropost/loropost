"use client";
import { useState } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { ExternalLink, Image as ImageIcon, Play, Plus, TriangleAlert } from "lucide-react";
import type { Post } from "@loro/contracts/index";
import { localTime } from "@loro/contracts/time";
import { dateLabel, Modal, NetworkIcon, networkLabels, State, useStudio } from "./common";
import { LabelChip } from "./label-chip";

// Use the chosen cover, then the file itself, then the cover stored by the network.
function Preview({ post, play }: { post: Post; play: () => void }) {
  const { brand, t } = useStudio();
  const [failed, setFailed] = useState(0);
  const media =
    post.content.coverId ?? post.content.mediaIds[0] ?? post.content.targets[0]?.mediaIds?.[0];
  const sources = [
    ...(media ? ["/api/media/" + media] : []),
    ...post.targets.flatMap((target) =>
      target.state === "published" && target.remoteId
        ? [
            "/api/posts/thumbnail?" +
              new URLSearchParams({
                brandId: brand.id,
                accountId: target.accountId,
                remoteId: target.remoteId,
              }),
          ]
        : [],
    ),
  ];
  const picture = sources[failed] ? (
    <img alt="" src={sources[failed]} loading="lazy" onError={() => setFailed(failed + 1)} />
  ) : (
    <ImageIcon size={20} aria-hidden="true" />
  );
  if (!post.videoId) return <span className="agenda-preview">{picture}</span>;
  return (
    <button
      className="agenda-preview"
      aria-label={t("playVideo")}
      title={t("playVideo")}
      onClick={play}
    >
      {picture}
      <i>
        <Play size={14} fill="currentColor" aria-hidden="true" />
      </i>
    </button>
  );
}

function Entry({ post }: { post: Post }) {
  const { brand, inspect, language, t } = useStudio();
  const [playing, setPlaying] = useState(false);
  const blocked = post.targets.find((target) => target.blockedReason);
  const { title, text } = post.content;
  return (
    <article className="agenda-row">
      <Preview post={post} play={() => setPlaying(true)} />
      <time dateTime={post.scheduledAt}>
        {post.scheduledAt
          ? dateLabel(post.scheduledAt, language, brand.timezone, {
              hour: "2-digit",
              minute: "2-digit",
            })
          : t("draft")}
      </time>
      <button className="agenda-text" onClick={() => inspect(post.id)}>
        <b dir="auto">{title || text || t("posts")}</b>
        {title && text && <span dir="auto">{text}</span>}
        {blocked?.blockedReason && (
          <small className="warning">
            <TriangleAlert size={12} aria-hidden="true" /> {t(blocked.blockedReason)} · {blocked.name}
          </small>
        )}
      </button>
      <div className="agenda-side">
        <div className="agenda-networks">
          {post.targets.map((target) =>
            target.remoteUrl?.startsWith("https://") ? (
              <a
                key={target.id}
                href={target.remoteUrl}
                target="_blank"
                rel="noreferrer noopener"
                title={t("openPublished") + " " + networkLabels[target.network] + " · " + target.name}
              >
                <NetworkIcon network={target.network} size={24} />
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            ) : (
              <span key={target.id} title={target.name + " · " + t(target.state)}>
                <NetworkIcon network={target.network} size={24} />
              </span>
            ),
          )}
        </div>
        <State value={blocked && post.state === "queued" ? "blockedStatus" : post.state} />
        {post.labels.length > 0 && (
          <div className="row wrap">
            {post.labels.slice(0, 3).map((label) => (
              <LabelChip key={label.id} label={label} />
            ))}
          </div>
        )}
      </div>
      {playing && (
        <Modal title={title || t("playVideo")} close={() => setPlaying(false)}>
          <div className="modal-body agenda-player">
            <video src={`/api/media/${post.videoId}?original`} controls autoPlay playsInline />
          </div>
        </Modal>
      )}
    </article>
  );
}

function Day({ date, posts }: { date: string; posts: Post[] }) {
  const { accounts, brand, edit, language, navigate, t } = useStudio();
  const today = Temporal.Now.plainDateISO(brand.timezone);
  const away = date ? Temporal.PlainDate.from(date).since(today).days : undefined;
  const near = { "-1": "yesterday", "0": "today", "1": "tomorrow" }[String(away)];
  const other = date.slice(0, 4) !== String(today.year);
  return (
    <section className={"agenda-day" + (away === 0 ? " is-today" : "")}>
      <header>
        <h3>
          {near && <span>{t(near)}</span>}
          {date
            ? dateLabel(date + "T12:00Z", language, "UTC", {
                weekday: "long",
                day: "numeric",
                month: "long",
                ...(other ? { year: "numeric" } : {}),
              })
            : t("withoutDate")}
        </h3>
        <small>
          {posts.length} {t(posts.length === 1 ? "onePost" : "manyPosts")}
        </small>
        {away !== undefined && away >= 0 && (
          <button
            className="icon-btn"
            aria-label={t("newPost")}
            title={t("newPost")}
            onClick={() => (accounts.length ? edit({ date }) : navigate("connections"))}
          >
            <Plus size={16} />
          </button>
        )}
      </header>
      {posts.map((post) => (
        <Entry key={post.id} post={post} />
      ))}
    </section>
  );
}

export function Agenda({
  posts,
  newest,
  folded,
}: {
  posts: Post[];
  newest: boolean;
  // Start at today and keep the days that already passed one click away.
  folded: boolean;
}) {
  const { brand, t } = useStudio();
  const today = Temporal.Now.plainDateISO(brand.timezone).toString();
  const groups = new Map<string, Post[]>();
  for (const post of posts) {
    const key = post.scheduledAt ? localTime(post.scheduledAt, brand.timezone).slice(0, 10) : "";
    groups.set(key, [...(groups.get(key) ?? []), post]);
  }
  const days = [...groups].sort(
    ([a], [b]) => Number(!!a) - Number(!!b) || (newest ? -1 : 1) * a.localeCompare(b),
  );
  const isPast = ([date]: [string, Post[]]) => !!date && date < today;
  const past = days.filter(isPast);
  const fold = folded && past.length > 0 && past.length < days.length;
  const show = (list: typeof days) =>
    list.map(([date, items]) => (
      <Day
        key={date}
        date={date}
        posts={[...items].sort((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""))}
      />
    ));
  return (
    <div className="agenda">
      {fold && (
        <details>
          <summary>
            {t("earlierDays")} ({past.length})
          </summary>
          {show(past)}
        </details>
      )}
      {show(fold ? days.filter((entry) => !isPast(entry)) : days)}
    </div>
  );
}
