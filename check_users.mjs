import { openDatabase } from './backend/src/database/openDatabase.mjs';
import { resolve } from 'node:path';

const dataDir = resolve('./backend/server/data');
const db = openDatabase(dataDir);
const users = db.prepare("SELECT email FROM users").all();
console.log('Users in DB:', users);

