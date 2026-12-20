import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPostgresPool } from '../src/database/postgres.mjs';

const pool = createPostgresPool();
const client = await pool.connect();
try {
  const exists = (await client.query("SELECT to_regclass('greenloop.schema_migrations') AS name")).rows[0].name;
  if (!exists) await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/001_initial_schema.sql', import.meta.url)), 'utf8'));
  else if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=1')).rowCount) throw new Error('Unrecognized GreenLoop schema; migrate manually.');
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=2')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/002_facility_website.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=3')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/003_facility_research_history.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=4')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/004_negotiations_and_payments.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=5')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/005_material_listing_status.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=6')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/006_material_passport_verification.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=7')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/007_provider_intelligence.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=8')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/008_passport_data_intelligence.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=9')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/009_inventory_reservations.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=10')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/010_offer_deals.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=11')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/011_order_logistics.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=12')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/012_material_search_requests.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=13')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/013_receiver_cart.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=14')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/014_quick_publish_listing_mode.sql', import.meta.url)), 'utf8'));
  }
  if (!(await client.query('SELECT 1 FROM greenloop.schema_migrations WHERE version=15')).rowCount) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/015_structured_passport_negotiations.sql', import.meta.url)), 'utf8'));
  }
  if ((await client.query("SELECT to_regclass('storage.buckets') AS name")).rows[0].name) {
    await client.query(readFileSync(fileURLToPath(new URL('../../supabase/migrations/002_private_evidence_bucket.sql', import.meta.url)), 'utf8'));
  }
  console.log('GreenLoop PostgreSQL schema ready.');
} finally { client.release(); await pool.end(); }
