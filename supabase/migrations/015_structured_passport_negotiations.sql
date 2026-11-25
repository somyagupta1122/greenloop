BEGIN;

ALTER TABLE greenloop.offers
  ADD COLUMN "negotiationMode" text NOT NULL DEFAULT 'legacy'
  CHECK ("negotiationMode" IN ('structured', 'legacy'));

INSERT INTO greenloop.schema_migrations(version) VALUES (15) ON CONFLICT (version) DO NOTHING;

COMMIT;
