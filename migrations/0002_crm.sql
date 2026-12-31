-- CRM. Every child references its parent through (tenant_id, id): the database itself
-- rejects a row that would link two tenants.

CREATE TABLE staff_members (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);

CREATE TABLE services (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  return_interval_days INTEGER CHECK (return_interval_days IS NULL OR return_interval_days BETWEEN 1 AND 730),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);

CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('customers','appointments')),
  filename TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('previewed','committed','rolled_back')),
  duplicate_strategy TEXT CHECK (duplicate_strategy IN ('skip','update')),
  counts TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(counts)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  committed_at TEXT,
  rolled_back_at TEXT,
  UNIQUE (tenant_id, id)
);
CREATE INDEX idx_imports_tenant ON imports(tenant_id, created_at);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL DEFAULT '',
  email TEXT,
  phone TEXT,
  language TEXT CHECK (language IS NULL OR language IN ('vi','en','nl','sk')),
  preferred_staff_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('manual','csv','qr','abookbeauty_mock')),
  external_source TEXT,
  external_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, preferred_staff_id) REFERENCES staff_members(tenant_id, id)
);
CREATE UNIQUE INDEX uq_customers_external ON customers(tenant_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_customers_name ON customers(tenant_id, first_name, last_name);
CREATE INDEX idx_customers_email ON customers(tenant_id, email);
CREATE INDEX idx_customers_phone ON customers(tenant_id, phone);

CREATE TABLE customer_tags (
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  tag TEXT NOT NULL,
  PRIMARY KEY (tenant_id, customer_id, tag),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_customer_tags_tag ON customer_tags(tenant_id, tag);

-- One table for future bookings and past visits. "completed" is the only status that counts as a visit.
-- customer_id becomes NULL when a customer is erased, keeping anonymous business statistics.
CREATE TABLE appointments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id TEXT,
  service_id TEXT,
  staff_id TEXT,
  start_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('booked','completed','cancelled','no_show')),
  source TEXT NOT NULL CHECK (source IN ('manual','csv','abookbeauty_mock')),
  external_source TEXT,
  external_id TEXT,
  import_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, id),
  FOREIGN KEY (tenant_id, staff_id) REFERENCES staff_members(tenant_id, id),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports(tenant_id, id)
);
CREATE UNIQUE INDEX uq_appointments_external ON appointments(tenant_id, external_source, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX idx_appointments_customer ON appointments(tenant_id, customer_id, start_at);
CREATE INDEX idx_appointments_status ON appointments(tenant_id, status, start_at);

-- Holds the normalized row, the validation result and what is needed to undo it.
-- Contains personal data, so the retention job clears it after 30 days.
CREATE TABLE import_rows (
  tenant_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('new','duplicate','invalid')),
  errors TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(errors)),
  data TEXT CHECK (data IS NULL OR json_valid(data)),
  match_id TEXT,
  applied TEXT CHECK (applied IN ('created','updated','skipped')),
  entity_id TEXT,
  before_data TEXT CHECK (before_data IS NULL OR json_valid(before_data)),
  applied_at TEXT,
  PRIMARY KEY (import_id, row_number),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_import_rows_entity ON import_rows(tenant_id, entity_id);

CREATE TABLE segments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rules TEXT NOT NULL CHECK (json_valid(rules)),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);
