BEGIN;

-- Server-side provider assistant conversations. State is small JSON (intent,
-- draft fields and a bounded message history) and never contains provider
-- secrets. Listings themselves remain in material_passports.
CREATE TABLE IF NOT EXISTS greenloop.provider_assistant_sessions (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES greenloop.users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  state jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS provider_assistant_sessions_user_time
  ON greenloop.provider_assistant_sessions(user_id, updated_at DESC);

INSERT INTO greenloop.schema_migrations(version) VALUES (7) ON CONFLICT (version) DO NOTHING;

COMMIT;
