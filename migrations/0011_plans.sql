-- Which plan a business has. No row means the pilot: everything, without limits. Only adds; existing businesses keep all they have.
CREATE TABLE subscriptions (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  -- Null until somebody chooses a plan, for example when there is only a request.
  plan TEXT CHECK (plan IN ('pilot','free','starter','growth','pro')),
  -- Null = no end. Afterwards the limits of the free plan apply and nothing is deleted.
  valid_until TEXT,
  requested_plan TEXT CHECK (requested_plan IN ('free','starter','growth','pro')),
  requested_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_subscriptions_request ON subscriptions(requested_at) WHERE requested_plan IS NOT NULL;

-- The list of what administrators did.
CREATE INDEX idx_audit_platform ON audit_logs(created_at) WHERE actor_type = 'platform_admin' OR action IN ('business.created', 'business.deleted', 'plan.requested', 'plan.request_cancelled');

-- Messages sent per calendar month (UTC), so that nobody has to count the outbox.
CREATE TABLE usage_months (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  messages INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, month)
) WITHOUT ROWID;
