"use client";
import { useState } from "react";
import { ArrowUpRight, Check, ChevronRight, Copy, KeyRound, Terminal, Waypoints } from "lucide-react";
import { assistantIds, assistants, chatgptPlugins, setupLink, type Assistant } from "../assistants";
import { useStudio, useAction, api, Modal, Group } from "./common";
import { AccessList, useOwnerList, type Grant } from "./owner-access";
import "./access.css";

async function copyAddress(url: string) {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

function Address({
  label,
  url,
  onCopy,
}: {
  label: string;
  url: string;
  onCopy?: (copied: boolean) => void;
}) {
  const { t, notify } = useStudio();
  return (
    <div className="access-address">
      {label === "MCP" ? <Waypoints size={17} /> : <Terminal size={17} />}
      <b>{label}</b>
      <code dir="ltr">
        {location.origin}
        <wbr />
        {new URL(url).pathname}
      </code>
      <button
        className="icon-btn"
        type="button"
        aria-label={t("copy") + " · " + label}
        title={t("copy")}
        onClick={async () => {
          const copied = await copyAddress(url);
          if (onCopy) onCopy(copied);
          else notify(t(copied ? "copied" : "copyAddressManually"), !copied);
        }}
      >
        <Copy size={16} />
      </button>
    </div>
  );
}

function ManualChatGPTSetup({ endpoint }: { endpoint: string }) {
  const { t } = useStudio();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<boolean>();
  return (
    <>
      <button
        className="secondary"
        aria-haspopup="dialog"
        onClick={async () => {
          setOpen(true);
          setCopied(undefined);
          setCopied(await copyAddress(endpoint));
        }}
      >
        {t("chatgptSetup")}
        <ChevronRight size={17} />
      </button>
      {open && (
        <Modal title={t("chatgptSetup")} close={() => setOpen(false)}>
          <div className="modal-body flow chatgpt-setup">
            <div className="access-addresses">
              <div className="toolbar-row">
                <span>{t("name")}</span>
                <b>LoroPost</b>
              </div>
              <div className="toolbar-row">
                <span>{t("chatgptAuth")}</span>
                <b>OAuth (CIMD)</b>
              </div>
              <div className="toolbar-row" role="status">
                <span>{t("chatgptServer")}</span>
                {copied === true && (
                  <b>
                    <Check size={15} />
                    {t("copied")}
                  </b>
                )}
                {copied === false && <small className="warning">{t("copyAddressManually")}</small>}
              </div>
              <Address label="MCP" url={endpoint} onCopy={setCopied} />
            </div>
            <ol>
              <li>{t("chatgptForm")}</li>
              <li>{t("chatgptCreate")}</li>
              <li>{t("chatgptAuthorize")}</li>
            </ol>
            <details>
              <summary>{t("chatgptMissing")}</summary>
              <p>{t("chatgptHelp")}</p>
            </details>
            <a className="primary" href={chatgptPlugins} target="_blank" rel="noopener noreferrer">
              {t("chatgptOpen")}
              <ArrowUpRight size={17} />
            </a>
          </div>
        </Modal>
      )}
    </>
  );
}

function AssistantCard({
  client,
  endpoint,
  connected,
  remote,
}: {
  client: Assistant;
  endpoint: string;
  connected: boolean;
  remote: boolean;
}) {
  const { t, chatgptPluginId } = useStudio();
  const [started, setStarted] = useState(false);
  const name = assistants[client].name;
  const gpt = client === "chatgpt";
  const link = setupLink(client, endpoint, chatgptPluginId);
  const description = !gpt
    ? "claudeConnect"
    : link
      ? "chatgptConnect"
      : connected
        ? "chatgptManage"
        : "chatgptManual";
  const action = t(connected ? "assistantReconnect" : "assistantOpen") + " " + name;
  return (
    <article className={"card assistant-card " + client} aria-label={name}>
      <div className="assistant-identity">
        <span className="assistant-symbol" aria-hidden="true">
          <img src={gpt ? "/openai.svg" : "/claude.svg"} width="29" height="29" alt="" />
        </span>
        <h3>{name}</h3>
        {connected && (
          <span className="assistant-linked">
            <Check size={14} />
            {t("assistantLinked")}
          </span>
        )}
      </div>
      <p>{t(description)}</p>
      {!remote ? (
        <button className="secondary" disabled>
          {action}
        </button>
      ) : link ? (
        <a
          className="primary"
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setStarted(true)}
        >
          {action}
          <ArrowUpRight size={17} />
        </a>
      ) : connected ? (
        <a className="secondary" href={chatgptPlugins} target="_blank" rel="noopener noreferrer">
          {t("chatgptOpen")}
          <ArrowUpRight size={17} />
        </a>
      ) : (
        <ManualChatGPTSetup endpoint={endpoint} />
      )}
      {started && !connected && (
        <div className="assistant-steps" role="status">
          <b>{t(gpt ? "finishChatgpt" : "finishAssistant")}</b>
          <p>{t(gpt ? "chatgptAuthorize" : "claudeSteps")}</p>
        </div>
      )}
    </article>
  );
}

export function Access() {
  const { brand, accounts, t, notify, refresh } = useStudio();
  const grants = useOwnerList<Grant>("list_access");
  const remote =
    location.protocol === "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const endpoint = location.origin + "/mcp";
  const [creating, setCreating] = useState(false),
    [limited, setLimited] = useState(false);
  const [token, setToken] = useState("");
  const { busy, run } = useAction();
  const close = () => {
    setCreating(false);
    setLimited(false);
    setToken("");
  };
  return (
    <div className="flow spacious access-page">
      <section className="flow" aria-labelledby="assistant-heading">
        <div className="assistant-heading">
          <h2 id="assistant-heading">{t("connectAssistant")}</h2>
          <p>{t("assistantAccess")}</p>
        </div>
        {!remote && <p className="notice">{t("remoteAssistant")}</p>}
        <div className="assistant-grid">
          {assistantIds.map((client) => (
            <AssistantCard
              key={client}
              client={client}
              endpoint={endpoint}
              remote={remote}
              connected={
                !!grants.data?.connected?.some(
                  (row) => row.client === client && row.brandId === brand.id,
                )
              }
            />
          ))}
        </div>
      </section>
      <section className="card padded flow">
        <div className="toolbar-row">
          <h2>{t("accessTitle")}</h2>
          <button className="secondary" onClick={() => setCreating(true)}>
            <KeyRound size={16} />
            {t("newKey")}
          </button>
        </div>
        <p>{t("accessHelp")}</p>
        <div className="access-addresses">
          <Address label="MCP" url={endpoint} />
          <Address label="API" url={location.origin + "/api/v1"} />
        </div>
      </section>
      <section className="card padded flow">
        <AccessList query={grants} />
      </section>
      {creating && (
        <Modal title={t("newKey")} close={close}>
          {token ? (
            <div className="modal-body flow">
              <p className="notice">{t("copyOnce")}</p>
              <code className="secret">{token}</code>
              <div className="actions">
                <button
                  className="secondary"
                  onClick={() =>
                    run(async () => {
                      await navigator.clipboard.writeText(token);
                      notify(t("copied"));
                    })
                  }
                >
                  <Copy size={16} />
                  {t("copy")}
                </button>
                <button className="primary" onClick={close}>
                  {t("done")}
                </button>
              </div>
            </div>
          ) : (
            <form
              method="post"
              className="modal-body flow"
              onSubmit={(event) => {
                event.preventDefault();
                const values = new FormData(event.currentTarget);
                void run(async () => {
                  if (!values.getAll("scopes").length) throw new Error("selectScope");
                  if (limited && !values.getAll("accountIds").length) throw new Error("chooseAccount");
                  const result = await api<{ token: string }>("create_access", {
                    brandId: brand.id,
                    label: values.get("label"),
                    audience: values.get("audience"),
                    days: Number(values.get("days")),
                    scopes: values.getAll("scopes"),
                    accountIds: limited ? values.getAll("accountIds") : undefined,
                  });
                  setToken(result.token);
                  refresh();
                });
              }}
            >
              <b>
                {t("brand")} · {brand.name}
              </b>
              <Group label={t("name")}>
                <input required name="label" placeholder="Studio MCP" maxLength={80} />
              </Group>
              <div className="row">
                <Group label={t("endpoint")}>
                  <select name="audience">
                    <option value="mcp">MCP</option>
                    <option value="api">API</option>
                  </select>
                </Group>
                <Group label={t("expires")}>
                  <select name="days" defaultValue="30">
                    {[1, 7, 30, 90, 365].map((value) => (
                      <option key={value} value={value}>
                        {value} {t("days")}
                      </option>
                    ))}
                  </select>
                </Group>
              </div>
              <div className="choice-stack">
                <b>{t("permissions")}</b>
                {["read", "analytics", "draft", "schedule", "publish"].map((scope) => (
                  <label key={scope} className="check">
                    <input
                      type="checkbox"
                      name="scopes"
                      value={scope}
                      defaultChecked={scope === "read"}
                    />
                    {t(scope === "draft" ? "draftPermission" : scope)}
                  </label>
                ))}
              </div>
              <Group label={t("accounts")}>
                <select
                  value={limited ? "limited" : "all"}
                  onChange={(event) => setLimited(event.target.value === "limited")}
                >
                  <option value="all">{t("allAccounts")}</option>
                  <option value="limited">{t("limitedAccounts")}</option>
                </select>
              </Group>
              {limited &&
                accounts.map((item) => (
                  <label className="check" key={item.id}>
                    <input type="checkbox" name="accountIds" value={item.id} />
                    {item.name}
                  </label>
                ))}
              <button disabled={busy} className="primary">
                {t("newKey")}
              </button>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}
