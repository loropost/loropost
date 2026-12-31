-- Never infer non-payment from a timestamp alone. Only an explicit dismissal,
-- verified expiry or completed Checkout can release a pending payment intent.
ALTER TABLE cloud_checkouts ADD COLUMN locale text NOT NULL DEFAULT 'en' CHECK(locale IN ('en','es'));
ALTER TABLE cloud_checkouts ADD COLUMN requested_at timestamptz;
CREATE UNIQUE INDEX one_pending_checkout ON cloud_checkouts(owner_id)
 WHERE abandoned_at IS NULL AND completed_at IS NULL;
CREATE INDEX checkout_by_owner ON cloud_checkouts(owner_id,completed_at);
