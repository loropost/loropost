-- A queue cooldown may move run_at. Only an explicit retry can renew the requested start time.
ALTER TABLE post_targets
  ADD COLUMN retry_requested_at timestamptz,
  ADD COLUMN retry_grant_id uuid REFERENCES access_grants(id),
  ADD CONSTRAINT retry_authorized CHECK ((retry_requested_at IS NULL) = (retry_grant_id IS NULL));

CREATE INDEX pending_retries_for_grant ON post_targets(retry_grant_id,post_id,revision)
  WHERE retry_grant_id IS NOT NULL AND state IN ('queued','sending','processing');
