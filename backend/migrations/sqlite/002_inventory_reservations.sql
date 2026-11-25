ALTER TABLE material_passports
  ADD COLUMN total_qty REAL NOT NULL DEFAULT 0 CHECK(total_qty >= 0);
ALTER TABLE material_passports
  ADD COLUMN available_qty REAL NOT NULL DEFAULT 0 CHECK(available_qty >= 0);
ALTER TABLE material_passports
  ADD COLUMN reserved_qty REAL NOT NULL DEFAULT 0 CHECK(reserved_qty >= 0);
ALTER TABLE material_passports
  ADD COLUMN sold_qty REAL NOT NULL DEFAULT 0 CHECK(sold_qty >= 0);

CREATE TRIGGER material_inventory_invariant_insert
BEFORE INSERT ON material_passports
WHEN ABS(NEW.total_qty - NEW.available_qty - NEW.reserved_qty - NEW.sold_qty) > 0.000001
BEGIN
  SELECT RAISE(ABORT, 'material inventory invariant violated');
END;

CREATE TRIGGER material_inventory_invariant_update
BEFORE UPDATE OF total_qty, available_qty, reserved_qty, sold_qty ON material_passports
WHEN ABS(NEW.total_qty - NEW.available_qty - NEW.reserved_qty - NEW.sold_qty) > 0.000001
BEGIN
  SELECT RAISE(ABORT, 'material inventory invariant violated');
END;

CREATE TABLE reservations (
  id TEXT PRIMARY KEY,
  passport_id TEXT NOT NULL REFERENCES material_passports(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  quantity_t REAL NOT NULL CHECK(quantity_t > 0),
  mode TEXT NOT NULL CHECK(mode IN ('buyer', 'quick_publish')),
  status TEXT NOT NULL CHECK(status IN ('active', 'consumed', 'expired', 'cancelled')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  booking_id TEXT UNIQUE,
  idempotency_key TEXT,
  consumed_at TEXT
);

CREATE INDEX reservations_expiry_status
  ON reservations(status, expires_at);
CREATE INDEX reservations_passport_status
  ON reservations(passport_id, status);
CREATE UNIQUE INDEX reservations_user_idempotency
  ON reservations(user_id, idempotency_key);
CREATE UNIQUE INDEX reservations_one_quick_publish
  ON reservations(passport_id) WHERE mode = 'quick_publish' AND status = 'active';
