-- One-time links with which a platform administrator makes their own account. Only adds.
-- Written by `scripts/admin.mjs`, which needs the rights of the database. The app itself cannot create such a link.
CREATE TABLE admin_invites (
  -- Only the hash. The link itself is shown once, to whoever ran the script.
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) WITHOUT ROWID;

-- When this person started a free trial. Stays when they close the business, so one person gets one trial.
ALTER TABLE users ADD COLUMN trial_at TEXT;
UPDATE users SET trial_at = (SELECT MIN(s.updated_at) FROM subscriptions s JOIN memberships m ON m.tenant_id = s.tenant_id WHERE m.user_id = users.id AND m.role = 'owner' AND s.trial = 1);
