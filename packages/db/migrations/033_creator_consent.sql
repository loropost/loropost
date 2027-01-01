-- Token rotation does not change the connected identity. A fresh consent
-- flow does, including when it reuses the same grant and remote account.
ALTER TABLE social_accounts ADD COLUMN authorization_version integer NOT NULL DEFAULT 0;
-- Existing short-lived previews must be repeated, never upgraded in place.
ALTER TABLE creator_reviews ADD COLUMN authorization_version integer, ADD COLUMN attempt integer;
CREATE INDEX creator_review_target ON creator_reviews(target_id);
