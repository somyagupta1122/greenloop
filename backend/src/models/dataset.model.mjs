const emptyDataset = () => ({
  projects: [],
  materials: [],
  receivers: [],
  slots: [],
  allocations: [],
  bookings: [],
  verifications: [],
  demands: [],
  offers: [],
  events: [],
  supportRequests: [],
});

export function createDatasetModel(db) {
  let transactionDepth = 0;
  const initialize = () => db.prepare('INSERT OR IGNORE INTO state VALUES (1, ?)').run(JSON.stringify(emptyDataset()));

  return {
    initialize,
    load() {
      const dataset = JSON.parse(db.prepare('SELECT document FROM state WHERE id=1').get().document);
      let nextId = dataset.events.reduce((highest, event) => Math.max(highest, Number(/^EV-(\d+)$/.exec(event.id)?.[1] ?? 0)), 0) + 1;
      const seen = new Set();
      dataset.events = dataset.events.map(event => {
        const repaired = seen.has(event.id) ? { ...event, id: `EV-${String(nextId++).padStart(3, '0')}` } : event;
        seen.add(repaired.id);
        return repaired;
      });
      return dataset;
    },
    save(dataset) {
      return db.prepare('UPDATE state SET document=? WHERE id=1').run(JSON.stringify(dataset));
    },
    ownerId(entityId) {
      if (!entityId || typeof entityId !== 'string') return undefined;
      return db.prepare('SELECT user_id FROM owners WHERE entity_id=?').get(entityId)?.user_id;
    },
    assignOwner(entityId, userId) {
      return db.prepare('INSERT INTO owners VALUES (?, ?) ON CONFLICT(entity_id) DO UPDATE SET user_id=excluded.user_id').run(entityId, userId);
    },
    deleteOwner(entityId) {
      return db.prepare('DELETE FROM owners WHERE entity_id=?').run(entityId);
    },
    transaction(operation) {
      if (transactionDepth > 0) {
        const savepoint = `dataset_operation_${transactionDepth}`;
        db.exec(`SAVEPOINT ${savepoint}`);
        transactionDepth++;
        try {
          const result = operation();
          db.exec(`RELEASE SAVEPOINT ${savepoint}`);
          return result;
        } catch (error) {
          db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          db.exec(`RELEASE SAVEPOINT ${savepoint}`);
          throw error;
        } finally {
          transactionDepth--;
        }
      }
      db.exec('BEGIN IMMEDIATE');
      transactionDepth++;
      try {
        const result = operation();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      } finally {
        transactionDepth--;
      }
    },
  };
}
