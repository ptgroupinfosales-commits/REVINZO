-- Background job: planning reminders to return continues where the previous run stopped. NULL = nothing in progress.
ALTER TABLE tenants ADD COLUMN rebook_cursor TEXT;
-- How many messages went out today, for the daily limit that keeps us inside the database quota of the free plan.
ALTER TABLE platform_state ADD COLUMN message_day TEXT;
ALTER TABLE platform_state ADD COLUMN message_count INTEGER NOT NULL DEFAULT 0;

-- When the person proved that the mailbox is theirs.
ALTER TABLE users ADD COLUMN email_verified_at TEXT;

-- Someone who signed up but has not opened the link yet. No account exists until then, so an address cannot be claimed
-- by someone else. Only a hash of the link and of the password is stored.
CREATE TABLE pending_signups (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_pending_signups_email ON pending_signups(email);
CREATE INDEX idx_pending_signups_expires ON pending_signups(expires_at);

-- Links sent by email for one purpose each. Hashed, expiring and used once.
CREATE TABLE auth_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email','reset_password','recover_two_step')),
  created_at TEXT NOT NULL,
  -- Losing the second step: the link only works after a waiting time.
  valid_from TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE (user_id, purpose)
);
CREATE INDEX idx_auth_tokens_expires ON auth_tokens(expires_at);

-- The simulated mailbox of LOCAL and TEST. Never written in production. Emptied after a day.
CREATE TABLE mock_emails (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_mock_emails_created ON mock_emails(created_at);

-- Consent to offers by email that waits for the customer to open the link in their own mailbox.
CREATE TABLE consent_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('staff','qr_checkin','preferences_page')),
  evidence TEXT NOT NULL,
  actor_user_id TEXT,
  -- The address at the moment of asking. When it changes, the link no longer works.
  address_hash TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE (tenant_id, customer_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_consent_requests_expires ON consent_requests(expires_at);
-- Set when the customer confirmed from their own mailbox.
ALTER TABLE consent_events ADD COLUMN confirmed_at TEXT;

-- After a merge the links in messages that were already sent, unsubscribe above all, must keep working.
CREATE TABLE customer_aliases (
  tenant_id TEXT NOT NULL,
  old_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, old_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_customer_aliases_customer ON customer_aliases(tenant_id, customer_id);
