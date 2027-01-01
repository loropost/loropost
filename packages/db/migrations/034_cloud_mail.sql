-- Never resend an ambiguous email after the provider forgets its key.
ALTER TABLE cloud_mail ADD COLUMN first_attempt_at timestamptz, ADD COLUMN failed_at timestamptz;
-- Older attempts lack a trustworthy first transmission timestamp. A
-- short-lived message is still within the original retry window.
UPDATE cloud_mail SET first_attempt_at=least(now(),CASE WHEN purpose IN ('withdrawal','withdrawal_received')
 THEN expires_at-interval '7 days' ELSE expires_at-interval '24 hours' END)
 WHERE attempts>0 AND sent_at IS NULL;
DROP INDEX cloud_mail_queue;
CREATE INDEX cloud_mail_ready ON cloud_mail(priority DESC,send_after,id) WHERE sent_at IS NULL AND failed_at IS NULL;
CREATE INDEX cloud_mail_budget ON cloud_mail(sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX cloud_mail_inflight ON cloud_mail(lease_until) WHERE sent_at IS NULL;
CREATE INDEX cloud_mail_workspace ON cloud_mail(workspace_id,purpose) WHERE sent_at IS NULL;
