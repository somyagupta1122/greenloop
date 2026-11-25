BEGIN;

ALTER TABLE greenloop.material_passports
  ADD COLUMN IF NOT EXISTS "passportVersion" integer NOT NULL DEFAULT 1
  CHECK("passportVersion" >= 1);

CREATE TABLE IF NOT EXISTS greenloop.passport_fields (
  passport_id text NOT NULL REFERENCES greenloop.material_passports(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  field_name text NOT NULL,
  value jsonb NOT NULL,
  status text NOT NULL CHECK(status IN ('provider', 'ai', 'verified', 'unknown')),
  source text NOT NULL,
  confidence double precision CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY(passport_id, field_name)
);

CREATE INDEX IF NOT EXISTS passport_fields_status_source
  ON greenloop.passport_fields(status, source);

CREATE TABLE IF NOT EXISTS greenloop.passport_history (
  id text PRIMARY KEY,
  passport_id text NOT NULL REFERENCES greenloop.material_passports(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  version integer NOT NULL CHECK(version >= 1),
  changed_fields jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE(passport_id, version)
);

CREATE INDEX IF NOT EXISTS passport_history_passport_version
  ON greenloop.passport_history(passport_id, version DESC);

INSERT INTO greenloop.schema_migrations(version) VALUES (8) ON CONFLICT (version) DO NOTHING;

COMMIT;
