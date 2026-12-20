CREATE TABLE order_logistics (
  booking_id TEXT PRIMARY KEY,
  pickup_token TEXT,
  pickup_token_jti TEXT UNIQUE,
  pickup_token_expires_at TEXT,
  transport_request_id TEXT UNIQUE,
  pickup_confirmed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX order_logistics_pickup_status ON order_logistics(pickup_confirmed_at, updated_at);
