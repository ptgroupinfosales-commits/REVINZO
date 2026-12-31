-- Consent, campaigns, customer care and the message outbox.

-- Append-only evidence trail.
CREATE TABLE consent_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  purpose TEXT NOT NULL CHECK (purpose IN ('marketing','transactional')),
  action TEXT NOT NULL CHECK (action IN ('granted','withdrawn')),
  source TEXT NOT NULL CHECK (source IN ('staff','qr_checkin','import','unsubscribe','preferences_page')),
  evidence TEXT NOT NULL,
  actor_user_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_consent_events ON consent_events(tenant_id, customer_id, created_at);
CREATE TRIGGER consent_events_no_update BEFORE UPDATE ON consent_events
BEGIN SELECT RAISE(ABORT, 'consent_events is append-only'); END;

CREATE TABLE consents (
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  purpose TEXT NOT NULL CHECK (purpose IN ('marketing','transactional')),
  status TEXT NOT NULL CHECK (status IN ('granted','withdrawn')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, customer_id, channel, purpose),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);

-- Keyed hash of the address, so an opt-out outlives deletion of the customer.
CREATE TABLE suppressions (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  address_hash TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('unsubscribe','deletion','manual')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, channel, address_hash)
);

CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('campaign','pre_service','post_service','thank_you','rebook_reminder','feedback_request')),
  content TEXT NOT NULL CHECK (json_valid(content)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);

CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  rules TEXT NOT NULL CHECK (json_valid(rules)),
  content TEXT NOT NULL CHECK (json_valid(content)),
  scheduled_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft','pending_approval','scheduled','sending','completed','cancelled')),
  created_by TEXT,
  submitted_by TEXT,
  submitted_at TEXT,
  approved_by TEXT,
  approved_at TEXT,
  cancelled_at TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, id)
);
CREATE INDEX idx_campaigns_due ON campaigns(status, scheduled_at);
CREATE INDEX idx_campaigns_tenant ON campaigns(tenant_id, created_at);

-- Frozen when the campaign is submitted: the owner approves exactly this list.
CREATE TABLE campaign_recipients (
  tenant_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  PRIMARY KEY (campaign_id, customer_id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_campaign_recipients_customer ON campaign_recipients(tenant_id, customer_id);

CREATE TABLE care_rules (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('pre_service','post_service','thank_you','rebook_reminder','feedback_request')),
  service_id TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  offset_hours INTEGER NOT NULL CHECK (offset_hours BETWEEN 0 AND 720),
  content TEXT NOT NULL CHECK (json_valid(content)),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  enabled_at TEXT,
  enabled_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, id)
);

-- Outbox. idempotency_key guarantees at most one message per business event.
CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  campaign_id TEXT,
  care_rule_id TEXT,
  appointment_id TEXT,
  kind TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','sms','whatsapp')),
  purpose TEXT NOT NULL CHECK (purpose IN ('marketing','transactional')),
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','dispatching','sent','failed','skipped','cancelled')),
  reason TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  expires_at TEXT,
  lease_token TEXT,
  lease_until TEXT,
  subject TEXT,
  body TEXT,
  provider TEXT,
  provider_message_id TEXT,
  dispatched_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, care_rule_id) REFERENCES care_rules(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_messages_claim ON messages(status, next_attempt_at);
CREATE INDEX idx_messages_customer ON messages(tenant_id, customer_id, dispatched_at);
CREATE INDEX idx_messages_campaign ON messages(tenant_id, campaign_id, status);

-- What the mock provider "delivered". Never leaves the database.
CREATE TABLE mock_deliveries (
  idempotency_key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  appointment_id TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  handled_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, appointment_id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, appointment_id) REFERENCES appointments(tenant_id, id) ON DELETE CASCADE
);
