-- A manual refresh or a publication can arrive while a collector is still in flight.
ALTER TABLE social_accounts
  ADD COLUMN sync_lease_id uuid,
  ADD COLUMN sync_lease_until timestamptz,
  ADD COLUMN profile_checked_at timestamptz,
  ADD CONSTRAINT sync_lease_pair CHECK ((sync_lease_id IS NULL) = (sync_lease_until IS NULL));
UPDATE social_accounts SET profile_checked_at=created_at WHERE state<>'disconnected';
CREATE INDEX expired_sync_leases ON social_accounts(sync_lease_until) WHERE sync_lease_id IS NOT NULL;
-- Keep an internal record of delivery without retaining an expired remote identifier.
ALTER TABLE post_targets
  ADD COLUMN remote_checked_at timestamptz,
  ADD COLUMN remote_erased_at timestamptz,
  DROP CONSTRAINT post_targets_check,
  ADD CONSTRAINT published_receipt CHECK (
    (state<>'published' OR (published_at IS NOT NULL AND (remote_id IS NOT NULL OR remote_erased_at IS NOT NULL)))
    AND (remote_erased_at IS NULL OR (state='published' AND remote_id IS NULL AND remote_url IS NULL AND checkpoint IS NULL))
  );
UPDATE post_targets SET remote_id=NULL,remote_url=NULL,remote_erased_at=now(),checkpoint=NULL
 WHERE state='published' AND remote_id='removed-'||id::text;
CREATE INDEX published_for_refresh ON post_targets(account_id,coalesce(remote_checked_at,published_at),id)
 WHERE state='published' AND remote_id IS NOT NULL;
CREATE INDEX youtube_metrics_expiry ON metric_samples(collected_at) WHERE source='youtube';
