-- Optional display metadata. Never store CDN URLs or send photos through the API or MCP.
ALTER TABLE social_accounts
  ADD COLUMN profile_handle varchar(100),
  ADD COLUMN profile_image bytea CHECK (octet_length(profile_image) <= 24576),
  ADD COLUMN profile_image_at timestamptz,
  ADD CONSTRAINT account_photo_pair CHECK ((profile_image IS NULL) = (profile_image_at IS NULL));

-- Refresh already connected accounts without changing paused or rate-limited accounts.
UPDATE social_accounts SET next_sync_at=now()
WHERE state='active' AND grant_id IS NOT NULL AND sync_lease_id IS NULL
  AND sync_error IS NULL AND next_sync_at > now();
