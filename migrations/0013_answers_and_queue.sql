-- Fewer rows to read. Only adds, apart from one index that is replaced by a better one.

-- One row per business. `version` rises when something changes that the overview, the recommendations or the reports count.
-- `seen` keeps a large import cheap: only the first change after somebody looked writes a row.
CREATE TABLE data_versions (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  seen INTEGER NOT NULL DEFAULT 0,
  customers INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
INSERT INTO data_versions (tenant_id, customers) SELECT t.id, (SELECT COUNT(*) FROM customers c WHERE c.tenant_id = t.id) FROM tenants t;

-- Counts and customer ids only, never names or addresses.
CREATE TABLE cached_answers (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- Settings the answer depends on, and the version of the data it was counted from.
  basis TEXT NOT NULL,
  version INTEGER NOT NULL,
  made_at TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (tenant_id, name)
) WITHOUT ROWID;

CREATE TRIGGER data_versions_new AFTER INSERT ON tenants BEGIN
  INSERT INTO data_versions (tenant_id) VALUES (NEW.id);
END;
CREATE TRIGGER data_versions_customer_added AFTER INSERT ON customers BEGIN
  UPDATE data_versions SET customers = customers + 1, version = version + seen, seen = 0 WHERE tenant_id = NEW.tenant_id;
END;
CREATE TRIGGER data_versions_customer_removed AFTER DELETE ON customers BEGIN
  UPDATE data_versions SET customers = customers - 1, version = version + seen, seen = 0 WHERE tenant_id = OLD.tenant_id;
END;
CREATE TRIGGER data_versions_visit_added AFTER INSERT ON appointments BEGIN
  UPDATE data_versions SET version = version + 1, seen = 0 WHERE tenant_id = NEW.tenant_id AND seen = 1;
END;
CREATE TRIGGER data_versions_visit_changed AFTER UPDATE OF customer_id, service_id, staff_id, start_at, status ON appointments BEGIN
  UPDATE data_versions SET version = version + 1, seen = 0 WHERE tenant_id = NEW.tenant_id AND seen = 1;
END;
CREATE TRIGGER data_versions_visit_removed AFTER DELETE ON appointments BEGIN
  UPDATE data_versions SET version = version + 1, seen = 0 WHERE tenant_id = OLD.tenant_id AND seen = 1;
END;
CREATE TRIGGER data_versions_service_changed AFTER UPDATE ON services BEGIN
  UPDATE data_versions SET version = version + 1, seen = 0 WHERE tenant_id = NEW.tenant_id AND seen = 1;
END;
CREATE TRIGGER data_versions_staff_changed AFTER UPDATE ON staff_members BEGIN
  UPDATE data_versions SET version = version + 1, seen = 0 WHERE tenant_id = NEW.tenant_id AND seen = 1;
END;

-- The queue of one business. The old index mixed all businesses, so every run read the waiting messages of everyone.
CREATE INDEX idx_messages_queue ON messages(tenant_id, status, next_attempt_at);
DROP INDEX idx_messages_claim;
-- Every business has ten automatic messages, nearly all switched off. The schedule asks every minute which are on.
CREATE INDEX idx_care_rules_enabled ON care_rules(tenant_id) WHERE enabled = 1;

-- Totals of a finished campaign, so the list does not count every message again.
ALTER TABLE campaigns ADD COLUMN final_recipients INTEGER;
ALTER TABLE campaigns ADD COLUMN final_sent INTEGER;
UPDATE campaigns SET
  final_recipients = (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = campaigns.id AND r.tenant_id = campaigns.tenant_id AND r.control = 0),
  final_sent = (SELECT COUNT(*) FROM messages m WHERE m.tenant_id = campaigns.tenant_id AND m.campaign_id = campaigns.id AND m.status = 'sent')
WHERE status = 'completed';
