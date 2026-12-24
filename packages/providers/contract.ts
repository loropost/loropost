export type Network = "instagram" | "facebook" | "youtube" | "tiktok" | "linkedin";
export type Receipt =
  // A warning describes an extra that failed after the post went live, such as its cover.
  | { state: "published"; remoteId: string; url?: string; warning?: string }
  | { state: "processing"; checkpoint: Checkpoint; waitSeconds: number }
  | { state: "action_required" | "uncertain" | "failed" | "reconnect"; reason: string }
  | { state: "retry"; reason: string; waitSeconds: number };
export type Checkpoint = {
  step: string;
  id?: string;
  offset?: number;
  ids?: string[];
  session?: string;
  started?: string;
  remoteId?: string;
  url?: string;
  cover?: "set" | "failed";
  tries?: number;
  warning?: string;
};
export interface Publisher<T> {
  // Delivery IDs are stable across attempts. Returning "published" requires a provider receipt.
  send(delivery: T): Promise<Receipt>;
  // Recovery is read-only. Missing evidence must never trigger another post.
  reconcile(delivery: T): Promise<Receipt>;
}
