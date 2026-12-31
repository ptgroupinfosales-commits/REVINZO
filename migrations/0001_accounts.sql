-- Accounts, sessions, authorization and platform controls.
-- Timestamps are UTC ISO-8601 strings from Date#toISOString(), so they compare lexicographically.

CREATE TABLE tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  business_type TEXT NOT NULL,
  country TEXT NOT NULL,
  timezone TEXT NOT NULL,
  default_language TEXT NOT NULL CHECK (default_language IN ('vi','en','nl','sk')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  onboarded_at TEXT,
  sending_paused INTEGER NOT NULL DEFAULT 0 CHECK (sending_paused IN (0,1)),
  sending_paused_at TEXT,
  sync_mode TEXT NOT NULL DEFAULT 'standalone' CHECK (sync_mode IN ('standalone','csv','abookbeauty_mock')),
  settings TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('vi','en','nl','sk')),
  is_platform_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_platform_admin IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE memberships (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','staff')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);

-- Only SHA-256 digests of session and invitation tokens are stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE SET NULL,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','staff')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  accepted_at TEXT
);
CREATE INDEX idx_invitations_tenant ON invitations(tenant_id);

CREATE TABLE feature_flags (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, module_key)
);

-- Single-row platform controls.
CREATE TABLE platform_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sending_paused INTEGER NOT NULL DEFAULT 0 CHECK (sending_paused IN (0,1)),
  updated_at TEXT
);
INSERT INTO platform_state (id, sending_paused) VALUES (1, 0);

-- Audit entries hold identifiers and codes only, never names or contact details.
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES tenants(id) ON DELETE CASCADE,
  actor_user_id TEXT,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('user','platform_admin','system','public')),
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  metadata TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_tenant ON audit_logs(tenant_id, created_at);
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;

CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  resets_at INTEGER NOT NULL
);
CREATE INDEX idx_rate_limits_reset ON rate_limits(resets_at);
