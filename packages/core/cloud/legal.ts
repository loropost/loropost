import { z } from "zod";
import { cloud } from "../deployment";
const text = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .regex(/^[^<>\p{Cc}]+$/u);
// Explicit public fields only. This module never reads the owner account,
// provider app credentials, signing keys or individual workspace data.
export function legalIdentity() {
  if (!cloud() || process.env.CLOUD_PUBLISH_LEGAL !== "true") return;
  return z.object({ name: text, address: text, tax: text }).safeParse({
    name: process.env.CLOUD_LEGAL_NAME,
    address: process.env.CLOUD_LEGAL_ADDRESS,
    tax: process.env.CLOUD_LEGAL_TAX_ID,
  }).data;
}
