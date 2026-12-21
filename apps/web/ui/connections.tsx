"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Pause, Play, Plus, Unplug, RefreshCw, ArrowUpRight } from "lucide-react";
import type { Network, Account } from "@loro/contracts/index";
import { messages } from "./messages";
import {
  useStudio,
  useAction,
  useQuery,
  requestId,
  NetworkIcon,
  networks,
  networkLabels,
  Modal,
  api,
  send,
  Group,
  State,
  dateLabel,
  Spinner,
} from "./common";
import { PolicyLinks } from "./policy";
import { ProfileAvatar, ProfilePicker, type Selection } from "./profile";
import "./connections.css";
const ProviderGuides = dynamic(() => import("./guides").then((module) => module.ProviderGuides), {
  loading: () => <Spinner />,
});
export function Connections() {
  const { brand, accounts, t, notify, liveNetworks, refresh, language, providerGuides } = useStudio();
  const [adding, setAdding] = useState<Network>();
  const [selection, setSelection] = useState<Selection>();
  const [selectionError, setSelectionError] = useState("");
  const [error, setError] = useState("");
  const { busy, run } = useAction();
  const brandId = brand.id;
  const capabilities = useQuery<{
    items: {
      accountId: string;
      publishPermission: string;
      analyticsPermission: string;
      nativeSchedule: boolean;
      mode: string;
      requiresHuman: boolean;
    }[];
  }>("get_capabilities", { brandId }, !brand.simulated && accounts.length > 0);
  const permissions = new Map(capabilities.data?.items.map((item) => [item.accountId, item]));
  function accountAccess(account: Account) {
    const item = permissions.get(account.id);
    if (!item) return null;
    return (
      <details className="account-permissions">
        <summary>{t("permissionScope")}</summary>
        <small>
          {t("canDeliver")} · {t("permission_" + item.publishPermission)}
        </small>
        <small>
          {t("canMeasure")} · {t("permission_" + item.analyticsPermission)}
        </small>
        {item.nativeSchedule && <small>{t("nativeAllowed")}</small>}
        {item.requiresHuman && (
          <small>
            {t(item.mode === "inbox" ? "flowInbox" : "flowDirect")} · {t("personalChoice")}
          </small>
        )}
        {([item.publishPermission, item.analyticsPermission].includes("unverified") ||
          item.analyticsPermission === "missing") && <small>{t("permissionHint")}</small>}
        {[item.publishPermission, item.analyticsPermission].includes("missing") && (
          <button className="text-btn" disabled={busy} onClick={() => connect(account.network)}>
            {t("reviewLinked")}
          </button>
        )}
      </details>
    );
  }
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has("connectionError")) {
      const key = "connection_" + params.get("connectionError");
      setError(t(Object.hasOwn(messages, key) ? key : "connectFailed"));
      history.replaceState({}, "", "/#connections");
      return;
    }
    const pending = params.get("pending");
    if (!pending) return;
    const controller = new AbortController();
    void send<Pick<Selection, "network" | "items">>(
      "/api/connect/choices",
      { pending, brandId },
      controller.signal,
    )
      .then(({ network, items }) => {
        if (controller.signal.aborted) return;
        if (!items.length || !networks.includes(network)) throw new Error("no_accounts");
        setSelection({ network, items, pending, brandId });
        setSelectionError("");
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(t("connectFailed"));
      });
    return () => controller.abort();
  }, [brandId]);
  const finish = () => {
    setSelection(undefined);
    history.replaceState({}, "", "/#connections");
    refresh();
  };
  const confirmSelection = (identity: string) =>
    run(async () => {
      if (!selection || selection.brandId !== brandId) return;
      setSelectionError("");
      try {
        await send("/api/connect/confirm", { brandId, pending: selection.pending, identity });
        notify(t("connected"));
        finish();
      } catch (error) {
        setSelectionError(
          t(
            error instanceof Error && error.message === "account_already_connected"
              ? "account_already_connected"
              : "connectFailed",
          ),
        );
      }
    });
  const action = (item: Account, operation: "sync_account" | "pause_account" | "disconnect_account") =>
    run(async () => {
      if (
        operation === "disconnect_account" &&
        !confirm(`${networkLabels[item.network]} · ${item.name}\n\n${t("disconnectWarning")}`)
      )
        return;
      const result = await api(operation, {
        brandId,
        requestId: requestId(),
        accountId: item.id,
        ...(operation === "pause_account" ? { paused: item.state === "active" } : {}),
      });
      notify(
        t(
          result.revocationPending
            ? "revocationPending"
            : operation === "disconnect_account"
              ? "accountDisconnected"
              : operation === "sync_account"
                ? "syncQueued"
                : "saved",
        ),
      );
      refresh();
    });
  const connect = (network: Network) =>
    run(async () => {
      if (brand.simulated) {
        setAdding(network);
        return;
      }
      const { url } = await send<{ url: string }>("/api/connect/start", { network, brandId });
      location.assign(url);
    });
  const cards = (
    <div className="connection-grid">
      {networks.map((network) => {
        const enabled = brand.simulated || liveNetworks.includes(network);
        return (
          <section className="card connection" key={network}>
            <NetworkIcon network={network} size={38} />
            <h3>{networkLabels[network]}</h3>
            <button
              className="secondary"
              disabled={!enabled || busy}
              title={enabled ? t("connect") : t(providerGuides ? "missingKeys" : "unavailable")}
              onClick={() => connect(network)}
            >
              {enabled ? brand.simulated ? <Plus size={15} /> : <ArrowUpRight size={15} /> : null}
              {t(enabled ? "connect" : providerGuides ? "keysNeeded" : "unavailable")}
            </button>
          </section>
        );
      })}
    </div>
  );
  return (
    <div className="flow spacious">
      {error && <div className="error">{error}</div>}
      {!providerGuides && <p>{t(brand.simulated ? "sandboxHelp" : "linkHelp")}</p>}
      {accounts.length > 0 && (
        <section aria-labelledby="accounts-title" className="linked-platforms">
          <header className="linked-heading">
            <h2 id="accounts-title">{t("connectedAccounts")}</h2>
            <button
              type="button"
              className="icon-btn framed"
              onClick={refresh}
              title={t("refresh")}
              aria-label={t("refresh")}
            >
              <RefreshCw size={16} />
            </button>
          </header>
          {capabilities.error && <p className="error">{capabilities.error}</p>}
          {networks.map((network) => {
            const members = accounts.filter((account) => account.network === network);
            if (!members.length) return null;
            return (
              <section
                key={network}
                className="card platform-group"
                aria-labelledby={"group-" + network}
              >
                <header className="platform-heading">
                  <NetworkIcon network={network} size={30} />
                  <h3 id={"group-" + network}>{networkLabels[network]}</h3>
                  <span className="platform-count">{members.length}</span>
                  {(brand.simulated || liveNetworks.includes(network)) && (
                    <button
                      className="text-btn"
                      type="button"
                      disabled={busy}
                      onClick={() => connect(network)}
                      aria-label={t("addAccount") + " · " + networkLabels[network]}
                    >
                      <Plus size={16} />
                      {t("addAccount")}
                    </button>
                  )}
                </header>
                {members.map((item) => (
                  <div key={item.id} className="connection-row" role="group" aria-label={item.name}>
                    <ProfileAvatar account={item} brandId={brandId} />
                    <div className="account-identity">
                      <b dir="auto">{item.name}</b>
                      {item.handle && <small dir="auto">{item.handle}</small>}
                      {accountAccess(item)}
                    </div>
                    <div className="account-activity">
                      <State value={item.state} />
                      <small>
                        {brand.simulated
                          ? t(item.behavior || "success")
                          : item.syncError
                            ? t(item.syncError)
                            : item.lastSyncedAt
                              ? t("lastSync") +
                                " · " +
                                dateLabel(item.lastSyncedAt, language, brand.timezone)
                              : t("awaitingSync")}
                      </small>
                    </div>
                    <div className="row account-actions">
                      {["active", "paused"].includes(item.state) ? (
                        <>
                          <button
                            className="icon-btn framed"
                            aria-label={t("sync")}
                            title={t("sync")}
                            disabled={busy || item.state !== "active"}
                            onClick={() => action(item, "sync_account")}
                          >
                            <RefreshCw size={16} />
                          </button>
                          <button
                            className="icon-btn framed"
                            aria-label={t(item.state === "paused" ? "resume" : "pause")}
                            title={t(item.state === "paused" ? "resume" : "pause")}
                            onClick={() => action(item, "pause_account")}
                            disabled={busy}
                          >
                            {item.state === "paused" ? <Play size={16} /> : <Pause size={16} />}
                          </button>
                        </>
                      ) : (
                        !brand.simulated && (
                          <button className="secondary" onClick={() => connect(item.network)}>
                            {t("reconnect")}
                          </button>
                        )
                      )}
                      <button
                        className="icon-btn danger"
                        disabled={busy}
                        title={t("disconnect")}
                        aria-label={t("disconnect")}
                        onClick={() => action(item, "disconnect_account")}
                      >
                        <Unplug size={17} />
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            );
          })}
        </section>
      )}
      {providerGuides ? <ProviderGuides connect={connect} busy={busy} fallback={cards} /> : cards}
      {!accounts.length && (
        <section className="card empty-connections">
          <h2>{t("noAccounts")}</h2>
          <p>{t("connectHelp")}</p>
        </section>
      )}
      {!brand.simulated && (
        <div className="choice-stack connection-policy">
          <PolicyLinks t={t} />
          <small>{t("networkDeletion")}</small>
        </div>
      )}
      {adding && (
        <Modal
          title={t("addAccount") + " · " + networkLabels[adding]}
          close={() => setAdding(undefined)}
        >
          <form
            method="post"
            className="modal-body flow"
            onSubmit={(event) => {
              event.preventDefault();
              const input = Object.fromEntries(new FormData(event.currentTarget));
              void run(async () => {
                await api("add_simulated_account", {
                  brandId,
                  network: adding,
                  requestId: requestId(),
                  ...input,
                });
                setAdding(undefined);
                refresh();
                notify(t("connected"));
              });
            }}
          >
            <Group label={t("name")}>
              <input
                name="name"
                required
                maxLength={80}
                defaultValue={brand.name + " · " + networkLabels[adding]}
              />
            </Group>
            <Group label={t("behavior")}>
              <select name="behavior">
                {["success", "fail_once", "manual", "ambiguous", "slow", "lost_reply"].map((option) => (
                  <option key={option} value={option}>
                    {t(option)}
                  </option>
                ))}
              </select>
            </Group>
            <button className="primary" disabled={busy}>
              {t("addAccount")}
            </button>
          </form>
        </Modal>
      )}
      {selection && selection.brandId === brandId && (
        <ProfilePicker
          key={selection.pending}
          selection={selection}
          busy={busy}
          close={finish}
          confirm={confirmSelection}
          error={selectionError}
        />
      )}
    </div>
  );
}
