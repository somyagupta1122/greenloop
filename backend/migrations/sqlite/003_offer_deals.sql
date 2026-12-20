CREATE TABLE offer_versions (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL REFERENCES negotiations(offer_id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version >= 1),
  proposed_by TEXT NOT NULL CHECK(proposed_by IN ('provider', 'receiver')),
  quantity_t REAL NOT NULL CHECK(quantity_t > 0),
  price_per_t REAL NOT NULL CHECK(price_per_t > 0),
  destination TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'superseded')),
  buyer_approved_at TEXT,
  provider_approved_at TEXT,
  reservation_id TEXT REFERENCES reservations(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE(offer_id, version)
);

CREATE INDEX offer_versions_offer_version ON offer_versions(offer_id, version DESC);
CREATE INDEX offer_versions_expiry_status ON offer_versions(status, expires_at);

CREATE TABLE deals (
  id TEXT PRIMARY KEY,
  offer_id TEXT NOT NULL UNIQUE REFERENCES negotiations(offer_id) ON DELETE RESTRICT,
  offer_version_id TEXT NOT NULL UNIQUE REFERENCES offer_versions(id) ON DELETE RESTRICT,
  booking_id TEXT NOT NULL UNIQUE,
  buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  provider_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  quantity_t REAL NOT NULL CHECK(quantity_t > 0),
  price_per_t REAL NOT NULL CHECK(price_per_t > 0),
  status TEXT NOT NULL CHECK(status IN ('awaiting_payment', 'readyForDispatch', 'completed', 'cancelled')),
  payment_status TEXT NOT NULL CHECK(payment_status IN ('awaiting', 'pending', 'paid', 'failed')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX deals_buyer_status ON deals(buyer_id, status);
CREATE INDEX deals_provider_status ON deals(provider_id, status);

CREATE TABLE deal_amendments (
  id TEXT PRIMARY KEY,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version >= 1),
  proposed_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  quantity_t REAL NOT NULL CHECK(quantity_t > 0),
  price_per_t REAL NOT NULL CHECK(price_per_t > 0),
  status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'superseded')),
  buyer_approved_at TEXT,
  provider_approved_at TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  UNIQUE(deal_id, version)
);

CREATE INDEX deal_amendments_deal_version ON deal_amendments(deal_id, version DESC);
CREATE INDEX deal_amendments_expiry_status ON deal_amendments(status, expires_at);
