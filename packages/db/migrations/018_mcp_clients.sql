-- Keep the authorization and any scheduled approvals attached to one grant
-- while its one-hour bearer token changes. Other credentials are unaffected.
ALTER TABLE access_grants
  ADD COLUMN mcp_client text,
  ADD COLUMN refresh_until timestamptz,
  ADD CONSTRAINT mcp_client_type CHECK (
    (mcp_client IS NULL AND refresh_until IS NULL) OR
    (mcp_client IS NOT NULL AND mcp_client IN ('claude','chatgpt') AND refresh_until IS NOT NULL
      AND kind='oauth' AND audience='mcp' AND brand_id IS NOT NULL)
  );

CREATE TABLE mcp_refresh_tokens (
  fingerprint text PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES access_grants(id) ON DELETE CASCADE,
  consumed boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_active_refresh ON mcp_refresh_tokens(grant_id) WHERE NOT consumed;
CREATE INDEX refresh_history ON mcp_refresh_tokens(grant_id);
