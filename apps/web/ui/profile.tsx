"use client";
import { useId, useState } from "react";
import { ArrowRight, Check, Link2 } from "lucide-react";
import type { Account, Network } from "@loro/contracts/index";
import { Modal, NetworkIcon, Spinner, networkLabels, useStudio } from "./common";

type Candidate = { id: string; name: string; handle?: string; avatar?: string };
export type Selection = { network: Network; items: Candidate[]; pending: string; brandId: string };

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
}: {
  busy: boolean;
  lookup: (id: string) => void;
  onToggle?: (open: boolean) => void;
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
        <p id={hint}>{t("facebookIdHelp")}</p>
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
}: {
  selection: Selection;
  busy: boolean;
  close: () => void;
  confirm: (id: string) => void;
  lookup: (id: string) => void;
  error: string;
}) {
  const { t, brand } = useStudio();
  const { network, items } = selection;
  const single = items.length === 1;
  const [selected, setSelected] = useState(single ? items[0].id : "");
  const [lookingUp, setLookingUp] = useState(false);
  const [filter, setFilter] = useState("");
  const platform = networkLabels[network];
  const visible = items.filter((item) =>
    [item.name, item.handle, item.id].some((value) =>
      value?.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
    ),
  );
  const chosen = visible.find((item) => item.id === selected);
  const title = single
    ? t("confirmConnection")
    : t(network === "facebook" ? "selectPage" : "selectAccount");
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
            <details className="picker-reference">
              <summary>{t("showAccountId")}</summary>
              <code dir="ltr">{items[0].id}</code>
            </details>
          </div>
        ) : (
          <>
            {items.length > 5 && (
              <input
                type="search"
                aria-label={t("searchAccounts")}
                placeholder={t("searchAccounts")}
                value={filter}
                disabled={busy}
                onChange={(event) => {
                  setFilter(event.target.value);
                  setSelected("");
                }}
              />
            )}
            <div className="picker-list" role="radiogroup" aria-label={title}>
              {!visible.length && <p>{t("noMatches")}</p>}
              {visible.map((item) => (
                <label key={item.id} className="picker-option">
                  <input
                    type="radio"
                    name="identity"
                    value={item.id}
                    checked={selected === item.id}
                    disabled={busy}
                    onChange={() => setSelected(item.id)}
                  />
                  <Portrait name={item.name} src={inlinePhoto(item)} />
                  <span className="grow">
                    <b dir="auto">{item.name}</b>
                    <small dir="auto">{item.handle || item.id}</small>
                  </span>
                  <span className="picker-radio">{selected === item.id && <Check size={14} />}</span>
                </label>
              ))}
            </div>
          </>
        )}
        {network === "facebook" && (
          <FacebookPageLookup busy={busy} lookup={lookup} onToggle={setLookingUp} />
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
            disabled={!chosen || busy || lookingUp}
            onClick={() => chosen && confirm(chosen.id)}
          >
            {busy ? <Spinner /> : <Link2 size={18} />}
            {t(network === "youtube" ? "connectChannel" : "connectAccount")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
