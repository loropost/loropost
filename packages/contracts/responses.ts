import { z } from "zod";
import { permissions, content, network, type Operation } from "./index";

type PublicOperation = {
  [K in Operation]: (typeof permissions)[K] extends "admin" ? never : K;
}[Operation];
const id = z.uuid();
const text = z.string();
const integer = z.int();
const flag = z.boolean();
const date = z.iso.datetime({ offset: true });
const brand = z.strictObject({ id, name: text, timezone: text, simulated: flag });
const sync = {
  network,
  name: text,
  state: text,
  lastSyncedAt: date.nullable(),
  syncError: text.nullable(),
};
const accounts = z.strictObject({
  items: z.array(
    z.strictObject({
      id,
      ...sync,
      behavior: text.nullable(),
      renewBy: date.nullable(),
      handle: text.nullish(),
      avatarVersion: date.nullish(),
    }),
  ),
});
const accessState = z.enum(["granted", "missing", "unverified", "simulated", "unavailable"]);
const capability = z.strictObject({
  publishPermission: accessState,
  analyticsPermission: accessState,
  commentPermission: accessState,
  coverPermission: accessState,
  nativeSchedule: flag,
  accountId: id,
  network,
  state: text,
  formats: z.array(text),
  enabled: flag,
  simulated: flag,
  requiresHuman: flag,
  mode: z.enum(["direct", "inbox", "demo"]),
});
const asset = z.strictObject({
  id,
  name: text,
  size: integer,
  mime: text,
  status: text,
  errorCode: text.nullable(),
  width: integer.nullable(),
  height: integer.nullable(),
  durationMs: integer.nullable(),
  createdAt: date,
});
const observation = z.strictObject({
  metric: text,
  value: z.number(),
  period: text,
  unit: text,
  source: text,
  collectedAt: date,
});
const report = z.strictObject({
  account: z.strictObject({ ...sync, simulated: flag }),
  availability: text,
  days: integer,
  items: z.array(
    observation.extend({
      remoteTitle: text.nullable(),
      format: text.nullable(),
      timezone: text,
      remoteId: text,
    }),
  ),
});
const attempt = z.strictObject({
  operation: text,
  startedAt: date,
  outcome: text.nullable(),
  errorCode: text.nullable(),
});
const target = z.strictObject({
  id,
  postId: id,
  revision: integer,
  accountId: id,
  network,
  name: text,
  state: text,
  attempt: integer,
  blockedReason: z
    .enum([
      "workspace_paused",
      "account_paused",
      "account_reconnect",
      "account_disconnected",
      "worker_unavailable",
    ])
    .nullable(),
  errorCode: text.nullable(),
  remoteId: text.nullable(),
  remoteUrl: text.nullable(),
  nativeAt: date.nullable(),
  publishedAt: date.nullable(),
  attempts: z.array(attempt).optional(),
  metrics: z.array(observation).optional(),
});
const piece = z.strictObject({
  id,
  brandId: id,
  revision: integer,
  status: text,
  state: text,
  timezone: text,
  scheduledAt: date.nullable(),
  createdAt: date,
  updatedAt: date,
  videoId: id.nullable(),
  content,
  targets: z.array(target),
  labels: z.array(z.strictObject({ id, name: text, color: text })),
});
const warnings = z.array(z.strictObject({ accountId: id, code: text }));
const removed = z.strictObject({ id, deleted: z.literal(true) });
const saved = z.strictObject({ id });
const revision = { postId: id, revision: integer };
const draft = z.strictObject({ ...revision, status: z.literal("draft") });
const scheduled = z.strictObject({
  ...revision,
  status: z.literal("scheduled"),
  scheduledAt: date,
  timezone: text,
  warnings: z.array(z.strictObject({ accountId: id, code: text })).optional(),
});
const preview = z.strictObject({
  ...revision,
  valid: flag,
  issues: z.array(z.strictObject({ accountId: id, code: text })),
  // Findings that do not block scheduling, such as an access that is about to expire.
  warnings: z.array(z.strictObject({ accountId: id, code: text })),
  variants: z.array(
    content.shape.targets.element.extend({
      account: text,
      network,
      title: text,
      text,
      mediaIds: z.array(id),
    }),
  ),
  creatorMode: z.enum(["direct", "inbox"]).optional(),
  nativeEligible: flag,
  usage: z.strictObject({ sends: integer, transferBytes: integer }).optional(),
});
const batch = z.strictObject({
  valid: flag,
  rows: z.array(
    z.union([
      z.strictObject({
        index: integer,
        valid: z.literal(true),
        conflict: flag,
        postId: id,
      }),
      z.strictObject({
        index: integer,
        valid: z.literal(false),
        code: text,
        // Present with consent_required. Send it back to accept that delivery mode.
        creatorMode: z.enum(["direct", "inbox"]).optional(),
        fields: z.unknown().optional(),
      }),
    ]),
  ),
});
// This describes the wire format, including ISO strings emitted by PostgreSQL's date serializer.
export const responses = {
  list_brands: z.strictObject({
    items: z.array(brand),
    demoEnabled: flag,
    liveNetworks: z.array(network),
  }),
  list_accounts: accounts,
  get_capabilities: z.strictObject({ items: z.array(capability) }),
  get_overview: z.strictObject({
    published: integer,
    scheduled: integer,
    issues: integer,
    drafts: integer,
    publishedDeliveries: integer,
    scheduledDeliveries: integer,
    upcomingDates: z.array(date),
    queueAgeSeconds: integer,
    paused: flag,
    workerOnline: flag,
    deliveryEnabled: flag,
    blockedDeliveries: integer,
  }),
  get_calendar: z.strictObject({ items: z.array(piece), hasMore: flag }),
  list_media: z.strictObject({ items: z.array(asset), hasMore: flag }),
  create_upload: z.strictObject({
    mediaId: id,
    url: z.url(),
    headers: z.strictObject({ "Content-Type": text }),
    expiresIn: integer,
  }),
  complete_upload: z.strictObject({ mediaId: id, status: text }),
  create_draft: draft,
  update_draft: draft,
  duplicate_post: draft,
  validate_post: preview,
  preview_post: preview,
  schedule_post: scheduled,
  reschedule_post: scheduled,
  publish_now: scheduled,
  preview_bulk: batch,
  bulk_schedule: z.strictObject({ scheduled: z.array(scheduled) }),
  cancel_schedule: z.strictObject({ postId: id, status: z.literal("cancelled") }),
  get_post: piece,
  get_post_results: piece,
  retry_failed_targets: z.strictObject({ postId: id, retried: z.array(id) }),
  get_analytics: report,
  get_timeseries: report,
  get_top_posts: report,
  get_sync_status: accounts,
  export_analytics: report,
  list_labels: z.strictObject({
    items: z.array(z.strictObject({ id, name: text, color: text, posts: integer })),
  }),
  save_label: z.strictObject({ id, name: text, color: text }),
  delete_label: removed,
  set_post_labels: z.strictObject({ postId: id, labelIds: z.array(id) }),
  list_queues: z.strictObject({
    items: z.array(
      z.strictObject({
        id,
        name: text,
        timezone: text,
        days: z.array(integer),
        times: z.array(text),
        spreadMinutes: integer,
        scheduled: integer,
        nextSlots: z.array(date),
      }),
    ),
  }),
  save_queue: saved,
  delete_queue: removed,
  add_to_queue: z.strictObject({ scheduled: z.array(scheduled) }),
  list_recurrences: z.strictObject({
    items: z.array(
      z.strictObject({
        id,
        postId: id,
        revision: integer,
        title: text.nullable(),
        text: text.nullable(),
        accountIds: z.array(id),
        timezone: text,
        days: z.array(integer),
        time: text,
        everyWeeks: integer,
        anchor: text,
        until: text.nullable(),
        creatorMode: z.literal("inbox").nullable(),
        state: text,
        nextAt: date.nullable(),
        lastPostId: id.nullable(),
        lastError: text.nullable(),
      }),
    ),
  }),
  save_recurrence: z.strictObject({ id, nextAt: date, warnings: warnings.optional() }),
  pause_recurrence: z.strictObject({ id, state: text, nextAt: date.nullable() }),
  delete_recurrence: removed,
  list_feeds: z.strictObject({
    items: z.array(
      z.strictObject({
        id,
        name: text,
        url: text,
        template: text,
        accountIds: z.array(id),
        queueId: id.nullable(),
        state: text,
        checkedAt: date.nullable(),
        lastError: text.nullable(),
        posts: integer,
      }),
    ),
  }),
  save_feed: saved,
  pause_feed: z.strictObject({ id, state: text }),
  delete_feed: removed,
  list_comments: z.strictObject({
    accountId: id,
    items: z.array(
      z.strictObject({
        id: text,
        parentId: text.nullable(),
        author: text.nullable(),
        text,
        createdAt: date,
        likes: integer.nullable(),
        hidden: flag.nullable(),
        own: flag,
        answered: flag,
        remoteId: text,
        post: text.nullable(),
        postId: id.nullable(),
        url: text.nullable(),
      }),
    ),
  }),
  reply_to_comment: z.strictObject({ commentId: text, replyId: text }),
  hide_comment: z.strictObject({ commentId: text, hidden: flag }),
  list_alerts: z.strictObject({
    items: z.array(
      z.strictObject({
        id,
        event: text,
        code: text.nullable(),
        accountId: id.nullable(),
        network: network.nullable(),
        account: text.nullable(),
        postId: id.nullable(),
        post: text.nullable(),
        createdAt: date,
        seen: flag,
      }),
    ),
    hasMore: flag,
  }),
} satisfies Record<PublicOperation, z.ZodObject>;
export function responseFor(name: string) {
  return Object.hasOwn(responses, name) ? responses[name as PublicOperation] : undefined;
}
