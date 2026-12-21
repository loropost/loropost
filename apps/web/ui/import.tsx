"use client";
import { useState } from "react";
import { FileDown } from "lucide-react";
import type { ImportPreview, ImportedDrafts } from "@loro/contracts/import";
import { api, requestId, useAction, useStudio, Modal, NetworkIcon, Group, Spinner } from "./common";
import { BatchContent } from "./batch-content";

export function CsvImport({
  close,
  back,
  complete,
}: {
  close: () => void;
  back: () => void;
  complete: (preview: ImportPreview, result: ImportedDrafts) => void;
}) {
  const { brand, accounts, t } = useStudio();
  const [file, setFile] = useState<File>();
  const [accountIds, setAccounts] = useState<string[]>([]);
  const [review, setReview] = useState<{ preview: ImportPreview; csv: string; requestId: string }>();
  const [issue, setIssue] = useState("");
  const { run, busy } = useAction();
  function reset() {
    setReview(undefined);
    setIssue("");
  }
  function submit() {
    if (!file) return;
    void run(async () => {
      setIssue("");
      try {
        const payload = { brandId: brand.id, accountIds };
        if (review?.preview.valid) {
          const result = await api<ImportedDrafts>("import_drafts", {
            ...payload,
            csv: review.csv,
            requestId: review.requestId,
          });
          complete(review.preview, result);
          return;
        }
        if (file.size > 131072) throw new Error("csv_size");
        let csv: string;
        try {
          csv = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        } catch {
          throw new Error("csv_invalid");
        }
        if (!csv.trim()) throw new Error("csv_count");
        const preview = await api<ImportPreview>("preview_import", { ...payload, csv });
        setReview({ preview, csv, requestId: requestId() });
      } catch (error) {
        setIssue(t((error as Error).message));
      }
    });
  }
  return (
    <Modal
      title={t("importCsv")}
      close={() => {
        if (!busy) close();
      }}
      wide
    >
      <div className="modal-body flow">
        <p>{t("csvIntro")}</p>
        <div className="notice choice-stack">
          <p>{t("csvHelp")}</p>
          <a className="text-btn fit" download href="/loropost.csv">
            <FileDown size={16} />
            {t("csvTemplate")}
          </a>
        </div>
        <Group label={t("csvFile")}>
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(event) => {
              reset();
              setFile(event.target.files?.[0]);
            }}
          />
        </Group>
        <div className="choice-stack">
          <b>{t("csvFallback")}</b>
          {accounts.length === 0 && <p>{t("noAccounts")}</p>}
          {accounts.map((account) => (
            <div className="toolbar-row" key={account.id}>
              <label className="check">
                <input
                  type="checkbox"
                  disabled={busy || (!accountIds.includes(account.id) && accountIds.length === 32)}
                  checked={accountIds.includes(account.id)}
                  onChange={(event) => {
                    reset();
                    setAccounts(
                      event.target.checked
                        ? [...accountIds, account.id]
                        : accountIds.filter((id) => id !== account.id),
                    );
                  }}
                />
                <NetworkIcon network={account.network} size={20} />
                {account.name}
              </label>
              <small className="resource-id">{account.id}</small>
            </div>
          ))}
        </div>
        {review?.preview.rows.map((row) => (
          <div className="delivery batch-item" key={row.index}>
            <small>
              {t("csvRow")} {row.index + 1}
            </small>
            {!row.valid ? (
              <p className="error">{t(row.code)}</p>
            ) : (
              <>
                <b dir="auto">{row.content.title || row.content.text || t("posts")}</b>
                {row.timing ? (
                  <small>
                    {row.timing.value.replace("T", " ")} · {row.timing.zone}{" "}
                    {row.timing.choice && t(row.timing.choice === "earlier" ? "first" : "second")}
                  </small>
                ) : (
                  <small>{t("draft")}</small>
                )}
                <BatchContent content={row.content} />
                {row.warnings.length > 0 && (
                  <div className="notice choice-stack">
                    <b>{t("batchWarnings")}</b>
                    {row.warnings.map((code) => (
                      <span key={code}>{t(code)}</span>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {issue && (
          <p role="alert" className="error">
            {issue}
          </p>
        )}
        {review && !review.preview.valid && (
          <p role="alert" className="error">
            {t("csv_errors")}
          </p>
        )}
        <div className="actions batch-actions">
          <button className="secondary" disabled={busy} onClick={back}>
            {t("back")}
          </button>
          <button
            className="primary"
            disabled={!file || busy || review?.preview.valid === false}
            onClick={submit}
          >
            {busy ? (
              <Spinner />
            ) : review?.preview.valid ? (
              t("csvCreate") + " (" + review.preview.rows.length + ")"
            ) : (
              t("csvReview")
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}
