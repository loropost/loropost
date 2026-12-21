import type { Content } from "./index";

export type ProposedTime = { value: string; zone: string; choice?: "earlier" | "later" };
export type ImportRow =
  | { index: number; valid: true; content: Content; timing?: ProposedTime; warnings: string[] }
  | { index: number; valid: false; code: string };
export type ImportPreview = { valid: boolean; rows: ImportRow[] };
export type ImportedDrafts = { drafts: { postId: string; revision: number; status: "draft" }[] };
