"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Pause, Play, Plus, Unplug, RefreshCw, ArrowUpRight } from "lucide-react";
import type { Network, Account } from "@loro/contracts/index";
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
const ProviderGuides = dynamic(() => import("./guides").then((module) => module.ProviderGuides), {
  loading: () => <Spinner />,
});
type Candidate = { id: string; name: string };
export function Connections() {
  const { brand, accounts, t, notify, liveNetworks, refresh, language, providerGuides } = useStudio();
  const [adding, setAdding] = useState<Network>();
  const [flow, setFlow] = useState(""),
    [choices, setChoices] = useState<Candidate[]>([]);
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
      setError(t("connectFailed"));
      history.replaceState({}, "", "/#connections");
    }
    const pending = params.get("pending");
    if (!pending) return;
    void send<{ items: Candidate[] }>("/api/connect/choices", { pending, brandId })
      .then((data) => {
        setFlow(pending);
        setChoices(data.items);
      })
      .catch(() => setError(t("connectFailed")));
  }, [brandId]);
  const finish = () => {
    setFlow("");
    history.replaceState({}, "", "/#connections");
    refresh();
  };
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
      {!brand.simulated && (
        <div className="choice-stack">
          <PolicyLinks t={t} />
          <small>{t("networkDeletion")}</small>
        </div>
      )}

      {providerGuides ? <ProviderGuides connect={connect} busy={busy} fallback={cards} /> : cards}
      <section className="card">
        <div className="section-head">
          <h2>{t("accounts")}</h2>
          <button className="icon-btn framed" onClick={refresh} aria-label={t("refresh")}>
            <RefreshCw size={16} />
          </button>
        </div>
        {!accounts.length && <p className="padded">{t("connectHelp")}</p>}
        {capabilities.error && <p className="error">{capabilities.error}</p>}
        {accounts.map((item) => (
          <div key={item.id} className="connection-row">
            <NetworkIcon network={item.network} size={36} />
            <div className="grow">
              <b>{item.name}</b>
              <small>
                {networkLabels[item.network]} ·{" "}
                {brand.simulated ? t(item.behavior || "success") : t(item.syncError || "lastSync")}
                {item.lastSyncedAt
                  ? " · " + dateLabel(item.lastSyncedAt, language, brand.timezone)
                  : ""}
              </small>
              {accountAccess(item)}
            </div>
            <State value={item.state} />
            <div className="row">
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
      {flow && (
        <Modal title={t("selectAccount")} close={finish}>
          <div className="modal-body flow">
            {choices.map((item) => (
              <button
                key={item.id}
                className="choice"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await send("/api/connect/confirm", { brandId, pending: flow, identity: item.id });
                    notify(t("connected"));
                    finish();
                  })
                }
              >
                <span>
                  <b>{item.name}</b>
                  <small>{item.id}</small>
                </span>
                <Plus size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
