CREATE TABLE IF NOT EXISTS material_passports (
  id TEXT PRIMARY KEY,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS passport_fields (
  passport_id TEXT NOT NULL REFERENCES material_passports(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  value_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('provider', 'ai', 'verified', 'unknown')),
  source TEXT NOT NULL,
  confidence REAL CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(passport_id, field_name)
);

CREATE INDEX IF NOT EXISTS passport_fields_status_source
  ON passport_fields(status, source);

CREATE TABLE IF NOT EXISTS passport_history (
  id TEXT PRIMARY KEY,
  passport_id TEXT NOT NULL REFERENCES material_passports(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK(version >= 1),
  changed_fields TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(passport_id, version)
);

CREATE INDEX IF NOT EXISTS passport_history_passport_version
  ON passport_history(passport_id, version DESC);
