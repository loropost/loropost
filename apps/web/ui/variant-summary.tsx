"use client";
import type { Variant, Network } from "@loro/contracts/index";
import { useStudio } from "./common";

export function VariantSummary({
  variant,
  network,
  direct = false,
}: {
  variant: Variant;
  network: Network;
  direct?: boolean;
}) {
  const { t } = useStudio();
  return (
    <>
      {variant.privacy && (
        <small>
          {t("privacy")} · {t(variant.privacy)}
        </small>
      )}
      {network === "youtube" && variant.madeForKids !== undefined && (
        <small>
          {t("kids")} · {t(variant.madeForKids ? "yes" : "no")}
        </small>
      )}
      {variant.synthetic !== undefined && (
        <small>
          {t(network === "tiktok" ? "tiktokSynthetic" : "synthetic")} ·{" "}
          {t(variant.synthetic ? "yes" : "no")}
        </small>
      )}
      {network === "tiktok" &&
        direct &&
        (["allowComment", "allowDuet", "allowStitch", "ownBrand", "branded"] as const).map((field) => (
          <small key={field}>
            {t(field)} · {t(variant[field] ? "yes" : "no")}
          </small>
        ))}
    </>
  );
}
