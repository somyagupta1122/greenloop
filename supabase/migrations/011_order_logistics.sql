BEGIN;

ALTER TABLE greenloop.bookings
  ADD COLUMN IF NOT EXISTS "pickupToken" text,
  ADD COLUMN IF NOT EXISTS "pickupTokenJti" text,
  ADD COLUMN IF NOT EXISTS "pickupTokenExpiresAt" timestamptz,
  ADD COLUMN IF NOT EXISTS "transportRequestId" text,
  ADD COLUMN IF NOT EXISTS "pickupConfirmedAt" timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS bookings_pickup_token_jti_unique
  ON greenloop.bookings("pickupTokenJti")
  WHERE "pickupTokenJti" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bookings_transport_request_id_unique
  ON greenloop.bookings("transportRequestId")
  WHERE "transportRequestId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS bookings_pickup_confirmation
  ON greenloop.bookings("pickupConfirmedAt")
  WHERE "pickupConfirmedAt" IS NOT NULL;

INSERT INTO greenloop.schema_migrations(version) VALUES (11)
  ON CONFLICT (version) DO NOTHING;

COMMIT;
