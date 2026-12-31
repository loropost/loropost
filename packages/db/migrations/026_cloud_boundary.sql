-- Keep assignment time for new memberships. Unknown historical dates stay null.
ALTER TABLE memberships ADD COLUMN assigned_at timestamptz;
ALTER TABLE memberships ALTER COLUMN assigned_at SET DEFAULT now();

-- A Cloud database remains reserved even after all workspaces are erased.
CREATE TABLE cloud_installation (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 registered_at timestamptz NOT NULL DEFAULT now()
);

-- Keep a mistaken deployment from bootstrapping a private owner or importing
-- a private installation into a managed database. Lock first-use races too.
CREATE FUNCTION check_installation_mode() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(534820042);
 IF TG_TABLE_NAME='installation' THEN
   IF EXISTS(SELECT FROM cloud_installation) OR EXISTS(SELECT FROM cloud_workspaces) OR EXISTS(SELECT FROM cloud_identities) THEN
     RAISE EXCEPTION 'This database is reserved for Cloud';
   END IF;
 ELSE
   IF EXISTS(SELECT FROM installation) THEN
     RAISE EXCEPTION 'This database contains a private installation';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER reserve_private BEFORE INSERT ON installation FOR EACH ROW EXECUTE FUNCTION check_installation_mode();
CREATE TRIGGER reserve_cloud BEFORE INSERT ON cloud_installation FOR EACH ROW EXECUTE FUNCTION check_installation_mode();
CREATE TRIGGER require_cloud BEFORE INSERT ON cloud_workspaces FOR EACH ROW EXECUTE FUNCTION check_installation_mode();
