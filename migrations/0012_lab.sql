-- Simulations of modules that are not built: one invented state per business, apart from all real tables. Not used in production.
CREATE TABLE lab_states (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
