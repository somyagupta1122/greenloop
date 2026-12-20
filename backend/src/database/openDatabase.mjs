import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

function migratePassportStorageSchema(db) {
  const historyTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='passport_history'").get();
  if (historyTable) {
    const historyColumns = new Set(db.prepare("PRAGMA table_info(passport_history)").all().map(column => column.name));
    if (!historyColumns.has("version")) {
      db.exec("ALTER TABLE passport_history ADD COLUMN version INTEGER NOT NULL DEFAULT 1;");
    }
  }

  const fieldTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='passport_fields'").get();
  if (!fieldTable) return;
  const fieldColumns = new Set(db.prepare("PRAGMA table_info(passport_fields)").all().map(column => column.name));
  if (fieldColumns.has("field_key") || fieldColumns.has("version")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        ALTER TABLE passport_fields RENAME TO passport_fields_legacy_schema;
        CREATE TABLE passport_fields (
          passport_id TEXT NOT NULL REFERENCES material_passports(id) ON DELETE CASCADE,
          field_name TEXT NOT NULL,
          value_json TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('provider', 'ai', 'verified', 'unknown')),
          source TEXT NOT NULL,
          confidence REAL CHECK(confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
          updated_at TEXT NOT NULL,
          PRIMARY KEY(passport_id, field_name)
        );
      `);
      const fieldName = fieldColumns.has("field_name") ? "field_name" : "field_key";
      const fieldVersion = fieldColumns.has("version") ? "MAX(version)" : "1";
      db.exec(`
        INSERT OR IGNORE INTO material_passports (id, version, created_at, updated_at)
        SELECT passport_id, ${fieldVersion}, MIN(updated_at), MAX(updated_at)
        FROM passport_fields_legacy_schema
        GROUP BY passport_id;
      `);
      db.exec(`
        INSERT INTO passport_fields (passport_id, field_name, value_json, status, source, confidence, updated_at)
        SELECT passport_id, "${fieldName}", COALESCE(value_json, 'null'),
          CASE WHEN status IN ('provider', 'ai', 'verified', 'unknown') THEN status ELSE 'unknown' END,
          source,
          CASE WHEN confidence BETWEEN 0 AND 1 THEN confidence ELSE NULL END,
          updated_at
        FROM passport_fields_legacy_schema;
        DROP TABLE passport_fields_legacy_schema;
        CREATE INDEX passport_fields_status_source ON passport_fields(status, source);
      `);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const historyColumns = new Set(db.prepare("PRAGMA table_info(passport_history)").all().map(column => column.name));
  if (!historyColumns.has("snapshot")) {
    const historyVersion = historyColumns.has("version") ? "MAX(version)" : "1";
    db.exec(`
      INSERT OR IGNORE INTO material_passports (id, version, created_at, updated_at)
      SELECT passport_id, ${historyVersion}, MIN(created_at), MAX(created_at)
      FROM passport_history
      GROUP BY passport_id;
    `);
  }
  if (historyColumns.has("changed_fields_json") && !historyColumns.has("changed_fields")) {
    db.exec("ALTER TABLE passport_history RENAME COLUMN changed_fields_json TO changed_fields");
  }
  if (!historyColumns.has("snapshot")) {
    db.exec("ALTER TABLE passport_history ADD COLUMN snapshot TEXT NOT NULL DEFAULT '{}'");
  }
  db.exec("CREATE INDEX IF NOT EXISTS passport_history_passport_version ON passport_history(passport_id, version DESC)");
}

function migrateReservationsSchema(db) {
  const table = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='reservations'").get();
  if (!table) return;
  const columns = new Set(db.prepare("PRAGMA table_info(reservations)").all().map(c => c.name));
  if (!columns.has("mode") || !columns.has("user_id")) {
    db.exec(`
      DROP TABLE IF EXISTS reservations;
      CREATE TABLE reservations (
        id TEXT PRIMARY KEY,
        passport_id TEXT NOT NULL REFERENCES material_passports(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        quantity_t REAL NOT NULL CHECK(quantity_t > 0),
        mode TEXT NOT NULL CHECK(mode IN ('buyer', 'quick_publish')),
        status TEXT NOT NULL CHECK(status IN ('active', 'consumed', 'expired', 'cancelled')),
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        booking_id TEXT UNIQUE,
        idempotency_key TEXT,
        consumed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS reservations_expiry_status ON reservations(status, expires_at);
      CREATE INDEX IF NOT EXISTS reservations_passport_status ON reservations(passport_id, status);
      CREATE UNIQUE INDEX IF NOT EXISTS reservations_user_idempotency ON reservations(user_id, idempotency_key);
      CREATE UNIQUE INDEX IF NOT EXISTS reservations_one_quick_publish ON reservations(passport_id) WHERE mode = 'quick_publish' AND status = 'active';
    `);
  }
}

function migrateOfferDealsSchema(db) {
  const versionColumns = new Set(db.prepare("PRAGMA table_info(offer_versions)").all().map(column => column.name));
  if (versionColumns.size > 0 && !versionColumns.has("status")) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        DROP TABLE IF EXISTS deal_amendments;
        DROP TABLE IF EXISTS deals;
        DROP TABLE IF EXISTS offer_versions;
      `);
      db.exec(readFileSync(fileURLToPath(new URL('../../migrations/sqlite/003_offer_deals.sql', import.meta.url)), 'utf8'));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}

function ensureInventorySchema(db) {
  const columns = new Set(db.prepare("PRAGMA table_info(material_passports)").all().map(column => column.name));
  for (const [name, definition] of [
    ["total_qty", "REAL NOT NULL DEFAULT 0 CHECK(total_qty >= 0)"],
    ["available_qty", "REAL NOT NULL DEFAULT 0 CHECK(available_qty >= 0)"],
    ["reserved_qty", "REAL NOT NULL DEFAULT 0 CHECK(reserved_qty >= 0)"],
    ["sold_qty", "REAL NOT NULL DEFAULT 0 CHECK(sold_qty >= 0)"],
  ]) {
    if (!columns.has(name)) db.exec(`ALTER TABLE material_passports ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS material_inventory_invariant_insert
    BEFORE INSERT ON material_passports
    WHEN ABS(NEW.total_qty - NEW.available_qty - NEW.reserved_qty - NEW.sold_qty) > 0.000001
    BEGIN SELECT RAISE(ABORT, 'material inventory invariant violated'); END;
    CREATE TRIGGER IF NOT EXISTS material_inventory_invariant_update
    BEFORE UPDATE OF total_qty, available_qty, reserved_qty, sold_qty ON material_passports
    WHEN ABS(NEW.total_qty - NEW.available_qty - NEW.reserved_qty - NEW.sold_qty) > 0.000001
    BEGIN SELECT RAISE(ABORT, 'material inventory invariant violated'); END;
  `);
}

export function openDatabase(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(resolve(dataDir, "greenloop.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT, profile TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS resets (token TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY CHECK(id=1), document TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS owners (entity_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, content BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS google_identities (subject TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, verifier TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS negotiations (
      offer_id TEXT PRIMARY KEY,
      provider_user_id TEXT NOT NULL,
      receiver_user_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS negotiation_messages (
      id TEXT PRIMARY KEY,
      offer_id TEXT NOT NULL REFERENCES negotiations(offer_id),
      sender_user_id TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('provider', 'receiver')),
      sender_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS negotiation_messages_offer_time ON negotiation_messages(offer_id, created_at, id);
    CREATE TABLE IF NOT EXISTS provider_assistant_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      state TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS provider_assistant_sessions_user_time ON provider_assistant_sessions(user_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS final_terms_proposals (
      id TEXT PRIMARY KEY,
      offer_id TEXT NOT NULL REFERENCES negotiations(offer_id),
      version INTEGER NOT NULL,
      proposed_by TEXT NOT NULL CHECK(proposed_by IN ('provider', 'receiver')),
      status TEXT NOT NULL CHECK(status IN ('awaiting_provider_approval', 'awaiting_receiver_approval', 'approved', 'confirmed', 'superseded')),
      quantity_t REAL NOT NULL,
      price_per_t REAL NOT NULL,
      destination TEXT NOT NULL,
      slot_id TEXT NOT NULL,
      provider_approved_at TEXT,
      receiver_approved_at TEXT,
      created_at TEXT NOT NULL,
      booking_id TEXT,
      UNIQUE(offer_id, version)
    );
    CREATE INDEX IF NOT EXISTS final_terms_offer_version ON final_terms_proposals(offer_id, version DESC);
    CREATE TABLE IF NOT EXISTS payment_attempts (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL,
      payer_user_id TEXT NOT NULL,
      provider_user_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      provider_reference TEXT NOT NULL UNIQUE,
      qr_payload TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      currency TEXT NOT NULL CHECK(currency = 'INR'),
      payment_status TEXT NOT NULL CHECK(payment_status IN ('pending', 'paid', 'failed', 'adjustment', 'disputed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      paid_at TEXT,
      accepted_t REAL,
      accepted_value_minor INTEGER NOT NULL DEFAULT 0,
      commission_minor INTEGER NOT NULL DEFAULT 0,
      provider_fee_minor INTEGER NOT NULL DEFAULT 0,
      refund_amount_minor INTEGER NOT NULL DEFAULT 0,
      refund_status TEXT NOT NULL CHECK(refund_status IN ('not_required', 'pending', 'refunded', 'failed')),
      payout_amount_minor INTEGER NOT NULL DEFAULT 0,
      payout_status TEXT NOT NULL CHECK(payout_status IN ('held', 'pending', 'settled', 'failed', 'disputed', 'not_eligible')),
      payout_reference TEXT,
      settled_at TEXT,
      disputed_at TEXT,
      dispute_reason TEXT
    );
    CREATE INDEX IF NOT EXISTS payment_attempts_booking_time ON payment_attempts(booking_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS payment_webhook_events (
      event_id TEXT PRIMARY KEY,
      provider_name TEXT NOT NULL,
      provider_reference TEXT NOT NULL,
      event_type TEXT NOT NULL,
      received_at TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS payment_webhook_reference ON payment_webhook_events(provider_reference, received_at);
    CREATE TABLE IF NOT EXISTS admin_roles (
      user_id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK(role IN ('super_admin', 'support_admin', 'operations_admin')),
      assigned_by TEXT,
      assigned_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_controls (
      user_id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK(status IN ('active', 'suspended')),
      updated_at TEXT NOT NULL,
      updated_by TEXT,
      reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id TEXT NOT NULL,
      actor_role TEXT NOT NULL CHECK(actor_role IN ('super_admin', 'support_admin', 'operations_admin')),
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      reason TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT
    );
    CREATE TRIGGER IF NOT EXISTS admin_audit_no_update
      BEFORE UPDATE ON admin_audit_log BEGIN SELECT RAISE(ABORT, 'admin audit is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS admin_audit_no_delete
      BEFORE DELETE ON admin_audit_log BEGIN SELECT RAISE(ABORT, 'admin audit is append-only'); END;
    CREATE TABLE IF NOT EXISTS admin_incidents (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      method TEXT NOT NULL,
      route TEXT NOT NULL,
      category TEXT NOT NULL,
      status_code INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS admin_incidents_time ON admin_incidents(occurred_at DESC);
    CREATE TABLE IF NOT EXISTS support_ticket_meta (
      ticket_id TEXT PRIMARY KEY,
      requester_user_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('open', 'in_review', 'waiting', 'resolved')),
      assigned_admin_user_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS support_ticket_status_time ON support_ticket_meta(status, updated_at DESC);
    CREATE TABLE IF NOT EXISTS support_internal_notes (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES support_ticket_meta(ticket_id),
      author_user_id TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS support_internal_notes_ticket_time ON support_internal_notes(ticket_id, created_at);
    CREATE TABLE IF NOT EXISTS auctions (
      id TEXT PRIMARY KEY,
      material_id TEXT NOT NULL,
      provider_user_id TEXT NOT NULL,
      quantity_t REAL NOT NULL CHECK(quantity_t > 0),
      starts_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      minimum_increment_minor INTEGER NOT NULL CHECK(minimum_increment_minor > 0),
      reserve_price_minor INTEGER,
      status TEXT NOT NULL CHECK(status IN ('scheduled','open','closed','awarded','award_expired','no_sale','completed','cancelled')),
      winner_user_id TEXT,
      winning_bid_id TEXT,
      negotiation_offer_id TEXT,
      booking_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS auctions_status_end ON auctions(status, ends_at);
    CREATE INDEX IF NOT EXISTS auctions_material ON auctions(material_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS auctions_one_active_material ON auctions(material_id) WHERE status IN ('scheduled','open','closed','awarded','award_expired');
    CREATE TABLE IF NOT EXISTS auction_bids (
      id TEXT PRIMARY KEY,
      auction_id TEXT NOT NULL REFERENCES auctions(id),
      receiver_user_id TEXT NOT NULL,
      amount_minor INTEGER NOT NULL CHECK(amount_minor > 0),
      placed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auction_bids_highest ON auction_bids(auction_id, amount_minor DESC, placed_at ASC);
    CREATE TRIGGER IF NOT EXISTS auction_bids_no_update
      BEFORE UPDATE ON auction_bids BEGIN SELECT RAISE(ABORT, 'auction bids are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS auction_bids_no_delete
      BEFORE DELETE ON auction_bids BEGIN SELECT RAISE(ABORT, 'auction bids are immutable'); END;
    CREATE TABLE IF NOT EXISTS auction_awards (
      id TEXT PRIMARY KEY,
      auction_id TEXT NOT NULL REFERENCES auctions(id),
      receiver_user_id TEXT NOT NULL,
      bid_id TEXT NOT NULL REFERENCES auction_bids(id),
      status TEXT NOT NULL CHECK(status IN ('awarded','expired','completed')),
      negotiation_offer_id TEXT,
      booking_id TEXT,
      awarded_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auction_awards_auction ON auction_awards(auction_id, awarded_at DESC);
    CREATE TABLE IF NOT EXISTS monetization_payment_attempts (
      id TEXT PRIMARY KEY, payer_user_id TEXT NOT NULL, product_type TEXT NOT NULL CHECK(product_type IN ('premium_subscription','sponsored_listing','auction_hosting','auction_participation','corporate_compliance_subscription')),
      target_id TEXT, amount_minor INTEGER NOT NULL CHECK(amount_minor > 0), currency TEXT NOT NULL CHECK(currency='INR'),
      provider_name TEXT NOT NULL, provider_reference TEXT NOT NULL UNIQUE, qr_payload TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','paid','failed','refund_pending','refunded')),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT, refunded_at TEXT
    );
    CREATE INDEX IF NOT EXISTS monetization_attempt_user_time ON monetization_payment_attempts(payer_user_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS monetization_attempt_target ON monetization_payment_attempts(product_type,target_id,status);
    CREATE TABLE IF NOT EXISTS monetization_webhook_events (
      event_id TEXT PRIMARY KEY, provider_name TEXT NOT NULL, provider_reference TEXT NOT NULL, event_type TEXT NOT NULL,
      received_at TEXT NOT NULL, payload_sha256 TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS premium_entitlements (
      user_id TEXT PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('purchase','admin_grant','corporate_purchase')), status TEXT NOT NULL CHECK(status IN ('active','revoked')),
      starts_at TEXT NOT NULL, expires_at TEXT NOT NULL, payment_attempt_id TEXT, granted_by TEXT, reason TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sponsored_placements (
      id TEXT PRIMARY KEY, material_id TEXT NOT NULL, provider_user_id TEXT NOT NULL, payment_attempt_id TEXT NOT NULL,
      starts_at TEXT NOT NULL, expires_at TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','expired','cancelled')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sponsored_active_time ON sponsored_placements(status,expires_at);
    CREATE TABLE IF NOT EXISTS auction_participants (
      auction_id TEXT NOT NULL REFERENCES auctions(id), receiver_user_id TEXT NOT NULL, payment_attempt_id TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending','paid','failed')), joined_at TEXT NOT NULL, paid_at TEXT,
      PRIMARY KEY(auction_id,receiver_user_id)
    );
  `);
  migratePassportStorageSchema(db);
  db.exec(readFileSync(fileURLToPath(new URL('../../migrations/sqlite/001_passport_provenance.sql', import.meta.url)), 'utf8'));
  migrateOfferDealsSchema(db);
  migrateReservationsSchema(db);

  const migrationTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
  if (migrationTable) {
    const columns = new Set(db.prepare('PRAGMA table_info(schema_migrations)').all().map(column => column.name));
    if (!columns.has('version')) {
      if (!columns.has('name') || !columns.has('applied_at')) {
        throw new Error('Unsupported SQLite schema_migrations table. Expected version/applied_at or legacy name/applied_at columns.');
      }

      db.exec('BEGIN IMMEDIATE');
      try {
        let legacyTable = 'schema_migrations_legacy';
        let suffix = 1;
        while (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(legacyTable)) {
          legacyTable = `schema_migrations_legacy_${suffix++}`;
        }
        db.exec(`ALTER TABLE schema_migrations RENAME TO "${legacyTable}"`);
        db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');

        const legacyVersions = new Map([
          ['002_inventory_reservations', 2],
          ['004_order_logistics', 4],
          ['005_receiver_cart', 5],
          ['005_receiver_carts', 5],
          ['006_receiver_carts', 5],
        ]);
        const insertMigration = db.prepare('INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?, ?)');
        for (const migration of db.prepare(`SELECT name, applied_at FROM "${legacyTable}"`).all()) {
          const version = legacyVersions.get(migration.name);
          if (version !== undefined) insertMigration.run(version, migration.applied_at);
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
  } else {
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  }

  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(2)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(readFileSync(fileURLToPath(new URL('../../migrations/sqlite/002_inventory_reservations.sql', import.meta.url)), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(2, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(3)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(readFileSync(fileURLToPath(new URL('../../migrations/sqlite/003_offer_deals.sql', import.meta.url)), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(3, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(4)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(readFileSync(fileURLToPath(new URL('../../migrations/sqlite/004_order_logistics.sql', import.meta.url)), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(4, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(5)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(readFileSync(fileURLToPath(new URL('../../migrations/sqlite/005_receiver_cart.sql', import.meta.url)), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(5, new Date().toISOString());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  ensureInventorySchema(db);
  const auctionColumns = new Set(db.prepare('PRAGMA table_info(auctions)').all().map(column => column.name));
  if (!auctionColumns.has('hosting_payment_status')) db.exec("ALTER TABLE auctions ADD COLUMN hosting_payment_status TEXT NOT NULL DEFAULT 'paid' CHECK(hosting_payment_status IN ('pending','paid','refunded','failed'))");
  if (!auctionColumns.has('hosting_refundable')) db.exec('ALTER TABLE auctions ADD COLUMN hosting_refundable INTEGER NOT NULL DEFAULT 0 CHECK(hosting_refundable IN (0,1))');
  if (!auctionColumns.has('is_published')) db.exec('ALTER TABLE auctions ADD COLUMN is_published INTEGER NOT NULL DEFAULT 1 CHECK(is_published IN (0,1))');
  if (!auctionColumns.has('participation_fee_minor')) db.exec('ALTER TABLE auctions ADD COLUMN participation_fee_minor INTEGER DEFAULT NULL');
  if (!auctionColumns.has('auto_publish')) db.exec('ALTER TABLE auctions ADD COLUMN auto_publish INTEGER NOT NULL DEFAULT 1 CHECK(auto_publish IN (0,1))');
  return db;
}
