BEGIN;

ALTER TABLE greenloop.material_passports
  ADD COLUMN IF NOT EXISTS "allowNegotiation" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "isQuickPublished" boolean NOT NULL DEFAULT false;

INSERT INTO greenloop.schema_migrations(version) VALUES (14)
  ON CONFLICT (version) DO NOTHING;

COMMIT;
