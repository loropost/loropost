"use client";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { assistantFor, assistants } from "../assistants";
import { Group, Modal, send, useStudio, useAction } from "./common";

export function Authorize({ query, close }: { query: string; close: () => void }) {
  const { t, brand, brands } = useStudio();
  const params = new URLSearchParams(query);
  const clientId = params.get("client_id") ?? "";
  const assistant = assistantFor(clientId);
  const callback = params.get("redirect_uri");
  const client =
    assistant && assistants[assistant].redirect === callback ? assistants[assistant] : undefined;
  const requested = [
    ...new Set((params.get("scope") ?? "").split(" ").filter((s) => s && s !== "offline_access")),
  ];
  if (!requested.length) requested.push("read");
  const [target, setTarget] = useState(brand.id);
  const [selected, setSelected] = useState(() =>
    client ? requested.filter((scope) => scope === "read") : requested,
  );
  const { run, busy } = useAction();
  const authorize = (allow: boolean) =>
    void run(async () => {
      const result = await send<{ url: string }>("/oauth/authorize", {
        query,
        allow,
        brandId: target,
        permissions: allow ? selected : undefined,
      });
      location.replace(result.url);
    });
  return (
    <Modal
      title={t("authorization")}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="modal-body flow">
        <div className="row">
          <ShieldCheck size={25} />
          <b>{client?.name ?? clientId}</b>
        </div>
        <small dir="ltr">{callback}</small>
        <Group label={t("brand")}>
          <select value={target} onChange={(event) => setTarget(event.target.value)} disabled={busy}>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
                {b.simulated ? " · Demo" : ""}
              </option>
            ))}
          </select>
        </Group>
        <div className="choice-stack">
          <b>{t("permissions")}</b>
          <p>{t("consentHelp")}</p>
          {requested.map((scope) => (
            <label key={scope} className="check">
              <input
                type="checkbox"
                disabled={busy}
                checked={selected.includes(scope)}
                onChange={(event) =>
                  setSelected(
                    event.target.checked ? [...selected, scope] : selected.filter((s) => s !== scope),
                  )
                }
              />
              {t(scope === "draft" ? "draftPermission" : scope)}
            </label>
          ))}
        </div>
        {client && <small>{t("oauthDuration")}</small>}
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => authorize(false)}>
            {t("deny")}
          </button>
          <button
            className="primary"
            disabled={busy || !selected.length}
            onClick={() => authorize(true)}
          >
            {t("allow")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
