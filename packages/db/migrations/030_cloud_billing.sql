-- A remote Stripe call must not occupy a pool connection or hold workspace
-- locks. A crashed process loses its claim, and cannot commit after takeover.
CREATE TABLE cloud_billing_leases (
 resource text PRIMARY KEY, holder uuid NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX cloud_billing_expiry ON cloud_billing_leases(expires_at);
CREATE INDEX cloud_events_expiry ON cloud_events(processed_at);
