CREATE TABLE authenticators (
 user_id uuid PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 secret text NOT NULL,
 last_counter bigint NOT NULL,
 recovery_hashes text[] NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
