import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = resolve(process.cwd(), 'server/data');
mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(resolve(dataDir, 'greenloop.sqlite'));

db.exec(`
  CREATE TABLE IF NOT EXISTS material_passport (
    id TEXT PRIMARY KEY,
    projectId TEXT,
    type TEXT,
    quantityT REAL,
    quantityRangeT TEXT,
    condition TEXT,
    grade TEXT,
    surveyedAt TEXT,
    status TEXT,
    confidence REAL,
    surveyNotes TEXT,
    evidence TEXT,
    passportFields TEXT,
    updatedAt TEXT
  );

  CREATE TABLE IF NOT EXISTS passport_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    passport_id TEXT NOT NULL,
    changed_fields TEXT,
    snapshot TEXT,
    created_at TEXT NOT NULL
  );
`);

export { db };
export default { db };
