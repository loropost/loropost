"use client";
import { VariantSummary } from "./variant-summary";
import { effectiveContent, type Content } from "@loro/contracts/index";
import { useStudio, NetworkIcon, MediaThumb } from "./common";

export function BatchContent({ content }: { content: Content }) {
  const { t, allAccounts } = useStudio();
  return (
    <div className="batch-content">
      {content.targets.map((target) => {
        const account = allAccounts.find(({ id }) => id === target.accountId);
        const item = effectiveContent(content, target, account?.network);
        return (
          <details key={target.accountId}>
            <summary>
              <span className="row">
                {account && <NetworkIcon network={account.network} size={19} />}
                <b>{account?.name ?? t("invalid_destination")}</b>
                {item.privacy && <small>{t(item.privacy)}</small>}
                <small>{t("batchDetails")}</small>
              </span>
            </summary>
            <div className="choice-stack">
              <small className="resource-id">{target.accountId}</small>
              {item.title && <strong>{item.title}</strong>}
              {item.text && <p dir="auto">{item.text}</p>}
              {item.mediaIds.map((id) => (
                <div className="row" key={id}>
                  <MediaThumb id={id} />
                  <small className="resource-id">{id}</small>
                </div>
              ))}
              {item.coverId && (
                <div className="row">
                  <MediaThumb id={item.coverId} />
                  {t("cover")}
                  <small className="resource-id">{item.coverId}</small>
                </div>
              )}
              {account && <VariantSummary network={account.network} variant={item} />}
            </div>
          </details>
        );
      })}
    </div>
  );
}
