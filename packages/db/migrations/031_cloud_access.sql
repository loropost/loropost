-- Session expiry keeps approvals. Removing the team member who enabled a
-- destination must pause it, including already queued notifications.
ALTER TABLE webhooks ADD COLUMN approved_by uuid;
ALTER TABLE webhooks ADD FOREIGN KEY (workspace_id,approved_by)
 REFERENCES memberships(workspace_id,user_id) ON DELETE CASCADE;
CREATE INDEX webhooks_approver ON webhooks(workspace_id,approved_by);
CREATE INDEX member_grants ON access_grants(workspace_id,user_id,kind,created_at DESC);
CREATE INDEX invitation_expiry ON cloud_invitations(expires_at);
