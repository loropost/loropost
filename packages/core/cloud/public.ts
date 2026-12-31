import { z } from "zod";
import { approvedNetworks } from "./networks";
import { cloud } from "../deployment";
import { legalIdentity } from "./legal";
import { configurationIssues } from "../runtime";
import { operatorPolicy } from "../policies";
export function registrationOpen() {
  return (
    cloud() &&
    process.env.CLOUD_REGISTRATION === "open" &&
    configurationIssues("web", { launch: true }).length === 0 &&
    !!operatorPolicy().fingerprint
  );
}
const text = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[^<>\p{Cc}]+$/u);
export function publicCloud() {
  if (!cloud()) return;
  const legal = legalIdentity();
  const release = approvedNetworks();
  const email = z.email().safeParse(process.env.CLOUD_REPLY_TO).data;
  return {
    legal,
    release,
    email,
    open: registrationOpen(),
    privacy: z.email().safeParse(process.env.CLOUD_PRIVACY_CONTACT).data ?? email,
    version: text.safeParse(process.env.POLICY_VERSION).data ?? "1",
    linkedinPages: process.env.LINKEDIN_PAGES === "true",
    direct: process.env.TIKTOK_MODE === "direct",
  };
}
export type PublicCloud = NonNullable<ReturnType<typeof publicCloud>>;
