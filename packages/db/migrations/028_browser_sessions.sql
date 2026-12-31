-- Browser sign-out spans all workspaces of one verified Cloud identity.
-- Exclude API and OAuth grants and retain historical scheduling approvals.
CREATE INDEX active_browser_sessions ON access_grants(user_id,created_at DESC,id)
 WHERE kind='session' AND revoked_at IS NULL;
