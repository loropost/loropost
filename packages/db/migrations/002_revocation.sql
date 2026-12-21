CREATE TABLE pending_revocations (
 grant_id uuid PRIMARY KEY REFERENCES oauth_grants ON DELETE CASCADE,
 provider text NOT NULL, credentials text NOT NULL, attempts integer NOT NULL DEFAULT 0,
 next_attempt timestamptz NOT NULL DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX revoke_due ON pending_revocations(next_attempt);
CREATE INDEX provider_identity ON social_accounts(network,remote_id);
ALTER TABLE oauth_grants ADD COLUMN subject_fingerprint text;
CREATE INDEX provider_subject ON oauth_grants(provider,subject_fingerprint) WHERE revoked_at IS NULL;
CREATE INDEX active_credentials ON oauth_grants(expires_at) WHERE revoked_at IS NULL;
