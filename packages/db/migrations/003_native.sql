ALTER TABLE post_targets ADD COLUMN native_at timestamptz;
CREATE INDEX native_bookings ON post_targets(workspace_id,native_at) WHERE native_at IS NOT NULL AND state IN ('sending','processing','uncertain','action_required');
