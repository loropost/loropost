-- Creator consent belongs to the exact approved revision, timing and delivery mode.
ALTER TABLE approvals ADD COLUMN creator_mode text CHECK(creator_mode IN ('inbox','direct'));
