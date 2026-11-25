BEGIN;

ALTER TABLE greenloop.bookings
  ADD COLUMN IF NOT EXISTS "checkoutId" text;

CREATE INDEX IF NOT EXISTS bookings_checkout_id
  ON greenloop.bookings("checkoutId")
  WHERE "checkoutId" IS NOT NULL;

CREATE TABLE greenloop.receiver_cart_items (
  user_id uuid NOT NULL REFERENCES greenloop.users(id) ON DELETE CASCADE,
  passport_id text NOT NULL REFERENCES greenloop.material_passports(id) ON DELETE CASCADE,
  quantity_t double precision NOT NULL CHECK(quantity_t > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, passport_id)
);

CREATE INDEX receiver_cart_items_user ON greenloop.receiver_cart_items(user_id);

INSERT INTO greenloop.schema_migrations(version) VALUES (13)
  ON CONFLICT (version) DO NOTHING;

COMMIT;
