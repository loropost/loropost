-- No tokens, social profile data or signed URLs are retained in a review.
CREATE TABLE creator_reviews(
 grant_id uuid NOT NULL REFERENCES access_grants ON DELETE CASCADE,
 target_id uuid NOT NULL REFERENCES post_targets ON DELETE CASCADE,
 account_grant_id uuid NOT NULL REFERENCES oauth_grants ON DELETE CASCADE,
 retry boolean NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(grant_id,target_id)
);
CREATE INDEX expiring_creator_reviews ON creator_reviews(expires_at);
