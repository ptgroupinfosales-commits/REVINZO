-- Prices and limits of the plans, set by a platform administrator instead of the code. Provisional: nothing is ever charged.
-- Only adds. Businesses without a row in `subscriptions` stay in the pilot, with everything and without limits.
CREATE TABLE plan_catalog (
  plan TEXT PRIMARY KEY CHECK (plan IN ('free','starter','growth','pro')),
  -- Euro cents without VAT. Null = this plan is not sold per year.
  price_month INTEGER NOT NULL CHECK (price_month BETWEEN 0 AND 10000000),
  price_year INTEGER CHECK (price_year BETWEEN 0 AND 100000000),
  -- Null = no limit.
  customers INTEGER CHECK (customers > 0),
  members INTEGER CHECK (members > 0),
  messages_per_month INTEGER CHECK (messages_per_month >= 0),
  -- Core modules belong to every plan and are not listed.
  modules TEXT NOT NULL CHECK (json_type(modules) = 'array'),
  -- Whether an owner can ask for it.
  offered INTEGER NOT NULL DEFAULT 1 CHECK (offered IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
) WITHOUT ROWID;
INSERT INTO plan_catalog (plan, price_month, price_year, customers, members, messages_per_month, modules, updated_at) VALUES
  ('free', 0, NULL, 100, 2, 100, '["qr","analytics"]', '2026-12-29T00:00:00.000Z'),
  ('starter', 1900, 19000, 1000, 5, 1000, '["qr","analytics","growth","care","rebook","feedback","reviews"]', '2026-12-29T00:00:00.000Z'),
  ('growth', 3900, 39000, 10000, 15, 10000, '["qr","analytics","growth","care","rebook","feedback","reviews","loyalty","referral","sync"]', '2026-12-29T00:00:00.000Z'),
  ('pro', 7900, 79000, NULL, NULL, 50000, '["qr","analytics","growth","care","rebook","feedback","reviews","loyalty","referral","sync"]', '2026-12-29T00:00:00.000Z');

-- What a new business starts with. Null = the pilot, as before.
ALTER TABLE platform_state ADD COLUMN trial_plan TEXT CHECK (trial_plan IN ('starter','growth','pro'));
ALTER TABLE platform_state ADD COLUMN trial_days INTEGER NOT NULL DEFAULT 30 CHECK (trial_days BETWEEN 1 AND 365);

-- The price agreed with this business, in cents per period. A new list price does not change it.
ALTER TABLE subscriptions ADD COLUMN price INTEGER CHECK (price BETWEEN 0 AND 100000000);
ALTER TABLE subscriptions ADD COLUMN period TEXT NOT NULL DEFAULT 'month' CHECK (period IN ('month','year'));
ALTER TABLE subscriptions ADD COLUMN requested_period TEXT NOT NULL DEFAULT 'month' CHECK (requested_period IN ('month','year'));
ALTER TABLE subscriptions ADD COLUMN trial INTEGER NOT NULL DEFAULT 0 CHECK (trial IN (0,1));
CREATE INDEX idx_subscriptions_end ON subscriptions(valid_until) WHERE valid_until IS NOT NULL;

-- People who bring businesses to REVINZO. They see totals of those businesses, never customers or messages.
CREATE TABLE resellers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- Part of the link a reseller shares.
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  commission_percent INTEGER NOT NULL DEFAULT 20 CHECK (commission_percent BETWEEN 0 AND 100),
  commission_months INTEGER NOT NULL DEFAULT 12 CHECK (commission_months BETWEEN 0 AND 120),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- One person works for one reseller at most.
CREATE TABLE reseller_users (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reseller_id TEXT NOT NULL REFERENCES resellers(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX idx_reseller_users ON reseller_users(reseller_id);
CREATE TABLE reseller_businesses (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  reseller_id TEXT NOT NULL REFERENCES resellers(id) ON DELETE CASCADE,
  -- Stays when the same reseller comes back, so that leaving and returning does not start the commission again.
  linked_at TEXT NOT NULL,
  left_at TEXT
) WITHOUT ROWID;
CREATE INDEX idx_reseller_businesses ON reseller_businesses(reseller_id);

-- The limits once more, inside the database: two people saving at the same moment can no longer go over by one.
CREATE TRIGGER plan_customers_limit BEFORE INSERT ON customers
WHEN (SELECT v.customers FROM data_versions v WHERE v.tenant_id = NEW.tenant_id) >=
  (SELECT p.customers FROM subscriptions s JOIN plan_catalog p ON p.plan = CASE WHEN s.valid_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 'free' ELSE s.plan END WHERE s.tenant_id = NEW.tenant_id)
BEGIN SELECT RAISE(ABORT, 'plan_customers_full'); END;
CREATE TRIGGER plan_members_limit BEFORE INSERT ON memberships
WHEN NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = NEW.tenant_id AND m.user_id = NEW.user_id)
  AND (SELECT COUNT(*) FROM memberships m WHERE m.tenant_id = NEW.tenant_id) >=
  (SELECT p.members FROM subscriptions s JOIN plan_catalog p ON p.plan = CASE WHEN s.valid_until <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN 'free' ELSE s.plan END WHERE s.tenant_id = NEW.tenant_id)
BEGIN SELECT RAISE(ABORT, 'plan_members_full'); END;
