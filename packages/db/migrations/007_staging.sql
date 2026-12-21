-- Protect copies created by an interrupted verifier from becoming permanent orphans.
CREATE TABLE media_staging (
  lease_id uuid PRIMARY KEY,
  media_id uuid NOT NULL REFERENCES media_assets ON DELETE CASCADE,
  object_key text NOT NULL UNIQUE,
  collect_at timestamptz NOT NULL DEFAULT (now()+interval '1 hour')
);
CREATE INDEX media_staging_due ON media_staging(collect_at);
ALTER TABLE media_assets ADD COLUMN verification_attempts smallint NOT NULL DEFAULT 0;
