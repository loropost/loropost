"use client";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Pause, Play, Plus, Unplug, RefreshCw, ArrowUpRight } from "lucide-react";
import type { Network, Account } from "@loro/contracts/index";
import type { OperatorPolicy } from "@loro/core/policies";
import { messages } from "./messages";
import {
  useStudio,
  useAction,
  ApiError,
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
import { PolicyLinks, PolicyProvider } from "./policy";
import { FacebookPageLookup, ProfileAvatar, ProfilePicker, type Selection } from "./profile";
import "./connections.css";
const ProviderGuides = dynamic(() => import("./guides").then((module) => module.ProviderGuides), {
  loading: () => <Spinner />,
});
const InstagramSetup = dynamic(
  () => import("./guides/instagram").then((module) => module.InstagramSetup),
  { loading: () => <Spinner /> },
);
type PolicyReview = {
  policy: OperatorPolicy;
  brandId: string;
  retry: (accepted: string) => void;
};
function ReviewPolicies({
  review,
  close,
  busy,
}: {
  review: PolicyReview;
  close: () => void;
  busy: boolean;
}) {
  const { t } = useStudio();
  const [accepted, change] = useState<string>();
  return (
    <Modal title={t("policyReviewTitle")} close={close}>
      <form
        method="post"
        className="modal-body flow connection-review"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && accepted && accepted === review.policy.fingerprint) review.retry(accepted);
        }}
      >
        <div className="row">
          <NetworkIcon network="youtube" size={30} />
          <strong>YouTube</strong>
        </div>
        <p>{t("policyReviewDetails")}</p>
        <PolicyProvider policy={review.policy}>
          <PolicyLinks t={t} consent={{ accepted, change }} />
        </PolicyProvider>
        <button className="primary" disabled={busy || !accepted}>
          {t("policyReviewContinue")} <ArrowUpRight size={16} />
        </button>
      </form>
    </Modal>
  );
}
function TikTokSetup({
  close,
  proceed,
  busy,
}: {
  close: () => void;
  proceed: () => void;
  busy: boolean;
}) {
  const { t } = useStudio();
  return (
    <Modal title={t("tiktokMore")} close={close}>
      <div className="modal-body flow connection-review">
        <div className="row">
          <NetworkIcon network="tiktok" size={30} />
          <strong>{t("tiktokSandboxTitle")}</strong>
        </div>
        <p>{t("tiktokSandboxContext")}</p>
        <ol>
          {["tiktokSandboxSelect", "tiktokSandboxAdd", "tiktokSandboxReturn"].map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
        <small>{t("tiktokSandboxWait")}</small>
        <a
          className="secondary"
          target="_blank"
          rel="noreferrer"
          href="https://developers.tiktok.com/portal/apps"
        >
          {t("tiktokOpen")} <ArrowUpRight size={16} />
        </a>
        <button className="primary" type="button" onClick={proceed} disabled={busy}>
          {t("tiktokProceed")} <ArrowUpRight size={16} />
        </button>
      </div>
    </Modal>
  );
}
export const expiring = (account: Account) =>
  !!account.renewBy && Date.parse(account.renewBy) < Date.now() + 7 * 86400000;
export function Connections() {
  const { brand, accounts, t, notify, liveNetworks, refresh, language, providerGuides, brands } =
    useStudio();
  const [adding, setAdding] = useState<Network>();
  const [review, setReview] = useState<PolicyReview>();
  const [tiktokSetup, setTikTokSetup] = useState<{ target: string; source: string }>();
  const [instagramTarget, setInstagramTarget] = useState<string>();
  const [selection, setSelection] = useState<Selection>();
  const [selectionError, setSelectionError] = useState("");
  const [error, setError] = useState("");
  const { busy, run } = useAction();
  const brandId = brand.id;
  function needsReview(error: unknown, retry: PolicyReview["retry"]) {
    if (!(error instanceof ApiError) || error.code !== "policy_consent_required") return false;
    const policy = error.fields as OperatorPolicy | undefined;
    if (!policy?.fingerprint || !policy.privacy || !policy.terms) return false;
    setReview({ policy, brandId, retry });
    return true;
  }
  const capabilities = useQuery<{
    items: {
      accountId: string;
      publishPermission: string;
      analyticsPermission: string;
      commentPermission: string;
      coverPermission: string;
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
        <small>
          {t("canComment")} · {t("permission_" + item.commentPermission)}
        </small>
        <small>
          {t("canCover")} · {t("permission_" + item.coverPermission)}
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
          <button className="text-btn" disabled={busy} onClick={() => reconnect(account.network)}>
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
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(
            t(
              error instanceof ApiError && error.code === "invalid_state"
                ? "connection_expired"
                : "connectFailed",
            ),
          );
      });
    return () => controller.abort();
  }, [brandId]);
  const finish = () => {
    setSelection(undefined);
    history.replaceState({}, "", "/#connections");
    refresh();
  };
  function connectionError(error: unknown, batch: boolean) {
    if (!(error instanceof ApiError)) return t("connectFailed");
    const { code, fields } = error;
    if (code === "invalid_state") return t("connection_expired");
    if (code === "accounts_quota" && batch) {
      const available = (fields as { available?: number } | undefined)?.available;
      if (available === 0) return t("noPageSlots");
      if (available && Number.isSafeInteger(available) && available > 0) {
        return t(available === 1 ? "onePageSlot" : "pageSlots").replace("{n}", String(available));
      }
      return t("pageLimit");
    }
    return t(
      [
        "account_already_connected",
        "revocation_pending",
        "accounts_quota",
        "network_error",
        "session_changed",
        "concurrent_update",
      ].includes(code)
        ? code
        : "connectFailed",
    );
  }
  const confirmSelection = (identity: string | string[], acceptedPolicy?: string): Promise<void> =>
    run(async () => {
      if (!selection || selection.brandId !== brandId) return;
      setReview(undefined);
      setSelectionError("");
      try {
        const result = await send<{ paused?: boolean; accounts?: { paused?: boolean }[] }>(
          "/api/connect/confirm",
          {
            brandId,
            pending: selection.pending,
            ...(Array.isArray(identity) ? { identities: identity } : { identity }),
            acceptedPolicy,
          },
        );
        if (result.accounts && result.accounts.length > 1) {
          const paused = result.accounts.filter((item) => item.paused).length;
          notify(
            t("pagesConnected").replace("{n}", String(result.accounts.length)) +
              (paused
                ? " " +
                  t(paused === 1 ? "onePagePaused" : "pagesStillPaused").replace("{n}", String(paused))
                : ""),
          );
        } else {
          notify(t(result.paused || result.accounts?.[0]?.paused ? "reconnectedPaused" : "connected"));
        }
        finish();
      } catch (error) {
        if (
          selection.network === "youtube" &&
          needsReview(error, (version) => void confirmSelection(identity, version))
        )
          return;
        setSelectionError(connectionError(error, Array.isArray(identity)));
      }
    });
  const action = (item: Account, operation: "sync_account" | "pause_account" | "disconnect_account") =>
    run(async () => {
      if (
        operation === "disconnect_account" &&
        !confirm(
          `${networkLabels[item.network]} · ${item.name}\n\n${t(!brand.simulated && item.network === "youtube" ? "youtubeDisconnectWarning" : "disconnectWarning")}`,
        )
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
  const start = (
    network: Network,
    target: string,
    acceptedPolicy?: string,
    facebookPageId?: string,
  ): Promise<void> =>
    run(async () => {
      setReview(undefined);
      setTikTokSetup(undefined);
      setInstagramTarget(undefined);
      setError("");
      try {
        const { url } = await send<{ url: string }>("/api/connect/start", {
          network,
          brandId: target,
          facebookPageId,
          acceptedPolicy,
        });
        if (target !== brandId) localStorage.setItem("brandId", target);
        location.assign(url);
      } catch (error) {
        if (
          network === "youtube" &&
          needsReview(error, (version) => void start(network, target, version))
        )
          return;
        if (facebookPageId && selection) {
          setSelectionError(t("connectFailed"));
          return;
        }
        throw error;
      }
    });
  const lookup = (id: string) => void start("facebook", brandId, undefined, id);
  async function connect(network: Network, liveBrandId?: string) {
    if (!liveBrandId && brand.simulated) {
      setAdding(network);
      return;
    }
    const target = liveBrandId ?? brandId;
    if (providerGuides && network === "instagram") {
      setInstagramTarget(target);
      return;
    }
    if (
      providerGuides &&
      network === "tiktok" &&
      target === brandId &&
      accounts.some((a) => a.network === "tiktok")
    ) {
      setTikTokSetup({ target, source: brandId });
      return;
    }
    await start(network, target);
  }
  // Renewing an existing grant never requires a profile conversion.
  const reconnect = (network: Network) =>
    network === "instagram" && !brand.simulated ? start(network, brandId) : connect(network);
  const instagramBrand = brands.find((item) => item.id === instagramTarget && !item.simulated);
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
                      {item.renewBy && (
                        <small className={expiring(item) ? "warning" : undefined}>
                          {t("renewBefore")} · {dateLabel(item.renewBy, language, brand.timezone)}
                        </small>
                      )}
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
                          {expiring(item) && !brand.simulated && (
                            <button className="secondary" onClick={() => reconnect(item.network)}>
                              {t("reconnect")}
                            </button>
                          )}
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
                          <button className="secondary" onClick={() => reconnect(item.network)}>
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
      {!brand.simulated && liveNetworks.includes("facebook") && !selection && (
        <FacebookPageLookup key={brandId} busy={busy} lookup={lookup} />
      )}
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
          lookup={lookup}
          error={selectionError}
          clearError={() => setSelectionError("")}
        />
      )}
      {review && review.brandId === brandId && (
        <ReviewPolicies
          key={review.policy.fingerprint}
          review={review}
          busy={busy}
          close={() => setReview(undefined)}
        />
      )}
      {providerGuides && instagramBrand && (
        <InstagramSetup
          key={instagramBrand.id}
          brandName={instagramBrand.name}
          busy={busy}
          close={() => setInstagramTarget(undefined)}
          proceed={() => void start("instagram", instagramBrand.id)}
        />
      )}
      {providerGuides && tiktokSetup?.source === brandId && (
        <TikTokSetup
          close={() => setTikTokSetup(undefined)}
          proceed={() => void start("tiktok", tiktokSetup.target)}
          busy={busy}
        />
      )}
    </div>
  );
}
