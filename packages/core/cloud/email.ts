import { createRequire } from "node:module";
import { z } from "zod";
import { ensure } from "../security";

// Keep the list local. Nobody needs to receive a visitor's address for screening.
const load = createRequire(import.meta.url);
let disposable: Set<string> | undefined;
export function validAddress(raw: unknown) {
  const email = z
    .email()
    .max(254)
    .parse(typeof raw === "string" ? raw.trim().toLowerCase() : raw);
  const domain = email.split("@")[1];
  if (domain === "privaterelay.appleid.com") return email;
  disposable ??= new Set<string>([
    ...load("disposable-email-domains"),
    ...load("disposable-email-domains/wildcard.json"),
  ]);
  const blocked = (process.env.CLOUD_BLOCK_DOMAINS ?? "")
    .toLowerCase()
    .split(",")
    .map((s) => s.trim());
  const parts = domain.split(".");
  while (parts.length > 1) {
    const suffix = parts.join(".");
    ensure(!disposable.has(suffix) && !blocked.includes(suffix), "temporary_email", 422);
    parts.shift();
  }
  return email;
}
export function canonicalAddress(email: string) {
  const [user, domain] = email.toLowerCase().split("@");
  if (domain === "gmail.com" || domain === "googlemail.com")
    return user.split("+")[0].replaceAll(".", "") + "@gmail.com";
  return user.split("+")[0] + "@" + domain;
}
