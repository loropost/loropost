CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE,
 password_hash text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE installation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 owner_id uuid NOT NULL REFERENCES users
);
CREATE TABLE workspaces (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL, paused boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE memberships (
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 role text NOT NULL CHECK (role IN ('owner','editor','viewer')),
 PRIMARY KEY (workspace_id,user_id)
);
CREATE TABLE brands (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
 name text NOT NULL, timezone text NOT NULL, simulated boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (workspace_id,id), UNIQUE (workspace_id,name)
);
CREATE TABLE oauth_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL,
 brand_id uuid NOT NULL, provider text NOT NULL, identity text NOT NULL,
 credentials text NOT NULL, scopes text[] NOT NULL, expires_at timestamptz,
 refreshed_at timestamptz DEFAULT now(), revoked_at timestamptz,
 UNIQUE(workspace_id,brand_id,id), UNIQUE(workspace_id,brand_id,provider,identity),
 FOREIGN KEY (workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE TABLE social_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL,
 brand_id uuid NOT NULL, grant_id uuid,
 network text NOT NULL CHECK(network IN ('instagram','facebook','youtube','tiktok')),
 remote_id text NOT NULL, name text NOT NULL,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','reconnect','disconnected')),
 behavior text NOT NULL DEFAULT 'success' CHECK (behavior IN ('success','fail_once','ambiguous','manual','slow','lost_reply')),
 next_sync_at timestamptz DEFAULT now(), last_synced_at timestamptz, sync_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,brand_id,id), UNIQUE(workspace_id,network,remote_id),
 FOREIGN KEY (workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE,
 FOREIGN KEY (workspace_id,brand_id,grant_id) REFERENCES oauth_grants(workspace_id,brand_id,id)
);
CREATE INDEX accounts_by_sync ON social_accounts(next_sync_at) WHERE state='active';
CREATE TABLE access_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 workspace_id uuid NOT NULL, user_id uuid NOT NULL,
 label text NOT NULL, fingerprint text NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN ('session','token','oauth')),
 scopes text[] NOT NULL, brand_id uuid, account_ids uuid[], audience text NOT NULL,
 expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY (workspace_id,user_id) REFERENCES memberships(workspace_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY (workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX active_grants ON access_grants(workspace_id,user_id) WHERE revoked_at IS NULL;
CREATE TABLE auth_flows (
 digest text PRIMARY KEY, workspace_id uuid NOT NULL, user_id uuid NOT NULL,
 purpose text NOT NULL, data jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 FOREIGN KEY (workspace_id,user_id) REFERENCES memberships(workspace_id,user_id) ON DELETE CASCADE
);
CREATE INDEX expiring_flows ON auth_flows(expires_at);
CREATE TABLE rate_limits (
 bucket text PRIMARY KEY, hits integer NOT NULL, reset_at timestamptz NOT NULL
);
CREATE INDEX expiring_limits ON rate_limits(reset_at);
CREATE TABLE media_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 name text NOT NULL, object_key text NOT NULL UNIQUE, preview_key text,
 size_bytes bigint NOT NULL CHECK(size_bytes>0), mime text NOT NULL, sha256 text,
 width integer, height integer, duration_ms integer, codec text,
 status text NOT NULL DEFAULT 'uploading' CHECK(status IN ('uploading','verifying','ready','invalid','deleting','deleted')),
 error_code text, lease_until timestamptz, lease_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,brand_id,id),
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX media_library ON media_assets(workspace_id,brand_id,created_at DESC,id);
CREATE INDEX pending_media ON media_assets(created_at) WHERE status IN ('verifying','deleting','uploading');
CREATE TABLE posts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 revision integer NOT NULL DEFAULT 1,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','cancelled','closed')),
 scheduled_at timestamptz, timezone text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,brand_id,id),
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX calendar ON posts(workspace_id,brand_id,scheduled_at,id);
CREATE INDEX recent_posts ON posts(workspace_id,brand_id,updated_at DESC,id);
CREATE TABLE post_revisions (
 workspace_id uuid NOT NULL, brand_id uuid NOT NULL, post_id uuid NOT NULL, revision integer NOT NULL,
 content jsonb NOT NULL, author_id uuid NOT NULL REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(post_id,revision), UNIQUE(workspace_id,brand_id,post_id,revision),
 FOREIGN KEY(workspace_id,brand_id,post_id) REFERENCES posts(workspace_id,brand_id,id) ON DELETE CASCADE
);
CREATE TABLE post_media (
 workspace_id uuid NOT NULL, brand_id uuid NOT NULL, post_id uuid NOT NULL, revision integer NOT NULL,
 media_id uuid NOT NULL, PRIMARY KEY(post_id,revision,media_id),
 FOREIGN KEY(workspace_id,brand_id,post_id,revision) REFERENCES post_revisions(workspace_id,brand_id,post_id,revision) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,brand_id,media_id) REFERENCES media_assets(workspace_id,brand_id,id)
);
CREATE INDEX media_usage ON post_media(media_id);
CREATE TABLE approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 post_id uuid NOT NULL, revision integer NOT NULL,
 grant_id uuid NOT NULL REFERENCES access_grants, scheduled_at timestamptz NOT NULL, timezone text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), invalidated_at timestamptz,
 FOREIGN KEY(workspace_id,brand_id,post_id,revision) REFERENCES post_revisions(workspace_id,brand_id,post_id,revision) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_approval ON approvals(post_id) WHERE invalidated_at IS NULL;
-- One queue item per destination. No parallel queue can disagree with delivery state.
CREATE TABLE post_targets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 post_id uuid NOT NULL, revision integer NOT NULL, account_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','queued','sending','processing','published','failed','action_required','uncertain','cancelled')),
 run_at timestamptz, lease_id uuid, lease_until timestamptz, attempt integer NOT NULL DEFAULT 0, polls integer NOT NULL DEFAULT 0,
 checkpoint text, remote_id text, remote_url text, error_code text, published_at timestamptz, started_at timestamptz,
 UNIQUE(post_id,revision,account_id),
 FOREIGN KEY(workspace_id,brand_id,post_id,revision) REFERENCES post_revisions(workspace_id,brand_id,post_id,revision) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,brand_id,account_id) REFERENCES social_accounts(workspace_id,brand_id,id),
 CHECK(state!='published' OR (remote_id IS NOT NULL AND published_at IS NOT NULL))
);
CREATE INDEX pending_targets ON post_targets(run_at,id) WHERE state IN ('queued','processing','sending');
CREATE INDEX target_history ON post_targets(account_id,state,published_at DESC);
CREATE UNIQUE INDEX one_remote_receipt ON post_targets(account_id,remote_id) WHERE remote_id IS NOT NULL;
CREATE TABLE delivery_attempts (
 id uuid PRIMARY KEY, target_id uuid NOT NULL REFERENCES post_targets ON DELETE CASCADE,
 operation text NOT NULL, started_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz,
 outcome text, error_code text
);
CREATE INDEX attempts_by_target ON delivery_attempts(target_id,started_at);
CREATE TABLE simulation_receipts (
 target_id uuid PRIMARY KEY REFERENCES post_targets ON DELETE CASCADE,
 remote_id uuid NOT NULL DEFAULT gen_random_uuid(), requests integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE metric_samples (
 workspace_id uuid NOT NULL, brand_id uuid NOT NULL, account_id uuid NOT NULL,
 remote_id text NOT NULL DEFAULT '', metric text NOT NULL, period date NOT NULL,
 value bigint NOT NULL, unit text NOT NULL DEFAULT 'count', source text NOT NULL,
 collected_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,remote_id,metric,period),
 FOREIGN KEY(workspace_id,brand_id,account_id) REFERENCES social_accounts(workspace_id,brand_id,id) ON DELETE CASCADE
);
CREATE INDEX analytics_period ON metric_samples(account_id,period DESC,remote_id,metric);
CREATE TABLE request_keys (
 grant_id uuid NOT NULL REFERENCES access_grants ON DELETE CASCADE, request_key text NOT NULL,
 digest text NOT NULL, result jsonb, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(grant_id,request_key)
);
CREATE TABLE audit_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE, grant_id uuid,
 action text NOT NULL, subject_id uuid, outcome text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_workspace ON audit_events(workspace_id,created_at DESC);
CREATE TABLE webhook_events (
 provider text NOT NULL, digest text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(provider,digest)
);
CREATE TABLE worker_heartbeats (
 id uuid PRIMARY KEY, last_seen_at timestamptz NOT NULL, version text NOT NULL
);
