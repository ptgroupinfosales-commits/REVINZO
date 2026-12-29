-- Replaceable loyalty card links and optional expiry of points.
-- Only adds: no existing table is rebuilt and no existing row changes.

-- Part of the signed card link. One higher, and the links given out before stop working.
ALTER TABLE customers ADD COLUMN card_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customer_aliases ADD COLUMN card_version INTEGER NOT NULL DEFAULT 0;

-- NULL: points stay for good. Otherwise months without a visit or a change of points.
ALTER TABLE loyalty_programs ADD COLUMN expire_months INTEGER CHECK (expire_months IS NULL OR expire_months BETWEEN 1 AND 60);
-- Nobody loses points sooner than this many months after the rule was set or changed.
ALTER TABLE loyalty_programs ADD COLUMN expire_since TEXT;

-- A kind that came later, next to the original list. Read as COALESCE(variant, kind).
ALTER TABLE loyalty_entries ADD COLUMN variant TEXT CHECK (variant IS NULL OR variant = 'expired');
CREATE TRIGGER loyalty_entries_variant_append_only BEFORE UPDATE OF variant ON loyalty_entries
BEGIN SELECT RAISE(ABORT, 'loyalty_entries is append-only'); END;
