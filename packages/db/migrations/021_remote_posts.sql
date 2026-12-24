-- Every post seen on a connected channel, including those created outside LoroPost.
-- It gives each measurement its publication date, link and a small picture.
CREATE TABLE remote_posts (
 workspace_id uuid NOT NULL, brand_id uuid NOT NULL, account_id uuid NOT NULL,
 remote_id text NOT NULL CHECK(remote_id<>''), published_at timestamptz NOT NULL,
 title text, format text, url text,
 thumbnail bytea CHECK(octet_length(thumbnail)<=40960), thumbnail_at timestamptz,
 seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,remote_id),
 CONSTRAINT post_picture_pair CHECK((thumbnail IS NULL)=(thumbnail_at IS NULL)),
 FOREIGN KEY(workspace_id,brand_id,account_id) REFERENCES social_accounts(workspace_id,brand_id,id) ON DELETE CASCADE
);
CREATE INDEX remote_posts_by_date ON remote_posts(account_id,published_at DESC);
-- The listing is complete from posts_from onwards. Comparisons need that date.
ALTER TABLE social_accounts ADD COLUMN posts_from timestamptz, ADD COLUMN posts_checked_at timestamptz;
