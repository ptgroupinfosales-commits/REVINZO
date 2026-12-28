-- Smart QR and Smart Sync.

CREATE TABLE qr_pages (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE,
  published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0,1)),
  config TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config)),
  updated_at TEXT NOT NULL
);
-- Printed QR codes must keep working.
CREATE TRIGGER qr_pages_code_is_permanent BEFORE UPDATE OF code ON qr_pages
WHEN NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT, 'QR code is permanent'); END;

-- Anonymous submissions never touch customers directly: staff confirm them first.
CREATE TABLE checkins (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT,
  phone TEXT,
  language TEXT,
  consents TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(consents)),
  consent_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','dismissed')),
  customer_id TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_checkins_tenant ON checkins(tenant_id, status, created_at);

CREATE TABLE sync_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed')),
  counts TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(counts)),
  error_code TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  UNIQUE (tenant_id, id)
);
CREATE INDEX idx_sync_runs_tenant ON sync_runs(tenant_id, started_at);
CREATE UNIQUE INDEX uq_sync_running ON sync_runs(tenant_id) WHERE status = 'running';

-- Record references and error codes only; no personal data.
CREATE TABLE sync_errors (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  record_type TEXT NOT NULL,
  external_id TEXT,
  code TEXT NOT NULL,
  FOREIGN KEY (tenant_id, run_id) REFERENCES sync_runs(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_sync_errors_run ON sync_errors(tenant_id, run_id);

-- An erased customer must not come back with the next sync.
CREATE TABLE erased_external_refs (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  external_source TEXT NOT NULL,
  external_id_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, external_source, external_id_hash)
);
