-- One row per customer with what the return status is computed from, so large businesses need not read every visit each time.
-- Only adds. Everything here can be computed again from the visits; triggers mark what changed, and the next read refreshes it.
-- The status itself is not stored: it depends on today's date and on the settings.

CREATE TABLE customer_stats (
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  visit_count INTEGER NOT NULL DEFAULT 0,
  first_visit_at TEXT,
  last_visit_at TEXT,
  last_service_id TEXT,
  -- Gaps between visits for that service, and the median of the latest ones in days.
  gap_count INTEGER NOT NULL DEFAULT 0,
  gap_days INTEGER,
  next_booking_at TEXT,
  -- Latest booking in the past that nobody marked as completed or missed.
  open_booking_at TEXT,
  -- When this row has to be computed again: '' = now, '9999' = only after a change, else when the next booking begins.
  stale_at TEXT NOT NULL DEFAULT '9999',
  -- Balance of the loyalty ledger, and when it has to be settled again.
  points INTEGER NOT NULL DEFAULT 0,
  points_at TEXT NOT NULL DEFAULT '9999',
  -- Keyed hashes to compare with the list of blocked addresses. Filled when first needed.
  email_key TEXT,
  phone_key TEXT,
  PRIMARY KEY (tenant_id, customer_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
) WITHOUT ROWID;
INSERT INTO customer_stats (tenant_id, customer_id, stale_at, points_at) SELECT tenant_id, id, '', '' FROM customers;
CREATE INDEX idx_customer_stats_stale ON customer_stats(tenant_id, stale_at);

CREATE TRIGGER customer_stats_new AFTER INSERT ON customers BEGIN
  INSERT INTO customer_stats (tenant_id, customer_id) VALUES (NEW.tenant_id, NEW.id);
END;
CREATE TRIGGER customer_stats_address AFTER UPDATE OF email, phone ON customers WHEN NEW.email IS NOT OLD.email OR NEW.phone IS NOT OLD.phone BEGIN
  UPDATE customer_stats SET email_key = NULL, phone_key = NULL WHERE tenant_id = NEW.tenant_id AND customer_id = NEW.id;
END;

-- A visit also decides about the points of whoever invited this customer.
CREATE TRIGGER customer_stats_visit_added AFTER INSERT ON appointments WHEN NEW.customer_id IS NOT NULL BEGIN
  UPDATE customer_stats SET stale_at = '', points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id = NEW.customer_id AND (stale_at <> '' OR points_at <> '');
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id = (SELECT referrer_id FROM referrals WHERE tenant_id = NEW.tenant_id AND customer_id = NEW.customer_id) AND points_at <> '';
END;
CREATE TRIGGER customer_stats_visit_changed AFTER UPDATE OF customer_id, service_id, start_at, status ON appointments BEGIN
  UPDATE customer_stats SET stale_at = '', points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id IN (OLD.customer_id, NEW.customer_id) AND (stale_at <> '' OR points_at <> '');
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id IN (SELECT referrer_id FROM referrals WHERE tenant_id = NEW.tenant_id AND customer_id IN (OLD.customer_id, NEW.customer_id)) AND points_at <> '';
END;
CREATE TRIGGER customer_stats_visit_removed AFTER DELETE ON appointments WHEN OLD.customer_id IS NOT NULL BEGIN
  UPDATE customer_stats SET stale_at = '', points_at = '' WHERE tenant_id = OLD.tenant_id AND customer_id = OLD.customer_id AND (stale_at <> '' OR points_at <> '');
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = OLD.tenant_id AND customer_id = (SELECT referrer_id FROM referrals WHERE tenant_id = OLD.tenant_id AND customer_id = OLD.customer_id) AND points_at <> '';
END;

CREATE TRIGGER customer_stats_entry_added AFTER INSERT ON loyalty_entries BEGIN
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id = NEW.customer_id AND points_at <> '';
END;
CREATE TRIGGER customer_stats_entry_moved AFTER UPDATE OF customer_id ON loyalty_entries BEGIN
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id IN (OLD.customer_id, NEW.customer_id) AND points_at <> '';
END;
CREATE TRIGGER customer_stats_referral_added AFTER INSERT ON referrals BEGIN
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id IN (NEW.referrer_id, NEW.customer_id) AND points_at <> '';
END;
CREATE TRIGGER customer_stats_referral_moved AFTER UPDATE OF referrer_id, customer_id ON referrals BEGIN
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND customer_id IN (NEW.referrer_id, NEW.customer_id, OLD.referrer_id, OLD.customer_id) AND points_at <> '';
END;
CREATE TRIGGER customer_stats_program_started AFTER INSERT ON loyalty_programs BEGIN
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND points_at <> '';
END;
CREATE TRIGGER customer_stats_program_changed AFTER UPDATE ON loyalty_programs BEGIN
  UPDATE customer_stats SET points_at = '' WHERE tenant_id = NEW.tenant_id AND points_at <> '';
END;

-- The customer list sorts without looking at capitals.
CREATE INDEX idx_customers_list ON customers(tenant_id, first_name COLLATE NOCASE, last_name COLLATE NOCASE, id);
DROP INDEX idx_customers_name;
