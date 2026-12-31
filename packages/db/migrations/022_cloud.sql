-- Existing installations keep their single owner and no Cloud billing rows.
-- A former member can still be the author of a post. Retire access without
-- cascading away the attribution, the audit history or a delivery receipt.
ALTER TABLE memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE memberships ADD CONSTRAINT memberships_role_check CHECK(role IN ('owner','admin','editor','viewer'));
ALTER TABLE memberships ADD COLUMN removed_at timestamptz;
ALTER TABLE memberships ADD COLUMN brand_id uuid;
ALTER TABLE memberships ADD FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id);
ALTER TABLE memberships ADD CHECK(brand_id IS NULL OR role IN ('editor','viewer'));
CREATE INDEX active_memberships ON memberships(user_id,workspace_id) WHERE removed_at IS NULL;
ALTER TABLE access_grants ADD COLUMN withdrawn_at timestamptz;

CREATE TABLE cloud_workspaces (
 workspace_id uuid PRIMARY KEY REFERENCES workspaces ON DELETE CASCADE,
 plan text NOT NULL DEFAULT 'creator' CHECK(plan IN ('creator','pro','agency')),
 cadence text NOT NULL DEFAULT 'month' CHECK(cadence IN ('month','year')),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','trialing','active','past_due','ended','internal','review')),
 paid_until timestamptz, cancel_at_end boolean NOT NULL DEFAULT false,
 customer_id text UNIQUE, subscription_id text UNIQUE, subscription_started timestamptz,
 suspended_at timestamptz, closing_at timestamptz, last_claim_at timestamptz,
 locale text NOT NULL DEFAULT 'en' CHECK(locale IN ('en','es')),
 CHECK(status NOT IN ('trialing','active','review') OR paid_until IS NOT NULL)
);
CREATE INDEX cloud_queue ON cloud_workspaces(last_claim_at NULLS FIRST,workspace_id);
CREATE INDEX cloud_trials ON cloud_workspaces(paid_until) WHERE status='trialing';
-- Empty or missing subscriptions cannot run background tasks. The private
-- version is also barred from executing a Cloud queue after a config mistake.
CREATE FUNCTION workspace_available(wid uuid, hosted boolean) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN hosted THEN EXISTS(
   SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=wid AND c.suspended_at IS NULL
    AND c.closing_at IS NULL AND (c.status='internal' OR
      (c.status IN ('trialing','active','review') AND c.paid_until>statement_timestamp())))
 ELSE NOT EXISTS(SELECT 1 FROM cloud_workspaces c WHERE c.workspace_id=wid) END
$$;

CREATE TABLE cloud_identities (
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 provider text NOT NULL CHECK(provider IN ('google','apple','email')),
 subject text NOT NULL, verified_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(provider,subject), UNIQUE(user_id,provider)
);
CREATE TABLE cloud_challenges (
 fingerprint text PRIMARY KEY, purpose text NOT NULL CHECK(purpose IN ('email','google','apple')),
 browser_hash text NOT NULL, payload text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX cloud_challenge_expiry ON cloud_challenges(expires_at);
CREATE TABLE cloud_invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL REFERENCES cloud_workspaces ON DELETE CASCADE,
 email text NOT NULL, role text NOT NULL CHECK(role IN ('admin','editor','viewer')), brand_id uuid,
 invited_by uuid NOT NULL REFERENCES users, expires_at timestamptz NOT NULL,
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE,
 CHECK(brand_id IS NULL OR role IN ('editor','viewer')), UNIQUE(workspace_id,email)
);
CREATE INDEX cloud_invite_recipient ON cloud_invitations(email,expires_at);
CREATE TABLE cloud_mail (
 id uuid PRIMARY KEY, purpose text NOT NULL, message text NOT NULL,
 priority smallint NOT NULL DEFAULT 0, send_after timestamptz NOT NULL DEFAULT now(),
 attempts smallint NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL,
 lease_until timestamptz, dedupe text UNIQUE, sent_at timestamptz,
 workspace_id uuid REFERENCES cloud_workspaces ON DELETE CASCADE
);
CREATE INDEX cloud_mail_queue ON cloud_mail(priority DESC,send_after) WHERE sent_at IS NULL;
CREATE TABLE cloud_usage (
 workspace_id uuid NOT NULL REFERENCES cloud_workspaces ON DELETE CASCADE,
 item_id uuid PRIMARY KEY, month date NOT NULL, kind text NOT NULL CHECK(kind IN ('upload','delivery')),
 bytes bigint NOT NULL CHECK(bytes>=0)
);
CREATE INDEX cloud_usage_month ON cloud_usage(workspace_id,month,kind) INCLUDE(bytes);
-- Cancellations and definitive failures release reservations in the same
-- transaction. A lost provider reply still consumes the original reservation.
CREATE FUNCTION release_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM cloud_usage WHERE workspace_id=NEW.workspace_id AND item_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER release_delivery AFTER UPDATE OF state ON post_targets
 FOR EACH ROW WHEN(NEW.state IN ('failed','cancelled') AND NEW.published_at IS NULL)
 EXECUTE FUNCTION release_reservation();
CREATE TRIGGER release_upload AFTER UPDATE OF status ON media_assets
 FOR EACH ROW WHEN(NEW.status IN ('invalid','deleted') AND OLD.status IN ('uploading','verifying'))
 EXECUTE FUNCTION release_reservation();

CREATE TABLE cloud_checkouts (
 id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES cloud_workspaces ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users, price text NOT NULL, offer text NOT NULL CHECK(offer IN ('trial','recovery','standard')),
 session_id text UNIQUE, created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 abandoned_at timestamptz, completed_at timestamptz
);
CREATE INDEX cloud_checkout_by_space ON cloud_checkouts(workspace_id,created_at);
CREATE TABLE cloud_events (id text PRIMARY KEY, processed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE cloud_offers (
 subject_hash text PRIMARY KEY, redeemed_at timestamptz NOT NULL DEFAULT now(), subscription_id text NOT NULL
);
CREATE TABLE cloud_operator_log (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL, action text NOT NULL,
 workspace_id uuid, created_at timestamptz NOT NULL DEFAULT now()
);
