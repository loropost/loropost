-- Workspace-scoped digests only. Expire the short-lived revocation guard
-- after old authorization flows and any remote revocation have finished.
ALTER TABLE oauth_grants ADD COLUMN revocation_key text;
CREATE INDEX recently_revoked_grants ON oauth_grants(revocation_key,revoked_at)
 WHERE revocation_key IS NOT NULL;
ALTER TABLE auth_flows ADD COLUMN related_accounts text[];
CREATE INDEX workspace_selections ON auth_flows(workspace_id) WHERE purpose='selection';
