"use client";
import { useEffect, useState } from "react";
import { Pause, Play, Plus, Unplug, RefreshCw, ArrowUpRight } from "lucide-react";
import type { Network, Account } from "@loro/contracts/index";
import {
  useStudio,
  useAction,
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
} from "./common";
type Candidate = { id: string; name: string };
export function Connections() {
  const { brand, accounts, t, notify, liveNetworks, refresh, language } = useStudio();
  const [adding, setAdding] = useState<Network>();
  const [flow, setFlow] = useState(""),
    [choices, setChoices] = useState<Candidate[]>([]);
  const [error, setError] = useState("");
  const { busy, run } = useAction();
  const brandId = brand.id;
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
      if (operation === "disconnect_account" && !confirm(t("disconnectWarning"))) return;
      await api(operation, {
        brandId,
        requestId: requestId(),
        accountId: item.id,
        ...(operation === "pause_account" ? { paused: item.state === "active" } : {}),
      });
      notify(t(operation === "sync_account" ? "syncQueued" : "saved"));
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
  return (
    <div className="flow spacious">
      {error && <div className="error">{error}</div>}
      <p>{t(brand.simulated ? "sandboxHelp" : "linkHelp")}</p>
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
                title={enabled ? t("connect") : t("missingKeys")}
                onClick={() => connect(network)}
              >
                {enabled ? brand.simulated ? <Plus size={15} /> : <ArrowUpRight size={15} /> : null}
                {t(enabled ? "connect" : "keysNeeded")}
              </button>
            </section>
          );
        })}
      </div>
      <section className="card">
        <div className="section-head">
          <h2>{t("accounts")}</h2>
          <button className="icon-btn framed" onClick={refresh} aria-label={t("refresh")}>
            <RefreshCw size={16} />
          </button>
        </div>
        {!accounts.length && <p className="padded">{t("connectHelp")}</p>}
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
              {item.state !== "disconnected" && (
                <button
                  className="icon-btn danger"
                  disabled={busy}
                  title={t("disconnect")}
                  aria-label={t("disconnect")}
                  onClick={() => action(item, "disconnect_account")}
                >
                  <Unplug size={17} />
                </button>
              )}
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
