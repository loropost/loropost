"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { OperatorPolicy } from "@loro/core/policies";
import type { Content } from "@loro/contracts/index";
import { useStudio, type Translator } from "./common";

const Policies = createContext<OperatorPolicy | null>(null);
export function PolicyProvider({ policy, children }: { policy: OperatorPolicy; children: ReactNode }) {
  return <Policies.Provider value={policy}>{children}</Policies.Provider>;
}
export const useOperatorPolicy = () => useContext(Policies);

type Consent = { accepted?: string; change: (value: string | undefined) => void };
export function PolicyLinks({ t, consent }: { t: Translator; consent?: Consent }) {
  const policy = useContext(Policies);
  if (!policy) return null;
  const { privacy, terms, fingerprint } = policy;
  // Sign-in only asks for the operator's two policies. Provider controls live in Connections.
  const deletion = !consent && policy.deletion;
  const youtube = !consent && policy.youtube;
  if (!privacy && !terms && !deletion && !youtube) return null;
  return (
    <div className="policy-links choice-stack">
      {youtube && <small>{t("youtubeConsent")}</small>}
      <div className="row wrap">
        {privacy && (
          <a href={privacy} rel="noreferrer" target="_blank">
            {t("consentPrivacy")}
          </a>
        )}
        {terms && (
          <a href={terms} rel="noreferrer" target="_blank">
            {t("operatorTerms")}
          </a>
        )}
        {deletion && (
          <a href={deletion} rel="noreferrer" target="_blank">
            {t("operatorDeletion")}
          </a>
        )}
        {youtube && (
          <>
            <a href="https://www.youtube.com/t/terms" rel="noreferrer" target="_blank">
              {t("youtubeTerms")}
            </a>
            <a href="https://policies.google.com/privacy" rel="noreferrer" target="_blank">
              {t("googlePrivacy")}
            </a>
            <a href="https://myaccount.google.com/connections" rel="noreferrer" target="_blank">
              {t("googlePermissions")}
            </a>
          </>
        )}
      </div>
      {consent && fingerprint && (
        <label className="check">
          <input
            type="checkbox"
            required
            name="acceptedPolicy"
            value={fingerprint}
            checked={consent.accepted === fingerprint}
            onChange={(event) => consent.change(event.currentTarget.checked ? fingerprint : undefined)}
          />
          {t("acceptPolicy")}
        </label>
      )}
      {youtube && !fingerprint && <small className="warning">{t("operator_policies_required")}</small>}
    </div>
  );
}
export function UploadNotice({ contents }: { contents: Content[] }) {
  const { t, allAccounts, brand, language } = useStudio();
  const policy = useContext(Policies);
  if (
    brand.simulated ||
    !contents.some((content) =>
      content.targets.some((target) =>
        allAccounts.some((a) => a.id === target.accountId && a.network === "youtube"),
      ),
    )
  )
    return null;
  return (
    <div className="notice policy-links choice-stack">
      <p>{policy?.uploadNotice[language] || t("youtubeUploadNotice")}</p>
      <div className="row wrap">
        <a href="https://www.youtube.com/t/terms" rel="noreferrer" target="_blank">
          {t("youtubeTerms")}
        </a>
        <a
          href="https://www.youtube.com/howyoutubeworks/community-guidelines/"
          rel="noreferrer"
          target="_blank"
        >
          {t("youtubeGuidelines")}
        </a>
      </div>
    </div>
  );
}
