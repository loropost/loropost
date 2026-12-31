-- Contract references are distinct from Stripe identifiers. A later purchase
-- has a new reference; a retry of the same webhook keeps the original one.
ALTER TABLE cloud_workspaces ADD COLUMN contract_id uuid UNIQUE;
UPDATE cloud_workspaces SET contract_id=gen_random_uuid() WHERE subscription_id IS NOT NULL;
ALTER TABLE cloud_workspaces ADD COLUMN purge_after timestamptz;
CREATE INDEX closing_workspaces ON cloud_workspaces(purge_after,closing_at) WHERE closing_at IS NOT NULL;

CREATE TABLE cloud_closure_challenges (
 workspace_id uuid PRIMARY KEY REFERENCES cloud_workspaces ON DELETE CASCADE,
 grant_id uuid NOT NULL REFERENCES access_grants ON DELETE CASCADE,
 code_hash text NOT NULL, expires_at timestamptz NOT NULL
);
-- A receipt may outlive the account. Encrypt the name, email and original
-- declaration together. Retain no provider data or user content here.
CREATE TABLE cloud_withdrawals (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL,
 contract_id uuid UNIQUE NOT NULL, details text NOT NULL,
 submitted_at timestamptz NOT NULL, resolved_at timestamptz
);
CREATE INDEX pending_withdrawals ON cloud_withdrawals(submitted_at) WHERE resolved_at IS NULL;
CREATE TABLE cloud_operator_factors (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE, last_counter bigint NOT NULL
);
CREATE TABLE cloud_erased (
 workspace_id uuid PRIMARY KEY, erased_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX active_cloud_subscriptions ON cloud_workspaces(status,paid_until)
 WHERE closing_at IS NULL AND suspended_at IS NULL;
CREATE INDEX cloud_operator_actions ON cloud_operator_log(created_at);
