BEGIN;

ALTER TABLE greenloop.receiver_demands
  DROP CONSTRAINT IF EXISTS "receiver_demands_requiredT_check",
  DROP CONSTRAINT IF EXISTS receiver_demands_requiredt_check,
  ADD COLUMN IF NOT EXISTS "requestKind" text,
  ADD COLUMN IF NOT EXISTS "materialSearchQuery" text,
  ADD COLUMN IF NOT EXISTS responses jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT receiver_demands_required_quantity_nonnegative
    CHECK ("requiredT" >= 0);

INSERT INTO greenloop.schema_migrations(version) VALUES (12)
  ON CONFLICT (version) DO NOTHING;

COMMIT;
