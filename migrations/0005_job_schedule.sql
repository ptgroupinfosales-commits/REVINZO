-- When the scheduled job last looked at a business. Businesses take turns, so one busy business cannot hold up the rest.
ALTER TABLE tenants ADD COLUMN jobs_ran_at TEXT;
-- Separate from sending: a long campaign must not hold up automatic messages.
ALTER TABLE tenants ADD COLUMN planned_at TEXT;
ALTER TABLE tenants ADD COLUMN hourly_ran_at TEXT;
