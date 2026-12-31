export const recoveryActions = [
  "review_permissions",
  "review_input",
  "refresh_preview",
  "open_dashboard",
  "check_delivery",
  "check_upload",
  "check_request",
  "retry_later",
] as const;
type Action = (typeof recoveryActions)[number];

// These are suggestions for a client. They never authorize a tool call.
export function recoveryAction(code: string): Action | undefined {
  switch (code) {
    case "unauthorized":
    case "forbidden":
    case "account_forbidden":
    case "brand_forbidden":
    case "provider_disabled":
    case "permission_denied":
    case "comment_permission":
    case "comment_disabled":
      return "review_permissions";
    case "body_too_large":
    case "invalid_input":
    case "invalid_time":
    case "invalid_range":
    case "invalid_batch":
    case "invalid_destination":
    case "duplicate_destination":
    case "invalid_content":
    case "validation_failed":
    case "invalid_url":
    case "comment_too_long":
      return "review_input";
    case "slot_conflict":
    case "youtube_capacity":
    case "instagram_capacity":
    case "facebook_capacity":
    case "tiktok_capacity":
    case "tiktok_creator_capacity":
    case "linkedin_capacity":
    case "queue_full":
    case "stale_revision":
    case "approval_missing":
    case "invalid_status":
      return "refresh_preview";
    case "consent_required":
    case "reconnect":
    case "storage_quota":
      return "open_dashboard";
    case "reply_unconfirmed":
    case "delivery_started":
    case "not_retryable":
    case "receipt_required":
    case "not_resolvable":
      return "check_delivery";
    case "media_not_ready":
    case "upload_expired":
    case "too_many_uploads":
    case "file_too_large":
      return "check_upload";
    case "response_contract_failed":
    case "internal_error":
    case "idempotency_conflict":
      return "check_request";
    case "rate_limited":
    case "instagram_capacity_unavailable":
    case "concurrent_update":
      return "retry_later";
    default:
      return undefined;
  }
}
