-- What happened to the emails of the platform itself: accounts and confirmations. No address and no text, only a keyed hash of the address.
-- Only adds: no existing table or row changes. Rows go after 30 days.
CREATE TABLE system_emails (
  -- Travels with the email, so a report can be matched even when the answer of the provider was lost.
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('simulated','sandbox','live')),
  address_hash TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('sending','accepted','delayed','delivered','failed','blocked','bounced','complained')),
  code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_system_emails_created ON system_emails(created_at);
CREATE INDEX idx_system_emails_provider ON system_emails(provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX idx_system_emails_address ON system_emails(address_hash);

-- Addresses that cannot receive email, or whose owner called one spam. Sending there again would harm the name of the sender.
CREATE TABLE email_blocks (
  address_hash TEXT PRIMARY KEY,
  reason TEXT NOT NULL CHECK (reason IN ('bounced','complained')),
  created_at TEXT NOT NULL
) WITHOUT ROWID;
