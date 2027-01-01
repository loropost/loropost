-- Interrupted uploads go through 'deleting', not directly to 'deleted'.
-- Releasing that reservation must never refund usage for a verified file.
DROP TRIGGER release_upload ON media_assets;
CREATE TRIGGER release_upload AFTER UPDATE OF status ON media_assets
 FOR EACH ROW WHEN(NEW.status IN ('invalid','deleting','deleted') AND OLD.status IN ('uploading','verifying'))
 EXECUTE FUNCTION release_reservation();

-- Only the verifier can move an object out of the incoming prefix.
DELETE FROM cloud_usage u USING media_assets m
 WHERE u.item_id=m.id AND u.workspace_id=m.workspace_id AND u.kind='upload'
 AND m.status IN ('invalid','deleting','deleted')
 AND m.object_key='incoming/'||m.workspace_id||'/'||m.id;
