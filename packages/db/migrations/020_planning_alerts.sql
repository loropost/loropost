CREATE TABLE labels (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 name text NOT NULL, color text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,brand_id,id),
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX label_names ON labels(brand_id,lower(name));
CREATE TABLE post_labels (
 workspace_id uuid NOT NULL, brand_id uuid NOT NULL, post_id uuid NOT NULL, label_id uuid NOT NULL,
 PRIMARY KEY(post_id,label_id),
 FOREIGN KEY(workspace_id,brand_id,post_id) REFERENCES posts(workspace_id,brand_id,id) ON DELETE CASCADE,
 FOREIGN KEY(workspace_id,brand_id,label_id) REFERENCES labels(workspace_id,brand_id,id) ON DELETE CASCADE
);
CREATE INDEX labelled_posts ON post_labels(label_id);

-- Weekly publishing slots. ISO weekdays, local times, and an optional random delay in minutes.
CREATE TABLE posting_queues (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 name text NOT NULL, timezone text NOT NULL, days integer[] NOT NULL, times text[] NOT NULL,
 spread_minutes integer NOT NULL DEFAULT 0 CHECK(spread_minutes BETWEEN 0 AND 240),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(workspace_id,brand_id,id),
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX queue_names ON posting_queues(brand_id,lower(name));
ALTER TABLE posts ADD COLUMN queue_id uuid REFERENCES posting_queues ON DELETE SET NULL,
 ADD COLUMN queue_slot timestamptz;
CREATE UNIQUE INDEX one_post_per_slot ON posts(queue_id,queue_slot) WHERE queue_slot IS NOT NULL;

-- Repeats one approved revision. Editing the source post never changes what was approved.
CREATE TABLE recurrences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 post_id uuid NOT NULL, revision integer NOT NULL, grant_id uuid NOT NULL REFERENCES access_grants,
 timezone text NOT NULL, days integer[] NOT NULL, time text NOT NULL,
 every_weeks integer NOT NULL DEFAULT 1 CHECK(every_weeks BETWEEN 1 AND 52),
 anchor date NOT NULL, until date, creator_mode text CHECK(creator_mode='inbox'),
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','ended')),
 next_at timestamptz, last_at timestamptz, last_post_id uuid REFERENCES posts ON DELETE SET NULL, last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,brand_id,post_id,revision)
  REFERENCES post_revisions(workspace_id,brand_id,post_id,revision) ON DELETE CASCADE
);
CREATE INDEX due_recurrences ON recurrences(next_at) WHERE state='active';
CREATE INDEX recurrence_sources ON recurrences(post_id);

CREATE TABLE rss_feeds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 grant_id uuid NOT NULL REFERENCES access_grants, name text NOT NULL, url text NOT NULL,
 template text NOT NULL, account_ids uuid[] NOT NULL,
 queue_id uuid REFERENCES posting_queues ON DELETE SET NULL,
 -- An automatic feed falls back to drafts when its queue is deleted.
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused')),
 etag text, modified text, next_at timestamptz NOT NULL DEFAULT now(), lease_until timestamptz,
 checked_at timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(brand_id,url),
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX due_feeds ON rss_feeds(next_at) WHERE state='active';
CREATE TABLE rss_items (
 feed_id uuid NOT NULL REFERENCES rss_feeds ON DELETE CASCADE, digest text NOT NULL,
 post_id uuid REFERENCES posts ON DELETE SET NULL, seen_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(feed_id,digest)
);

CREATE INDEX feed_posts ON rss_items(post_id) WHERE post_id IS NOT NULL;

CREATE TABLE alerts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 event text NOT NULL, account_id uuid REFERENCES social_accounts ON DELETE CASCADE,
 post_id uuid REFERENCES posts ON DELETE CASCADE, target_id uuid REFERENCES post_targets ON DELETE CASCADE,
 code text, dedupe text UNIQUE, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 seen_at timestamptz,
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX recent_alerts ON alerts(brand_id,created_at DESC,id);
-- The remaining indexes serve cascading deletions.
CREATE INDEX alerts_by_post ON alerts(post_id);
CREATE INDEX alerts_by_target ON alerts(target_id);
CREATE TABLE webhooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, brand_id uuid NOT NULL,
 name text NOT NULL, format text NOT NULL CHECK(format IN ('json','slack','discord')),
 language text NOT NULL CHECK(language IN ('en','es')), host text NOT NULL,
 -- The address can carry a credential, so it is sealed together with the signing secret.
 endpoint text NOT NULL, events text[] NOT NULL, active boolean NOT NULL DEFAULT true,
 last_sent_at timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(workspace_id,brand_id) REFERENCES brands(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX webhooks_by_brand ON webhooks(brand_id);
CREATE TABLE webhook_deliveries (
 webhook_id uuid NOT NULL REFERENCES webhooks ON DELETE CASCADE,
 alert_id uuid NOT NULL REFERENCES alerts ON DELETE CASCADE,
 attempts integer NOT NULL DEFAULT 0, next_at timestamptz DEFAULT clock_timestamp(),
 sent_at timestamptz, PRIMARY KEY(webhook_id,alert_id)
);
CREATE UNIQUE INDEX webhook_names ON webhooks(brand_id,lower(name));
CREATE INDEX deliveries_by_alert ON webhook_deliveries(alert_id);
CREATE INDEX due_webhooks ON webhook_deliveries(next_at) WHERE next_at IS NOT NULL;

-- Every path that settles a delivery goes through these rows, so no caller can forget an alert.
CREATE FUNCTION alert_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO alerts(workspace_id,brand_id,event,account_id,post_id,target_id,code)
 VALUES (NEW.workspace_id,NEW.brand_id,'delivery.'||NEW.state,NEW.account_id,NEW.post_id,NEW.id,NEW.error_code);
 RETURN NULL;
END $$;
CREATE TRIGGER delivery_alerts AFTER UPDATE OF state ON post_targets FOR EACH ROW
 WHEN (NEW.state IS DISTINCT FROM OLD.state AND NEW.state IN ('published','failed','action_required','uncertain')
  AND NEW.error_code IS DISTINCT FROM 'manual_resolution')
 EXECUTE FUNCTION alert_delivery();
CREATE FUNCTION alert_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO alerts(workspace_id,brand_id,event,account_id)
 VALUES (NEW.workspace_id,NEW.brand_id,'account.reconnect',NEW.id);
 RETURN NULL;
END $$;
CREATE TRIGGER account_alerts AFTER UPDATE OF state ON social_accounts FOR EACH ROW
 WHEN (NEW.state='reconnect' AND OLD.state IS DISTINCT FROM 'reconnect')
 EXECUTE FUNCTION alert_account();
CREATE FUNCTION queue_webhooks() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO webhook_deliveries(webhook_id,alert_id)
 -- The lock skips a webhook that is being deleted, which would otherwise undo the delivery result.
 SELECT id,NEW.id FROM webhooks WHERE brand_id=NEW.brand_id AND active AND NEW.event=ANY(events) FOR KEY SHARE;
 RETURN NULL;
END $$;
CREATE TRIGGER alert_webhooks AFTER INSERT ON alerts FOR EACH ROW EXECUTE FUNCTION queue_webhooks();
