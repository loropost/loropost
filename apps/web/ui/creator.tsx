"use client";
import type { Variant } from "@loro/contracts/index";
import { useStudio, useQuery, Group, Spinner } from "./common";
type Creator = {
  mode: "inbox" | "direct";
  nickname: string;
  username: string;
  options: string[];
  comments: boolean;
  duet: boolean;
  stitch: boolean;
  maxDuration: number;
};
export function Creator({
  target,
  update,
}: {
  target: Variant;
  update: (patch: Partial<Variant>) => void;
}) {
  const { brand, t } = useStudio();
  const { data: creator, error } = useQuery<Creator>("get_creator_info", {
    brandId: brand.id,
    accountId: target.accountId,
  });
  if (error) return <p className="error">{error}</p>;
  if (!creator) return <Spinner />;
  if (creator.mode === "direct" && !creator.options.length)
    return (
      <p role="alert" className="error">
        {t("creator_unavailable")}
      </p>
    );
  const change = update;
  const commercialPrivacy = (value: string) =>
    ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS"].includes(value);
  const restricted = !!target.privacy && !commercialPrivacy(target.privacy);
  return (
    <>
      {creator.mode === "inbox" ? (
        <p>{t("inbox")}</p>
      ) : (
        <>
          <b>
            {creator.nickname} · @{creator.username}
          </b>
          <small>
            {t("creatorLimit")} · {creator.maxDuration}s
          </small>
          <Group label={t("privacy")}>
            <select
              value={target.privacy || ""}
              onChange={(event) =>
                change({ privacy: (event.target.value as Variant["privacy"]) || undefined })
              }
            >
              <option value="">{t("select")}</option>
              {creator.options.map((value) => (
                <option
                  key={value}
                  value={value}
                  disabled={!commercialPrivacy(value) && target.branded}
                  title={!commercialPrivacy(value) && target.branded ? t("privateLabel") : undefined}
                >
                  {t(value)}
                </option>
              ))}
            </select>
          </Group>
          {(
            [
              ["allowComment", "comments"],
              ["allowDuet", "duet"],
              ["allowStitch", "stitch"],
            ] as const
          ).map(([field, key]) => (
            <label key={field} className="check">
              <input
                type="checkbox"
                checked={!!target[field] && creator[key]}
                disabled={!creator[key]}
                onChange={(event) => change({ [field]: event.target.checked })}
              />
              {t(field)}
            </label>
          ))}
          <label className="check">
            <input
              type="checkbox"
              checked={!!target.synthetic}
              onChange={(event) => change({ synthetic: event.target.checked })}
            />
            {t("tiktokSynthetic")}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={!!target.commercial}
              onChange={(event) =>
                change({ commercial: event.target.checked, branded: false, ownBrand: false })
              }
            />
            {t("disclosure")}
          </label>
          {target.commercial && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!target.ownBrand}
                  onChange={(event) => change({ ownBrand: event.target.checked })}
                />
                {t("ownBrand")}
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  disabled={restricted}
                  title={restricted ? t("privateLabel") : undefined}
                  checked={!!target.branded}
                  onChange={(event) => change({ branded: event.target.checked })}
                />
                {t("branded")}
              </label>
              {(restricted || target.branded) && <small>{t("privateLabel")}</small>}
              <small>
                {t(
                  target.branded
                    ? "paidLabel"
                    : target.ownBrand
                      ? "promotionalLabel"
                      : "invalid_disclosure",
                )}
              </small>
            </>
          )}
        </>
      )}
    </>
  );
}
export function Agreement({ branded }: { branded: boolean }) {
  const { t, language } = useStudio();
  return (
    <div className="flow">
      <p>{t("reviewTransfer")}</p>
      <p>
        {t("postingAgreement")}{" "}
        {branded && (
          <>
            <a
              className="text-btn"
              rel="noreferrer"
              target="_blank"
              href="https://www.tiktok.com/legal/page/global/bc-policy/en"
            >
              {t("policy")}
            </a>{" "}
            {language === "es" ? "y" : "and"}{" "}
          </>
        )}
        <a
          className="text-btn"
          rel="noreferrer"
          target="_blank"
          href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
        >
          {t("music")}
        </a>
        .
      </p>
    </div>
  );
}
