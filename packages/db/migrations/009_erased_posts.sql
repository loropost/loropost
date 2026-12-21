-- Keep only an identifier for applying later erasures to older backups.
CREATE TABLE erased_posts (
 id uuid PRIMARY KEY,
 workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
 erased_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX erased_posts_by_workspace ON erased_posts(workspace_id,erased_at);
