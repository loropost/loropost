ALTER TABLE social_accounts
  DROP CONSTRAINT social_accounts_network_check,
  ADD CONSTRAINT social_accounts_network_check
    CHECK (network IN ('instagram','facebook','youtube','tiktok','linkedin'));
ALTER TABLE provider_guide_progress
  DROP CONSTRAINT provider_guide_progress_network_check,
  ADD CONSTRAINT provider_guide_progress_network_check
    CHECK (network IN ('instagram','facebook','youtube','tiktok','linkedin'));
-- The last moment a connection can keep working without the owner. Null when it renews itself.
ALTER TABLE oauth_grants ADD COLUMN renew_by timestamptz;
-- Instagram Unified Login tokens have a fixed lifetime and no refresh token.
UPDATE oauth_grants SET renew_by=expires_at
WHERE provider='instagram' AND 'instagram_basic'=ANY(scopes) AND revoked_at IS NULL;
