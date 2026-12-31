-- Per-workspace head lookup for the fair dispatcher under a burst.
-- The global pending_targets index still serves quiet periods.
CREATE INDEX workspace_pending_targets ON post_targets(workspace_id,run_at,id)
 WHERE state IN ('queued','processing','sending');
