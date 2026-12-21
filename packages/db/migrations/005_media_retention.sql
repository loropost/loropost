-- Upload URLs can be reissued for 30 minutes and last for another 10.
-- Revisit incoming keys after every signed PUT has expired, even for verified assets.
ALTER TABLE media_assets ADD COLUMN purge_incoming_at timestamptz;
UPDATE media_assets SET purge_incoming_at=created_at+interval '1 hour';
ALTER TABLE media_assets ALTER COLUMN purge_incoming_at SET DEFAULT (now()+interval '1 hour');
CREATE INDEX media_purge ON media_assets(purge_incoming_at) WHERE purge_incoming_at IS NOT NULL;
CREATE INDEX media_invalid ON media_assets(created_at) WHERE status='invalid';
CREATE INDEX media_reservations ON media_assets(workspace_id,status) INCLUDE (size_bytes) WHERE status!='deleted';
