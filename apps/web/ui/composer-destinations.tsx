"use client";
import { memo, useState } from "react";
import { Check, Info, SlidersHorizontal, TriangleAlert } from "lucide-react";
import type { Account, Variant } from "@loro/contracts/index";
import { NetworkIcon, networkLabels, useStudio } from "./common";
import { ProfileAvatar } from "./profile";

export function AccountBadge({ account }: { account: Account }) {
  const { brand } = useStudio();
  return (
    <span className="destination-photo" aria-hidden="true">
      <ProfileAvatar account={account} brandId={brand.id} />
      <NetworkIcon network={account.network} size={17} />
    </span>
  );
}

export const Destinations = memo(function Destinations({
  targets,
  toggle,
  editing,
  edit,
}: {
  targets: Variant[];
  toggle: (id: string) => void;
  editing?: string;
  edit: (id?: string) => void;
}) {
  const { t, brand, allAccounts, directTikTok } = useStudio();
  const [query, setQuery] = useState("");
  const selected = new Map(targets.map((target) => [target.accountId, target]));
  const accounts = allAccounts.filter(
    (account) => account.state === "active" || selected.has(account.id),
  );
  const filter = accounts.length > 6 ? query.trim().toLowerCase() : "";
  const matches = filter
    ? accounts.filter((account) =>
        [account.name, account.handle, networkLabels[account.network]].some((value) =>
          value?.toLowerCase().includes(filter),
        ),
      )
    : accounts;
  const missing = new Set(
    accounts
      .filter((account) => {
        const target = selected.get(account.id);
        return (
          !brand.simulated &&
          account.state === "active" &&
          target &&
          ((account.network === "youtube" &&
            (!target.privacy || target.madeForKids === undefined || target.synthetic === undefined)) ||
            (account.network === "tiktok" &&
              directTikTok &&
              (!target.privacy || (target.commercial && !target.ownBrand && !target.branded))))
        );
      })
      .map((account) => account.id),
  );
  const atLimit = targets.length >= 32;
  return (
    <aside className="composer-destinations" tabIndex={-1} aria-label={t("targets")}>
      <div className="composer-line">
        <h3>{t("targets")}</h3>
        <span className="destination-count" aria-live="polite">
          {targets.length} / {accounts.length}
        </span>
      </div>
      {accounts.length > 6 && (
        <input
          type="search"
          value={query}
          aria-label={t("searchAccounts")}
          placeholder={t("searchAccounts")}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <div className="destination-list">
        {!matches.length && <p>{t(accounts.length ? "noMatches" : "noAccounts")}</p>}
        {matches.map((account) => {
          const target = selected.get(account.id);
          const network = networkLabels[account.network];
          const pending = missing.has(account.id);
          const custom =
            target &&
            Object.entries(target).some(([key, value]) => key !== "accountId" && value !== undefined);
          const handle = account.handle && account.handle !== account.name ? account.handle : null;
          const disconnected = account.state === "disconnected";
          const label = [account.name, network, handle, disconnected && t("remove")]
            .filter(Boolean)
            .join(" · ");
          return (
            <div
              key={account.id}
              className={
                "destination-entry" +
                (target ? " selected" : "") +
                (account.id === editing ? " editing" : "")
              }
            >
              <button
                type="button"
                className="destination-toggle"
                title={label}
                aria-label={label}
                aria-pressed={!!target}
                disabled={!target && atLimit}
                onClick={() => toggle(account.id)}
              >
                {!disconnected && (
                  <span className="destination-check" aria-hidden="true">
                    {target && <Check size={13} />}
                  </span>
                )}
                <AccountBadge account={account} />
                <span className="destination-copy">
                  <b dir="auto">{account.name}</b>
                  <small className="truncate" dir="auto">
                    {custom ? t("editedPost") : handle || network}
                  </small>
                </span>
                {disconnected && <b className="remove-destination danger">{t("remove")}</b>}
              </button>
              {target && !disconnected && (
                <button
                  type="button"
                  className={"destination-edit" + (pending ? " pending" : "")}
                  aria-label={[
                    t("editAccountPost"),
                    label,
                    t(pending ? "needsSettings" : "settings"),
                  ].join(" · ")}
                  title={t("customize") + " · " + account.name}
                  aria-pressed={account.id === editing}
                  onClick={() => edit(account.id === editing ? undefined : account.id)}
                >
                  <SlidersHorizontal size={15} />
                  <span>{t(pending ? "needsSettings" : "settings")}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
      {atLimit && <small>{t("targetLimit")}</small>}
      {accounts.some((account) => account.state !== "disconnected" && selected.has(account.id)) && (
        <div className={"destination-tip" + (missing.size ? " warning" : "")}>
          {missing.size ? <TriangleAlert size={16} /> : <Info size={16} />}
          <span>
            {t(
              missing.size
                ? accounts.some((account) => account.network === "tiktok" && missing.has(account.id))
                  ? "creatorSettings"
                  : "youtubeSettings"
                : "perAccountHint",
            )}
          </span>
        </div>
      )}
    </aside>
  );
});
