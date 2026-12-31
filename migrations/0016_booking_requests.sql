-- A customer asks for a day through the personal link in a message. The team plans the visit or declines.
-- Only adds: no existing table or row changes.
CREATE TABLE booking_requests (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  service_id TEXT,
  -- A day where the business is, not a moment.
  day TEXT NOT NULL,
  part TEXT NOT NULL CHECK (part IN ('any','morning','afternoon','evening')),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','planned','declined','withdrawn')),
  created_at TEXT NOT NULL,
  closed_at TEXT,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, service_id) REFERENCES services(tenant_id, id)
);
-- One open request per customer. A new one replaces it.
CREATE UNIQUE INDEX uq_booking_requests_open ON booking_requests(tenant_id, customer_id) WHERE status = 'open';
CREATE INDEX idx_booking_requests_list ON booking_requests(tenant_id, status, day);
CREATE INDEX idx_booking_requests_created ON booking_requests(created_at);
