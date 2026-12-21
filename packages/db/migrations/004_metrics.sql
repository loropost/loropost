ALTER TABLE metric_samples ALTER COLUMN value TYPE numeric(22,4);
ALTER TABLE metric_samples ADD COLUMN remote_title text;
ALTER TABLE metric_samples ADD COLUMN format text;
ALTER TABLE metric_samples ADD COLUMN timezone text NOT NULL DEFAULT 'UTC';
