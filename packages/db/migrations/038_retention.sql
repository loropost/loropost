-- Global expiration queries cannot use indexes led by workspace_id.
CREATE INDEX usage_expiry ON cloud_usage(month);
CREATE INDEX failed_mail_expiry ON cloud_mail(failed_at) WHERE failed_at IS NOT NULL;
CREATE INDEX request_expiry ON request_keys(created_at);
CREATE INDEX audit_expiry ON audit_events(created_at) WHERE outcome NOT IN ('success','revoked');
CREATE INDEX webhook_expiry ON webhook_events(received_at);
CREATE INDEX closure_expiry ON cloud_closure_challenges(expires_at);

CREATE INDEX expired_thumbnails ON remote_posts(thumbnail_at) WHERE thumbnail_at IS NOT NULL;
CREATE INDEX provider_post_age ON remote_posts(account_id,seen_at);
CREATE INDEX expired_profile_images ON social_accounts(profile_image_at) WHERE profile_image_at IS NOT NULL;
CREATE INDEX expired_profile_handles ON social_accounts(profile_checked_at) WHERE profile_handle IS NOT NULL;
CREATE INDEX stale_transfers ON post_targets(started_at)
  WHERE state<>'published' AND (checkpoint IS NOT NULL OR remote_id IS NOT NULL);
