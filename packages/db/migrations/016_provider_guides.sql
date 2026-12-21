-- Progress is a bookmark, never evidence of a working OAuth grant.
CREATE TABLE provider_guide_progress (
 workspace_id uuid NOT NULL,
 user_id uuid NOT NULL,
 network text NOT NULL CHECK (network IN ('instagram','facebook','youtube','tiktok')),
 step smallint NOT NULL CHECK (step BETWEEN 1 AND 5),
 PRIMARY KEY (workspace_id,user_id,network),
 FOREIGN KEY (workspace_id,user_id) REFERENCES memberships(workspace_id,user_id) ON DELETE CASCADE
);
