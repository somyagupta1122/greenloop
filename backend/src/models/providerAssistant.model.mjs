import { randomUUID } from 'node:crypto';

const decode = value => {
  if (value == null) return undefined;
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return undefined; }
};

export function createProviderAssistantModel(db) {
  return {
    async load(userId, sessionId) {
      const row = db.prepare('SELECT * FROM provider_assistant_sessions WHERE id=? AND user_id=?').get(sessionId, userId);
      if (!row) return undefined;
      return { id: row.id, state: decode(row.state), createdAt: row.created_at, updatedAt: row.updated_at };
    },
    async create(userId, state) {
      const id = randomUUID();
      const at = new Date().toISOString();
      db.prepare('INSERT INTO provider_assistant_sessions VALUES (?, ?, ?, ?, ?)').run(id, userId, JSON.stringify(state), at, at);
      return { id, state, createdAt: at, updatedAt: at };
    },
    async save(userId, sessionId, state) {
      const at = new Date().toISOString();
      const result = db.prepare('UPDATE provider_assistant_sessions SET state=?, updated_at=? WHERE id=? AND user_id=?').run(JSON.stringify(state), at, sessionId, userId);
      return Number(result.changes) > 0;
    },
    async remove(userId, sessionId) {
      return Number(db.prepare('DELETE FROM provider_assistant_sessions WHERE id=? AND user_id=?').run(sessionId, userId).changes) > 0;
    },
  };
}

export function createPostgresProviderAssistantModel({ featureQuery }) {
  return {
    async load(userId, sessionId) {
      const rows = await featureQuery('SELECT * FROM greenloop.provider_assistant_sessions WHERE id=$1 AND user_id=$2', [sessionId, userId]);
      const row = rows[0];
      if (!row) return undefined;
      return {
        id: row.id,
        state: decode(row.state),
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
      };
    },
    async create(userId, state) {
      const id = randomUUID();
      const at = new Date().toISOString();
      await featureQuery(
        'INSERT INTO greenloop.provider_assistant_sessions (id,user_id,state,created_at,updated_at) VALUES ($1,$2,$3::jsonb,$4,$5)',
        [id, userId, JSON.stringify(state), at, at],
      );
      return { id, state, createdAt: at, updatedAt: at };
    },
    async save(userId, sessionId, state) {
      const at = new Date().toISOString();
      const rows = await featureQuery(
        'UPDATE greenloop.provider_assistant_sessions SET state=$1::jsonb, updated_at=$2 WHERE id=$3 AND user_id=$4 RETURNING id',
        [JSON.stringify(state), at, sessionId, userId],
      );
      return rows.length > 0;
    },
    async remove(userId, sessionId) {
      const rows = await featureQuery('DELETE FROM greenloop.provider_assistant_sessions WHERE id=$1 AND user_id=$2 RETURNING id', [sessionId, userId]);
      return rows.length > 0;
    },
  };
}
