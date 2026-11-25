BEGIN;

CREATE TABLE greenloop.offer_versions (
  id text PRIMARY KEY,
  offer_id text NOT NULL REFERENCES greenloop.negotiations(offer_id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  version integer NOT NULL CHECK(version >= 1),
  proposed_by text NOT NULL CHECK(proposed_by IN ('provider', 'receiver')),
  quantity_t double precision NOT NULL CHECK(quantity_t > 0),
  price_per_t double precision NOT NULL CHECK(price_per_t > 0),
  destination text NOT NULL,
  delivery_date date NOT NULL,
  status text NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'superseded')),
  buyer_approved_at timestamptz,
  provider_approved_at timestamptz,
  reservation_id text REFERENCES greenloop.reservations(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE(offer_id, version)
);

CREATE INDEX offer_versions_offer_version ON greenloop.offer_versions(offer_id, version DESC);
CREATE INDEX offer_versions_expiry_status ON greenloop.offer_versions(status, expires_at);

CREATE TABLE greenloop.deals (
  id text PRIMARY KEY,
  offer_id text NOT NULL UNIQUE REFERENCES greenloop.negotiations(offer_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  offer_version_id text NOT NULL UNIQUE REFERENCES greenloop.offer_versions(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  booking_id text NOT NULL UNIQUE,
  buyer_id uuid NOT NULL REFERENCES greenloop.users(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  provider_id uuid NOT NULL REFERENCES greenloop.users(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  quantity_t double precision NOT NULL CHECK(quantity_t > 0),
  price_per_t double precision NOT NULL CHECK(price_per_t > 0),
  status text NOT NULL CHECK(status IN ('awaiting_payment', 'readyForDispatch', 'completed', 'cancelled')),
  payment_status text NOT NULL CHECK(payment_status IN ('awaiting', 'pending', 'paid', 'failed')),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX deals_buyer_status ON greenloop.deals(buyer_id, status);
CREATE INDEX deals_provider_status ON greenloop.deals(provider_id, status);

CREATE TABLE greenloop.deal_amendments (
  id text PRIMARY KEY,
  deal_id text NOT NULL REFERENCES greenloop.deals(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  version integer NOT NULL CHECK(version >= 1),
  proposed_by uuid NOT NULL REFERENCES greenloop.users(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  quantity_t double precision NOT NULL CHECK(quantity_t > 0),
  price_per_t double precision NOT NULL CHECK(price_per_t > 0),
  status text NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'superseded')),
  buyer_approved_at timestamptz,
  provider_approved_at timestamptz,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE(deal_id, version)
);

CREATE INDEX deal_amendments_deal_version ON greenloop.deal_amendments(deal_id, version DESC);
CREATE INDEX deal_amendments_expiry_status ON greenloop.deal_amendments(status, expires_at);

INSERT INTO greenloop.schema_migrations(version) VALUES (10) ON CONFLICT (version) DO NOTHING;

COMMIT;
