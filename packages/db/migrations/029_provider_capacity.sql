-- A booking can move or disappear. An attempted provider write can use up
-- a quota even when its reply is lost. Keep these records separate from billing.
CREATE TABLE cloud_provider_slots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 target_id uuid,
 network text NOT NULL CHECK(network IN ('instagram','facebook','youtube','tiktok','linkedin')),
 subject text NOT NULL,
 slot_at timestamptz NOT NULL,
 spent boolean NOT NULL DEFAULT false,
 confirmed boolean NOT NULL DEFAULT false,
 CHECK(target_id IS NOT NULL OR spent),
 CHECK(NOT confirmed OR spent)
);
CREATE UNIQUE INDEX one_provider_booking ON cloud_provider_slots(target_id) WHERE NOT spent;
CREATE INDEX provider_attempt ON cloud_provider_slots(target_id,slot_at DESC) WHERE spent;
CREATE INDEX provider_day ON cloud_provider_slots(network,slot_at) INCLUDE(subject);
CREATE INDEX provider_account ON cloud_provider_slots(network,subject,slot_at) INCLUDE(confirmed);
CREATE INDEX provider_expiry ON cloud_provider_slots(slot_at) WHERE spent;

CREATE FUNCTION release_provider_booking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM cloud_provider_slots WHERE target_id=OLD.id AND NOT spent;
 IF TG_OP='DELETE' THEN
   UPDATE cloud_provider_slots SET target_id=NULL WHERE target_id=OLD.id AND spent;
 ELSIF NEW.published_at IS NOT NULL THEN
   UPDATE cloud_provider_slots SET confirmed=true WHERE id=(
     SELECT id FROM cloud_provider_slots WHERE target_id=OLD.id AND spent ORDER BY slot_at DESC LIMIT 1
   );
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER provider_concluded AFTER UPDATE OF state,published_at ON post_targets
 FOR EACH ROW WHEN(NEW.state IN ('failed','cancelled','action_required','uncertain','published')
 OR NEW.published_at IS NOT NULL) EXECUTE FUNCTION release_provider_booking();
CREATE TRIGGER provider_deleted AFTER DELETE ON post_targets
 FOR EACH ROW EXECUTE FUNCTION release_provider_booking();
