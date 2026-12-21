CREATE INDEX current_approvals_by_grant ON approvals(grant_id,post_id,revision) WHERE invalidated_at IS NULL;
CREATE INDEX credentials_by_owner ON access_grants(workspace_id,user_id,created_at DESC,id) WHERE revoked_at IS NULL;
