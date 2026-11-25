const FIELD_STATUSES = new Set(["provider", "ai", "verified", "unknown"]);

export function migratePassportRecords(db, materials) {
  const insertPassport = db.prepare(`
    INSERT OR IGNORE INTO material_passports (id, version, created_at, updated_at)
    VALUES (?, 1, ?, ?)
  `);
  const insertField = db.prepare(`
    INSERT OR IGNORE INTO passport_fields
      (passport_id, field_name, value_json, status, source, confidence, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const hasFields = db.prepare("SELECT 1 FROM passport_fields WHERE passport_id = ? LIMIT 1");

  db.exec("BEGIN IMMEDIATE");
  try {
    for (const material of materials) {
      if (!material?.id) continue;
      const createdAt = material.surveyedAt || new Date().toISOString();
      const updatedAt = material.updatedAt || createdAt;
      insertPassport.run(material.id, createdAt, updatedAt);
      if (hasFields.get(material.id)) continue;

      const values = {
        type: material.type,
        name: material.name,
        quantityT: material.quantityT,
        condition: material.condition,
        grade: material.grade,
        dimensions: material.dimensions,
        surveyNotes: material.surveyNotes,
        ...Object.fromEntries(
          Object.entries(material.specifications || {}).map(([key, value]) => [`specifications.${key}`, value]),
        ),
      };
      for (const [fieldName, value] of Object.entries(values)) {
        if (value === undefined || value === null || fieldName === "id") continue;
        const provenance = material.fieldProvenance?.[fieldName];
        const status = FIELD_STATUSES.has(provenance?.status) ? provenance.status : "unknown";
        const confidence = Number.isFinite(provenance?.confidence)
          ? Math.min(1, Math.max(0, provenance.confidence))
          : null;
        insertField.run(
          material.id,
          fieldName,
          JSON.stringify(provenance?.value ?? value),
          status,
          provenance?.source || "legacy-record",
          confidence,
          provenance?.updatedAt || updatedAt,
        );
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
