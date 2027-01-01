-- A new web service must not assume that workers configured only for app
-- review can release customer posts. Old heartbeats advertise no public
-- coverage until the corresponding workers have been updated.
ALTER TABLE worker_heartbeats ADD COLUMN public_networks text[] NOT NULL DEFAULT '{}';
