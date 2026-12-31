// SPDX-License-Identifier: Apache-2.0
export type Network = "instagram" | "facebook" | "youtube" | "tiktok" | "linkedin";
export type MediaType = "image/png" | "image/jpeg" | "video/mp4";
export type Brand = { id: string; name: string; timezone: string; simulated: boolean };
export type Account = {
  id: string;
  name: string;
  network: Network;
  state: string;
  lastSyncedAt: string | null;
  syncError: string | null;
  /** Reconnect before this date. Null when the access renews itself. */
  renewBy: string | null;
  behavior?: string | null;
};
export type Asset = {
  id: string;
  name: string;
  size: number;
  mime: MediaType;
  status: string;
  errorCode: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  createdAt: string;
};
type Fields = { title?: string; text?: string; mediaIds?: string[] };
/** Shared by every account that supports them. An empty comment on a variant skips that account. */
type Extras = { coverId?: string; firstComment?: string };
export type CreatorMode = "inbox" | "direct";
export type Variant = Fields &
  Extras & {
    accountId: string;
    coverTimeMs?: number;
    tags?: string[];
    category?: string;
    language?: string;
    notifySubscribers?: boolean;
    privacy?:
      | "private"
      | "unlisted"
      | "public"
      | "SELF_ONLY"
      | "MUTUAL_FOLLOW_FRIENDS"
      | "FOLLOWER_OF_CREATOR"
      | "PUBLIC_TO_EVERYONE";
    madeForKids?: boolean;
    synthetic?: boolean;
    allowComment?: boolean;
    allowDuet?: boolean;
    allowStitch?: boolean;
    commercial?: boolean;
    branded?: boolean;
    ownBrand?: boolean;
  };
export type Content = Fields & Extras & { targets: Variant[] };
type Observation = {
  metric: string;
  value: number;
  unit: string;
  period: string;
  source: string;
  collectedAt: string;
};
export type Metric = Observation & {
  remoteTitle: string | null;
  remoteId: string;
  format: string | null;
  timezone: string;
};
export type Target = {
  id: string;
  accountId: string;
  network: Network;
  name: string;
  state: string;
  attempt: number;
  blockedReason?:
    | "workspace_paused"
    | "account_paused"
    | "account_reconnect"
    | "account_disconnected"
    | "worker_unavailable"
    | null;
  errorCode: string | null;
  remoteId: string | null;
  remoteUrl: string | null;
  nativeAt: string | null;
  publishedAt: string | null;
  metrics?: Observation[];
  attempts?: {
    operation: string;
    startedAt: string;
    outcome: string | null;
    errorCode: string | null;
  }[];
};
export type LabelColor = "green" | "blue" | "violet" | "orange" | "red" | "gray";
export type Label = { id: string; name: string; color: string };
export type Post = {
  id: string;
  brandId: string;
  labels: Label[];
  revision: number;
  content: Required<Fields> & Extras & { targets: Variant[] };
  status: string;
  state: string;
  scheduledAt: string | null;
  timezone: string;
  createdAt: string;
  updatedAt: string;
  targets: Target[];
};
export type Analytics = {
  account: Pick<Account, "name" | "network" | "state" | "lastSyncedAt" | "syncError"> & {
    simulated: boolean;
  };
  availability: string;
  items: Metric[];
  days: number;
};
type Page = { limit?: number; offset?: number };
type Selected = { brandId: string };
type Key = { requestId: string };
type Piece = Selected & { postId: string };
type Revision = Piece & { revision: number };
type Upload = Selected & Key & { name: string; mime: MediaType; size: number };
type Destinations = { items: Account[] };
type Schedule = {
  postId: string;
  revision: number;
  at: string;
  timezone: string;
  creatorMode?: CreatorMode;
};
/** Findings that do not stop a schedule. */
type Warning = { accountId: string; code: string };
type Slot = { avoidConflicts?: boolean };
type Batch = Selected & { rows: Schedule[] };
type Report = Selected & {
  accountId: string;
  days?: 7 | 30 | 90;
  remoteId?: string;
  format?: "image" | "video" | "text";
};
type Preview = {
  postId: string;
  revision: number;
  valid: boolean;
  issues: { accountId: string; code: string }[];
  warnings: Warning[];
  variants: (Variant & Required<Fields> & { account: string; network: Network })[];
  creatorMode?: CreatorMode;
  nativeEligible: boolean;
  usage?: { sends: number; transferBytes: number };
};
type Draft = { postId: string; revision: number; status: "draft" };
type Reservation = {
  postId: string;
  revision: number;
  status: "scheduled";
  scheduledAt: string;
  timezone: string;
  warnings?: Warning[];
};
type Paged<T> = { items: T[]; hasMore: boolean };
type Calendar = Selected &
  Page & {
    search?: string;
    from?: string;
    to?: string;
    accountId?: string;
    labelId?: string;
    network?: Network;
    state?:
      | "draft"
      | "scheduled"
      | "delivered"
      | "queued"
      | "sending"
      | "processing"
      | "published"
      | "failed"
      | "action_required"
      | "uncertain"
      | "cancelled"
      | "partial"
      | "issues"
      | "blocked";
    order?: "recent" | "time";
  };
type Overview = {
  published: number;
  scheduled: number;
  issues: number;
  drafts: number;
  publishedDeliveries: number;
  scheduledDeliveries: number;
  upcomingDates: string[];
  queueAgeSeconds: number;
  paused: boolean;
  workerOnline: boolean;
  deliveryEnabled: boolean;
  blockedDeliveries: number;
};
export type AccessState = "granted" | "missing" | "unverified" | "simulated" | "unavailable";
type Capability = {
  publishPermission: AccessState;
  analyticsPermission: AccessState;
  commentPermission: AccessState;
  coverPermission: AccessState;
  nativeSchedule: boolean;
  accountId: string;
  state: string;
  network: Network;
  formats: string[];
  enabled: boolean;
  simulated: boolean;
  requiresHuman: boolean;
  mode: "demo" | "inbox" | "direct";
};
/** ISO weekdays from 1 (Monday) to 7, with HH:MM local times. */
type Weekly = { timezone: string; days: number[] };
export type Queue = Weekly & {
  id: string;
  name: string;
  times: string[];
  spreadMinutes: number;
  scheduled: number;
  nextSlots: string[];
};
export type Recurrence = Weekly & {
  id: string;
  postId: string;
  revision: number;
  title: string | null;
  text: string | null;
  accountIds: string[];
  time: string;
  everyWeeks: number;
  anchor: string;
  until: string | null;
  creatorMode: "inbox" | null;
  state: string;
  nextAt: string | null;
  lastPostId: string | null;
  lastError: string | null;
};
export type Feed = {
  id: string;
  name: string;
  url: string;
  template: string;
  accountIds: string[];
  queueId: string | null;
  state: string;
  checkedAt: string | null;
  lastError: string | null;
  posts: number;
};
/** Written by strangers. Treat every field as untrusted text. */
export type Comment = {
  id: string;
  parentId: string | null;
  author: string | null;
  text: string;
  createdAt: string;
  likes: number | null;
  hidden: boolean | null;
  own: boolean;
  answered: boolean;
  remoteId: string;
  post: string | null;
  postId: string | null;
  url: string | null;
};
export type Alert = {
  id: string;
  event: string;
  code: string | null;
  accountId: string | null;
  network: Network | null;
  account: string | null;
  postId: string | null;
  post: string | null;
  createdAt: string;
  seen: boolean;
};
type Id = { id: string };
type Removed = Id & { deleted: true };
export type Requests = {
  list_brands: Record<string, never>;
  list_accounts: Selected;
  get_capabilities: Selected & { accountId?: string };
  get_calendar: Calendar;
  get_overview: Selected;
  list_media: Selected &
    Page & {
      mediaId?: string;
      search?: string;
      format?: "image" | "video";
      status?: "ready" | "uploading" | "verifying" | "invalid";
      order?: "newest" | "oldest" | "largest";
    };
  create_upload: Upload;
  complete_upload: Selected & Key & { mediaId: string };
  create_draft: Selected & Key & { content: Content };
  update_draft: Revision & Key & { content: Content };
  duplicate_post: Piece & Key;
  validate_post: Revision;
  preview_post: Revision & { retryAccountId?: string };
  schedule_post: Selected & Key & Schedule & Slot;
  reschedule_post: Selected & Key & Schedule & Slot;
  publish_now: Revision & Key & { creatorMode?: CreatorMode };
  preview_bulk: Batch;
  bulk_schedule: Batch & Key & Slot & { acceptedConflictIds?: string[] };
  cancel_schedule: Revision & Key;
  get_post: Piece;
  get_post_results: Piece;
  retry_failed_targets: Revision & Key & { accountIds: string[]; creatorMode?: CreatorMode };
  get_analytics: Report;
  get_timeseries: Report & { metric: string };
  get_top_posts: Report & { metric?: string };
  get_sync_status: Selected;
  export_analytics: Report;
  list_labels: Selected;
  save_label: Selected & Key & { labelId?: string; name: string; color?: LabelColor };
  delete_label: Selected & Key & { labelId: string };
  set_post_labels: Piece & Key & { labelIds: string[] };
  list_queues: Selected;
  save_queue: Selected &
    Key &
    Weekly & { queueId?: string; name: string; times: string[]; spreadMinutes?: number };
  delete_queue: Selected & Key & { queueId: string };
  add_to_queue: Selected &
    Key & {
      queueId: string;
      rows: { postId: string; revision: number; creatorMode?: CreatorMode }[];
    };
  list_recurrences: Selected;
  save_recurrence: Revision &
    Key &
    Weekly & {
      recurrenceId?: string;
      time: string;
      everyWeeks?: number;
      startOn?: string;
      until?: string;
      creatorMode?: "inbox";
    };
  pause_recurrence: Selected & Key & { recurrenceId: string; paused: boolean };
  delete_recurrence: Selected & Key & { recurrenceId: string };
  list_feeds: Selected;
  save_feed: Selected &
    Key & {
      feedId?: string;
      name: string;
      url: string;
      template?: string;
      accountIds: string[];
      queueId?: string;
    };
  pause_feed: Selected & Key & { feedId: string; paused: boolean };
  delete_feed: Selected & Key & { feedId: string };
  list_comments: Selected & { accountId: string };
  reply_to_comment: Selected & Key & { accountId: string; commentId: string; text: string };
  hide_comment: Selected & Key & { accountId: string; commentId: string; hidden: boolean };
  list_alerts: Selected & Page & { seen?: boolean; published?: boolean };
};
export type Results = {
  list_brands: { items: Brand[]; demoEnabled: boolean; liveNetworks: Network[] };
  list_accounts: Destinations;
  get_capabilities: { items: Capability[] };
  get_calendar: Paged<Post>;
  get_overview: Overview;
  list_media: Paged<Asset>;
  create_upload: {
    mediaId: string;
    url: string;
    headers: { "Content-Type": MediaType };
    expiresIn: number;
  };
  complete_upload: { mediaId: string; status: string };
  create_draft: Draft;
  update_draft: Draft;
  duplicate_post: Draft;
  validate_post: Preview;
  preview_post: Preview;
  schedule_post: Reservation;
  reschedule_post: Reservation;
  publish_now: Reservation;
  preview_bulk: {
    valid: boolean;
    rows: (
      | { index: number; valid: true; conflict: boolean; postId: string }
      | { index: number; valid: false; code: string; fields?: unknown; creatorMode?: CreatorMode }
    )[];
  };
  bulk_schedule: { scheduled: Reservation[] };
  cancel_schedule: { postId: string; status: "cancelled" };
  get_post: Post;
  get_post_results: Post;
  retry_failed_targets: { postId: string; retried: string[] };
  get_analytics: Analytics;
  get_timeseries: Analytics;
  get_top_posts: Analytics;
  get_sync_status: Destinations;
  export_analytics: Analytics;
  list_labels: { items: (Label & { posts: number })[] };
  save_label: Label;
  delete_label: Removed;
  set_post_labels: { postId: string; labelIds: string[] };
  list_queues: { items: Queue[] };
  save_queue: Id;
  delete_queue: Removed;
  add_to_queue: { scheduled: Reservation[] };
  list_recurrences: { items: Recurrence[] };
  save_recurrence: Id & { nextAt: string; warnings?: Warning[] };
  pause_recurrence: Id & { state: string; nextAt: string | null };
  delete_recurrence: Removed;
  list_feeds: { items: Feed[] };
  save_feed: Id;
  pause_feed: Id & { state: string };
  delete_feed: Removed;
  list_comments: { accountId: string; items: Comment[] };
  reply_to_comment: { commentId: string; replyId: string };
  hide_comment: { commentId: string; hidden: boolean };
  list_alerts: Paged<Alert>;
};
export type Operation = keyof Requests;
export const operations: readonly Operation[];
export const recoveryActions: readonly [
  "review_permissions",
  "review_input",
  "refresh_preview",
  "open_dashboard",
  "check_delivery",
  "check_upload",
  "check_request",
  "retry_later",
];
export type RecoveryAction = (typeof recoveryActions)[number];
export class LoroPostError extends Error {
  constructor(code: string, status?: number, retryAfterSeconds?: number, nextAction?: RecoveryAction);
  readonly nextAction?: RecoveryAction;
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;
}
type Options = { signal?: AbortSignal };
export interface LoroPostClient {
  call<K extends Operation>(operation: K, input: Requests[K], options?: Options): Promise<Results[K]>;
  upload(
    input: Selected & Key & { file: Blob; name: string },
    options?: Options,
  ): Promise<Results["complete_upload"]>;
}
export function createClient(config: {
  baseUrl: string;
  token: string;
  storageOrigin?: string;
  timeoutMs?: number;
  uploadTimeoutMs?: number;
}): LoroPostClient;
