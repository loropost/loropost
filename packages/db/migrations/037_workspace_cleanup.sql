-- Revoking access and closing a workspace must not scan unrelated tenants'
-- history for every deleted post or grant. Active-only indexes do not cover
-- historical foreign keys checked during cascades.
CREATE INDEX approvals_by_revision ON approvals(post_id,revision);
CREATE INDEX approvals_by_grant ON approvals(grant_id);
CREATE INDEX historical_retry_grants ON post_targets(retry_grant_id) WHERE retry_grant_id IS NOT NULL;
CREATE INDEX revisions_by_author ON post_revisions(author_id);
CREATE INDEX recurrences_by_last_post ON recurrences(last_post_id) WHERE last_post_id IS NOT NULL;
CREATE INDEX recurrences_by_grant ON recurrences(grant_id);
CREATE INDEX recurrences_by_brand ON recurrences(brand_id);
CREATE INDEX feeds_by_grant ON rss_feeds(grant_id);
CREATE INDEX feeds_by_queue ON rss_feeds(queue_id) WHERE queue_id IS NOT NULL;
CREATE INDEX alerts_by_account ON alerts(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX staging_by_asset ON media_staging(media_id);
CREATE INDEX reviews_by_connection ON creator_reviews(account_grant_id);
CREATE INDEX memberships_by_user ON memberships(user_id);
CREATE INDEX auth_by_member ON auth_flows(workspace_id,user_id) WHERE workspace_id IS NOT NULL;
CREATE INDEX invited_by_user ON cloud_invitations(invited_by);
CREATE INDEX closure_by_grant ON cloud_closure_challenges(grant_id);
CREATE INDEX mail_by_workspace ON cloud_mail(workspace_id) WHERE workspace_id IS NOT NULL;
