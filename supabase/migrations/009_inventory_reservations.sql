BEGIN;

ALTER TABLE greenloop.material_passports
  ADD COLUMN IF NOT EXISTS total_qty double precision NOT NULL DEFAULT 0 CHECK(total_qty >= 0),
  ADD COLUMN IF NOT EXISTS available_qty double precision NOT NULL DEFAULT 0 CHECK(available_qty >= 0),
  ADD COLUMN IF NOT EXISTS reserved_qty double precision NOT NULL DEFAULT 0 CHECK(reserved_qty >= 0),
  ADD COLUMN IF NOT EXISTS sold_qty double precision NOT NULL DEFAULT 0 CHECK(sold_qty >= 0);

UPDATE greenloop.material_passports AS material
SET total_qty = GREATEST(
      material."quantityT",
      COALESCE((
        SELECT SUM(verification."acceptedT")
        FROM greenloop.verifications AS verification
        WHERE verification."materialId" = material.id AND verification.status = 'verified'
      ), 0)
    ),
    sold_qty = COALESCE((
      SELECT SUM(verification."acceptedT")
      FROM greenloop.verifications AS verification
      WHERE verification."materialId" = material.id AND verification.status = 'verified'
    ), 0),
    reserved_qty = GREATEST(
      0,
      COALESCE((
        SELECT SUM(booking."tonnesT")
        FROM greenloop.bookings AS booking
        WHERE booking."materialId" = material.id AND booking.status <> 'cancelled'
      ), 0) - COALESCE((
        SELECT SUM(verification."acceptedT")
        FROM greenloop.verifications AS verification
        WHERE verification."materialId" = material.id AND verification.status = 'verified'
      ), 0)
    );

UPDATE greenloop.material_passports
SET total_qty = GREATEST(total_qty, reserved_qty + sold_qty),
    available_qty = GREATEST(0, total_qty - reserved_qty - sold_qty);

ALTER TABLE greenloop.material_passports
  ADD CONSTRAINT material_inventory_invariant
  CHECK(ABS(total_qty - available_qty - reserved_qty - sold_qty) < 0.000001);

ALTER TABLE greenloop.bookings ADD COLUMN IF NOT EXISTS "reservationId" text;

CREATE TABLE greenloop.reservations (
  id text PRIMARY KEY,
  passport_id text NOT NULL REFERENCES greenloop.material_passports(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  user_id uuid NOT NULL REFERENCES greenloop.users(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  quantity_t double precision NOT NULL CHECK(quantity_t > 0),
  mode text NOT NULL CHECK(mode IN ('buyer', 'quick_publish')),
  status text NOT NULL CHECK(status IN ('active', 'consumed', 'expired', 'cancelled')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  booking_id text UNIQUE,
  idempotency_key text,
  consumed_at timestamptz
);

CREATE INDEX reservations_expiry_status ON greenloop.reservations(status, expires_at);
CREATE INDEX reservations_passport_status ON greenloop.reservations(passport_id, status);
CREATE UNIQUE INDEX reservations_user_idempotency ON greenloop.reservations(user_id, idempotency_key);
CREATE UNIQUE INDEX reservations_one_quick_publish
  ON greenloop.reservations(passport_id) WHERE mode = 'quick_publish' AND status = 'active';
ALTER TABLE greenloop.bookings
  ADD CONSTRAINT bookings_reservation_id_fk
  FOREIGN KEY ("reservationId") REFERENCES greenloop.reservations(id) DEFERRABLE INITIALLY DEFERRED;

INSERT INTO greenloop.schema_migrations(version) VALUES (9) ON CONFLICT (version) DO NOTHING;

COMMIT;
