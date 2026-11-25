CREATE TABLE receiver_cart_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  passport_id TEXT NOT NULL REFERENCES material_passports(id) ON DELETE CASCADE,
  quantity_t REAL NOT NULL CHECK(quantity_t > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, passport_id)
);

CREATE INDEX receiver_cart_items_user ON receiver_cart_items(user_id);
