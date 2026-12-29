-- Loyalty points, referrals, control groups, birthdays and follow-up of feedback.
-- Only adds: no existing table is rebuilt and no existing row changes.

CREATE TABLE loyalty_programs (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),
  points_per_visit INTEGER NOT NULL CHECK (points_per_visit BETWEEN 1 AND 1000),
  referral_points INTEGER NOT NULL DEFAULT 0 CHECK (referral_points BETWEEN 0 AND 10000),
  -- Visits before this moment earn nothing.
  started_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE loyalty_rewards (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  points INTEGER NOT NULL CHECK (points BETWEEN 1 AND 100000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);

-- Someone who came through a customer. One referral per new customer, for good.
CREATE TABLE referrals (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  referrer_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, customer_id),
  CHECK (referrer_id <> customer_id),
  FOREIGN KEY (tenant_id, referrer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_referrals_referrer ON referrals(tenant_id, referrer_id, created_at);

CREATE TABLE referral_codes (
  code TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_referral_codes_customer ON referral_codes(tenant_id, customer_id);

-- The ledger. The balance is always the sum; a mistake is corrected with another entry.
CREATE TABLE loyalty_entries (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('visit','visit_undone','referral','referral_undone','redeemed','adjusted')),
  points INTEGER NOT NULL CHECK (points <> 0),
  -- Without a foreign key: an undone import deletes the visit, and the points must then be taken back.
  appointment_id TEXT,
  referral_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT,
  -- From the browser, so a second click or a repeated request counts once.
  request_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, request_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_loyalty_entries_customer ON loyalty_entries(tenant_id, customer_id, created_at);
CREATE INDEX idx_loyalty_entries_appointment ON loyalty_entries(tenant_id, appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX idx_loyalty_entries_referral ON loyalty_entries(tenant_id, referral_id) WHERE referral_id IS NOT NULL;
-- Only the customer may change, when two profiles are merged.
CREATE TRIGGER loyalty_entries_append_only BEFORE UPDATE OF id, tenant_id, kind, points, appointment_id, referral_id, note, created_at ON loyalty_entries
BEGIN SELECT RAISE(ABORT, 'loyalty_entries is append-only'); END;

ALTER TABLE checkins ADD COLUMN referral_code TEXT;

-- Day and month only: the year is not needed to congratulate someone.
ALTER TABLE customers ADD COLUMN birthday TEXT CHECK (birthday IS NULL OR birthday GLOB '[01][0-9]-[0-3][0-9]');
CREATE INDEX idx_customers_birthday ON customers(tenant_id, birthday) WHERE birthday IS NOT NULL;

-- Kinds that came later. `kind` keeps the original list, because changing its check would mean rebuilding a table
-- that messages depend on. Read as COALESCE(variant, kind).
ALTER TABLE care_rules ADD COLUMN variant TEXT CHECK (variant IS NULL OR variant IN ('win_back','birthday'));

-- Share of the audience that deliberately gets nothing, to compare with.
ALTER TABLE campaigns ADD COLUMN control_percent INTEGER NOT NULL DEFAULT 0 CHECK (control_percent BETWEEN 0 AND 50);
ALTER TABLE campaign_recipients ADD COLUMN control INTEGER NOT NULL DEFAULT 0 CHECK (control IN (0,1));

ALTER TABLE feedback ADD COLUMN assigned_to TEXT;
ALTER TABLE feedback ADD COLUMN note TEXT NOT NULL DEFAULT '';
