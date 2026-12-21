-- Identify a running worker separately from one with delivery enabled.
ALTER TABLE worker_heartbeats ADD COLUMN delivery_enabled boolean;
ALTER TABLE worker_heartbeats ADD COLUMN demo_enabled boolean;
ALTER TABLE worker_heartbeats ADD COLUMN live_networks text[] NOT NULL DEFAULT '{}';
CREATE INDEX brand_queue_review ON post_targets(workspace_id,brand_id,account_id)
 WHERE state IN ('queued','sending','processing','failed','action_required','uncertain');
CREATE INDEX brand_recent_delivery ON post_targets(workspace_id,brand_id,started_at DESC)
 WHERE started_at IS NOT NULL;
CREATE INDEX brand_confirmed ON post_targets(workspace_id,brand_id,published_at DESC)
 WHERE state='published';
-- Include local reservations alongside submissions that may already be live at the provider.
DROP INDEX native_bookings;
CREATE INDEX brand_native_schedules ON post_targets(workspace_id,native_at)
 WHERE native_at IS NOT NULL AND state NOT IN ('cancelled','published','failed');
CREATE INDEX recent_rate_limit ON delivery_attempts(started_at DESC,target_id)
 WHERE error_code='rate_limited';
