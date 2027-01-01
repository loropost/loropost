"use client";
import { useId, useState } from "react";
import { ArrowRight, Check, Link2 } from "lucide-react";
import type { Account } from "@loro/contracts/index";
import type { AccountChoices } from "@loro/providers/accounts";
import { Modal, NetworkIcon, Spinner, networkLabels, useStudio } from "./common";

type Candidate = AccountChoices["items"][number];
export type Selection = AccountChoices & { pending: string; brandId: string };

function Portrait({ name, src }: { name: string; src?: string }) {
  const [failed, setFailed] = useState<string>();
  const initials = (
    name.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []
  )
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toUpperCase();
  return (
    <span className="account-portrait" aria-hidden="true">
      {src && failed !== src ? (
        <img
          alt=""
          src={src}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(src)}
        />
      ) : (
        <span>{initials || "?"}</span>
      )}
    </span>
  );
}

export function ProfileAvatar({ account, brandId }: { account: Account; brandId: string }) {
  const src = account.avatarVersion
    ? "/api/connect/avatar?" +
      new URLSearchParams({ brandId, accountId: account.id, v: account.avatarVersion })
    : undefined;
  return <Portrait name={account.name} src={src} />;
}

function inlinePhoto(item: Candidate) {
  return item.avatar ? "data:image/webp;base64," + item.avatar : undefined;
}

export function FacebookPageLookup({
  busy,
  lookup,
  onToggle,
  hasSelection = false,
}: {
  busy: boolean;
  lookup: (id: string) => void;
  onToggle?: (open: boolean) => void;
  hasSelection?: boolean;
}) {
  const { t } = useStudio();
  const hint = useId();
  return (
    <details className="facebook-lookup" onToggle={(event) => onToggle?.(event.currentTarget.open)}>
      <summary>{t("facebookMissing")}</summary>
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get("facebookPageId");
          if (!busy && typeof value === "string" && /^[1-9]\d{4,24}$/.test(value)) lookup(value);
        }}
      >
        <p id={hint}>
          {t("facebookIdHelp")}
          {hasSelection && <strong> {t("facebookNewLogin")}</strong>}
        </p>
        <label>
          {t("facebookPageId")}
          <input
            aria-describedby={hint}
            name="facebookPageId"
            dir="ltr"
            type="text"
            inputMode="numeric"
            pattern="[1-9][0-9]{4,24}"
            maxLength={25}
            autoComplete="off"
            disabled={busy}
            required
          />
        </label>
        <button type="submit" className="secondary" disabled={busy}>
          {t("facebookLookup")}
        </button>
      </form>
    </details>
  );
}

export function ProfilePicker({
  selection,
  busy,
  close,
  confirm,
  lookup,
  error,
  clearError,
}: {
  selection: Selection;
  busy: boolean;
  close: () => void;
  confirm: (id: string | string[]) => void;
  lookup: (id: string) => void;
  error: string;
  clearError: () => void;
}) {
  const { t, brand } = useStudio();
  const { network, items } = selection;
  const single = items.length === 1;
  const multiple = network === "facebook" && !single;
  const [selected, setSelected] = useState(
    () => new Set(single && items[0].connection !== "other_brand" ? [items[0].id] : []),
  );
  const [review, setReview] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [filter, setFilter] = useState("");
  const platform = networkLabels[network];
  const query = filter.trim().toLocaleLowerCase();
  const visible = items.filter((item) =>
    review
      ? selected.has(item.id)
      : [item.name, item.handle, item.id].some((value) => value?.toLocaleLowerCase().includes(query)),
  );
  const newPages = visible.filter((item) => !item.connection);
  const allNewSelected = newPages.every((item) => selected.has(item.id));
  const renewing = items.some((item) => item.connection && selected.has(item.id));
  function choose(pages: Candidate[], checked: boolean) {
    if (error) clearError();
    const next = new Set(multiple ? selected : []);
    for (const page of pages) {
      if (checked) next.add(page.id);
      else next.delete(page.id);
    }
    if (!next.size) setReview(false);
    setSelected(next);
  }
  const title = single ? t("confirmConnection") : t(multiple ? "selectPages" : "selectAccount");
  const action = multiple
    ? t(
        selected.size === 1 ? "connectOnePage" : selected.size ? "connectPageCount" : "connectPages",
      ).replace("{n}", String(selected.size))
    : t(network === "youtube" ? "connectChannel" : "connectAccount");
  return (
    <Modal
      title={title}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="profile-picker">
        {single ? (
          <div className="picker-highlight">
            <div className="picker-portrait">
              <Portrait name={items[0].name} src={inlinePhoto(items[0])} />
              <NetworkIcon network={network} size={32} />
            </div>
            <h3 dir="auto">{items[0].name}</h3>
            {items[0].handle && <p dir="auto">{items[0].handle}</p>}
            {items[0].connection && (
              <p>
                {t(
                  items[0].connection === "other_brand"
                    ? "account_already_connected"
                    : items[0].connection,
                )}
              </p>
            )}
            <details className="picker-reference">
              <summary>{t("showAccountId")}</summary>
              <code dir="ltr">{items[0].id}</code>
            </details>
          </div>
        ) : (
          <>
            {items.length > 5 && !review && (
              <input
                type="search"
                aria-label={t("searchAccounts")}
                placeholder={t("searchAccounts")}
                value={filter}
                disabled={busy}
                onChange={(event) => {
                  setFilter(event.target.value);
                  if (!multiple) setSelected(new Set());
                }}
              />
            )}
            {multiple && (
              <div className="picker-tools">
                {review ? (
                  <button
                    type="button"
                    className="text-btn"
                    disabled={busy}
                    onClick={() => choose(visible, false)}
                  >
                    {t("clearPageSelection")}
                  </button>
                ) : (
                  newPages.length > 0 && (
                    <button
                      type="button"
                      className="text-btn"
                      disabled={busy}
                      onClick={() => choose(newPages, !allNewSelected)}
                    >
                      {t(
                        allNewSelected
                          ? query
                            ? "unselectNewMatches"
                            : "unselectNewPages"
                          : query
                            ? "selectNewMatches"
                            : "selectNewPages",
                      )}
                    </button>
                  )
                )}
                <button
                  type="button"
                  className="text-btn"
                  disabled={busy || !selected.size}
                  onClick={() => {
                    setReview(!review);
                    setFilter("");
                  }}
                  aria-live="polite"
                >
                  {review
                    ? t("showAllPages")
                    : t("reviewPageCount").replace("{n}", String(selected.size))}
                </button>
              </div>
            )}
            <div className="picker-list" role={multiple ? "group" : "radiogroup"} aria-label={title}>
              {!visible.length && <p>{t("noMatches")}</p>}
              {visible.map((item) => (
                <label key={item.id} className="picker-option">
                  <input
                    type={multiple ? "checkbox" : "radio"}
                    name={multiple ? "identities" : "identity"}
                    value={item.id}
                    checked={selected.has(item.id)}
                    disabled={busy || item.connection === "other_brand"}
                    onChange={(event) => choose([item], event.target.checked)}
                  />
                  <Portrait name={item.name} src={inlinePhoto(item)} />
                  <span className="grow">
                    <b dir="auto">{item.name}</b>
                    <small dir="auto">{item.handle || item.id}</small>
                    {item.connection && (
                      <small className="picker-status">
                        {t(item.connection === "other_brand" ? "pageElsewhere" : item.connection)}
                      </small>
                    )}
                  </span>
                  <span className="picker-radio" aria-hidden="true">
                    {selected.has(item.id) && <Check size={14} />}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        {renewing && <small className="picker-note">{t("renewSelectedPages")}</small>}
        {network === "facebook" && (
          <FacebookPageLookup
            busy={busy}
            lookup={lookup}
            onToggle={setLookingUp}
            hasSelection={multiple && selected.size > 0}
          />
        )}
        <div className="picker-destination">
          <span>
            <NetworkIcon network={network} size={23} />
            {platform}
          </span>
          <ArrowRight size={17} aria-hidden="true" />
          <span>
            <small>{t("brand")}</small>
            <b dir="auto">{brand.name}</b>
          </span>
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="picker-actions">
          <button type="button" className="secondary" disabled={busy} onClick={close}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className="primary"
            disabled={!selected.size || busy || lookingUp}
            onClick={() => {
              const ids = [...selected];
              if (ids.length) confirm(multiple ? ids : ids[0]);
            }}
          >
            {busy ? <Spinner /> : <Link2 size={18} />}
            {action}
          </button>
        </div>
      </div>
    </Modal>
  );
}
