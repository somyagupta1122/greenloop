import { randomUUID } from "node:crypto";
import { requireThat } from "../validation.mjs";
import { analyzeMaterialData } from "../../../shared/domain/materialPassportEngine.ts";
import { analyzeMaterialPhotos } from "./visionService.mjs";
import { ocrImages } from "./ocrService.mjs";

const MAX_FIELDS = 100;
const MAX_IMAGES = 3;

function isUnknownValue(value) {
  return value == null ||
    (typeof value === "string" && (!value.trim() || ["unknown", "not specified", "i don't know"].includes(value.trim().toLowerCase())));
}

function fieldRecord(value, status, source, confidence, updatedAt) {
  return {
    value,
    status,
    source,
    confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null,
    updatedAt,
  };
}

function normalizeAnswers(answers, now) {
  requireThat(answers && typeof answers === "object" && !Array.isArray(answers), "Invalid provider answers.");
  const entries = Object.entries(answers);
  requireThat(entries.length <= MAX_FIELDS, `Provider answers cannot exceed ${MAX_FIELDS} fields.`);
  const result = {};
  for (const [rawField, value] of entries) {
    if (value === undefined) continue;
    const field = String(rawField || "").trim();
    requireThat(
      /^[A-Za-z0-9][A-Za-z0-9_. \-/():,&+%'#?@!*$^=~;]{0,99}$/.test(field) && !["__proto__", "constructor", "prototype"].includes(field),
      `Invalid passport field name: "${field}". Field names must start with a letter or number and contain standard characters.`,
    );
    requireThat(
      value === null ||
        typeof value === "string" ||
        typeof value === "number" && Number.isFinite(value) ||
        typeof value === "boolean" ||
        Array.isArray(value) ||
        typeof value === "object",
      `Invalid value for passport field ${field}.`,
    );
    const serialized = JSON.stringify(value);
    requireThat(serialized !== undefined && serialized.length <= 10000, `Passport field ${field} is too large.`);
    const status = isUnknownValue(value) ? "unknown" : "provider";
    result[field] = fieldRecord(value, status, status === "unknown" ? "provider-response" : "provider", status === "unknown" ? null : 1, now);
  }
  return result;
}

function answersFromPassport(passport, providerAnswers, now) {
  const answers = { ...(providerAnswers || {}) };
  if (passport && typeof passport === "object" && !Array.isArray(passport)) {
    const fields = ["type", "quantityT", "condition", "grade", "name", "dimensions", "surveyNotes", "pricePerT", "availableFrom"];
    for (const field of fields) {
      if (passport[field] !== undefined && answers[field] === undefined) answers[field] = passport[field];
    }
    if (passport.specifications && typeof passport.specifications === "object" && !Array.isArray(passport.specifications)) {
      for (const [key, value] of Object.entries(passport.specifications)) {
        const cleanKey = String(key || "").trim().replace(/[^\w\s.\-/():,&+%'#?@!*$^=~;]/g, "");
        if (cleanKey) {
          const field = `specifications.${cleanKey}`;
          if (answers[field] === undefined) answers[field] = value;
        }
      }
    }
  }
  return normalizeAnswers(answers, now);
}

export function mergePassportFields(existingFields, incomingFields) {
  const fields = { ...existingFields };
  const conflicts = [];
  const providerConflicts = [];
  const changedFields = [];

  for (const [field, incoming] of Object.entries(incomingFields)) {
    const existing = fields[field];
    const differs = existing && JSON.stringify(existing.value) !== JSON.stringify(incoming.value);
    const protectedProviderValue = existing && ["provider", "verified"].includes(existing.status);
    const protectedVerifiedValue = existing?.status === "verified";
    const conflict = differs && (
      incoming.status === "ai" && protectedProviderValue ||
      incoming.status === "provider" && protectedVerifiedValue
    );

    if (conflict) {
      const item = {
        field,
        current: {
          value: existing.value,
          status: existing.status,
          source: existing.source,
          confidence: existing.confidence,
        },
        incoming: {
          value: incoming.value,
          status: incoming.status,
          source: incoming.source,
          confidence: incoming.confidence,
        },
      };
      conflicts.push(item);
      if (incoming.status === "provider") providerConflicts.push(item);
      continue;
    }
    if (incoming.status === "unknown" && existing && existing.status !== "unknown") continue;
    if (!existing || JSON.stringify(existing) !== JSON.stringify(incoming)) {
      fields[field] = incoming;
      changedFields.push(field);
    }
  }

  return { fields, conflicts, providerConflicts, changedFields };
}

function readImages(value) {
  if (value === undefined) return [];
  requireThat(Array.isArray(value), "Passport images must be a list.");
  return value.slice(0, MAX_IMAGES).map((image) => {
    requireThat(image && typeof image === "object" && !Array.isArray(image), "Invalid passport image.");
    return { ref: typeof image.ref === "string" ? image.ref : "" };
  });
}

function flattenVision(vision, now) {
  if (!vision) return {};
  const fields = {};
  if (vision.detectedType) {
    fields.detectedType = fieldRecord(vision.detectedType, "ai", "gemini-vision", vision.confidenceScore, now);
  }
  if (vision.detectedSection) {
    fields.sectionType = fieldRecord(vision.detectedSection, "ai", "gemini-vision", vision.confidenceScore, now);
  }
  if (vision.condition) {
    fields.condition = fieldRecord(vision.condition, "ai", "gemini-vision", vision.confidenceScore, now);
  }
  if (vision.visualObservations?.length) {
    fields.visualObservations = fieldRecord(vision.visualObservations, "ai", "gemini-vision", vision.confidenceScore, now);
  }
  return fields;
}

function recordsFromRows(rows) {
  return Object.fromEntries(rows.map((row) => [
    row.field_name,
    {
      value: typeof row.value_json === "string" ? JSON.parse(row.value_json) : row.value,
      status: row.status,
      source: row.source,
      confidence: row.confidence == null ? null : Number(row.confidence),
      updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    },
  ]));
}

function createSqliteStorage(db) {
  return {
    kind: "sqlite",
    getVersion: (id) => db.prepare(`
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM passport_history WHERE passport_id = material_passports.id)
          OR EXISTS (SELECT 1 FROM passport_fields WHERE passport_id = material_passports.id)
        THEN version ELSE 0
      END AS version
      FROM material_passports WHERE id = ?
    `).get(id)?.version ?? 0,
    getFields: (id) => recordsFromRows(db.prepare("SELECT * FROM passport_fields WHERE passport_id = ?").all(id)),
    saveVersion(id, version, now) {
      console.log("[DEBUG saveVersion] id:", id, "version:", version);
      db.prepare(`
        INSERT INTO material_passports (id, version, created_at, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET version = excluded.version, updated_at = excluded.updated_at
      `).run(id, version, now, now);
      console.log("[DEBUG saveVersion complete] row check:", db.prepare("SELECT * FROM material_passports WHERE id = ?").get(id));
    },
    saveField(id, field, record) {
      console.log("[DEBUG saveField] id:", id, "field:", field);
      db.prepare(`
        INSERT INTO passport_fields (passport_id, field_name, value_json, status, source, confidence, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(passport_id, field_name) DO UPDATE SET
          value_json = excluded.value_json, status = excluded.status, source = excluded.source,
          confidence = excluded.confidence, updated_at = excluded.updated_at
      `).run(id, field, JSON.stringify(record.value), record.status, record.source, record.confidence, record.updatedAt);
    },
    saveHistory(id, version, changedFields, snapshot, now) {
      console.log("[DEBUG saveHistory] id:", id, "version:", version, "changedFields:", changedFields?.length);
      try {
        db.prepare(`
          INSERT INTO passport_history (id, passport_id, version, changed_fields, snapshot, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(randomUUID(), id, version, JSON.stringify(changedFields), JSON.stringify(snapshot), now);
        console.log("[DEBUG saveHistory complete]");
      } catch (err) {
        console.error("[DEBUG saveHistory FAILED!]", err, "Foreign keys enabled?", db.prepare("PRAGMA foreign_keys").get(), "Passport exists in material_passports?", db.prepare("SELECT * FROM material_passports WHERE id = ?").get(id));
        throw err;
      }
    },
  };
}

function createPostgresStorage(featureQuery) {
  const run = async (sql, params) => featureQuery(sql, params);
  return {
    kind: "postgres",
    async getVersion(id) {
      const rows = await run(`
        SELECT CASE
          WHEN EXISTS (SELECT 1 FROM greenloop.passport_history WHERE passport_id=material_passports.id)
            OR EXISTS (SELECT 1 FROM greenloop.passport_fields WHERE passport_id=material_passports.id)
          THEN "passportVersion" ELSE 0
        END AS version
        FROM greenloop.material_passports WHERE id=$1
      `, [id]);
      return rows[0] ? Number(rows[0].version) : 0;
    },
    async getFields(id) {
      const rows = await run("SELECT field_name, value, status, source, confidence, updated_at FROM greenloop.passport_fields WHERE passport_id=$1", [id]);
      return recordsFromRows(rows);
    },
    async saveVersion(id, version) {
      await run('UPDATE greenloop.material_passports SET "passportVersion"=$1 WHERE id=$2', [version, id]);
    },
    async saveField(id, field, record) {
      await run(`
        INSERT INTO greenloop.passport_fields (passport_id, field_name, value, status, source, confidence, updated_at)
        VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7)
        ON CONFLICT(passport_id, field_name) DO UPDATE SET
          value=EXCLUDED.value, status=EXCLUDED.status, source=EXCLUDED.source,
          confidence=EXCLUDED.confidence, updated_at=EXCLUDED.updated_at
      `, [id, field, JSON.stringify(record.value), record.status, record.source, record.confidence, record.updatedAt]);
    },
    async saveHistory(id, version, changedFields, snapshot, now) {
      await run(`
        INSERT INTO greenloop.passport_history (id, passport_id, version, changed_fields, snapshot, created_at)
        VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
      `, [randomUUID(), id, version, JSON.stringify(changedFields), JSON.stringify(snapshot), now]);
    },
  };
}

export function createPassportService({
  database,
  featureQuery,
  datasetModel,
  actionService,
  visionAnalyzer = analyzeMaterialPhotos,
  recognizeImages = ocrImages,
}) {
  const storage = featureQuery ? createPostgresStorage(featureQuery) : createSqliteStorage(database);

  function existingMaterial(id) {
    return datasetModel.load().materials.find((material) => material.id === id && !material.archivedAt);
  }

  function requireProviderOwner(user, id) {
    requireThat(user && user.workspaces?.includes("provider") && user.activeWorkspace === "provider", "Switch to your provider workspace to manage this passport.", 403);
    requireThat(datasetModel.ownerId(id) === user.id, "You do not have permission to change this passport.", 403);
  }

  async function prepareIntelligence(payload, passportInput, now) {
    const photos = readImages(payload.photos);
    const documents = readImages(payload.documents);
    requireThat(photos.length + documents.length <= MAX_IMAGES, `Passport images cannot exceed ${MAX_IMAGES} files.`);
    const allImages = [...photos, ...documents];
    const materialName = String(passportInput?.name || payload.materialName || "");
    const materialCategory = String(passportInput?.type || payload.materialCategory || "");
    const materialAnalysis = analyzeMaterialData({
      materialCategory,
      materialName,
      photos: photos.map((image) => ({ ref: image.ref })),
      documents: documents.map((image) => ({ ref: image.ref })),
      notes: String(passportInput?.surveyNotes || payload.notes || ""),
    });
    const [vision, ocrResults] = await Promise.all([
      visionAnalyzer(materialName || materialCategory, photos),
      recognizeImages(allImages.map((image) => image.ref)),
    ]);
    const textLines = ocrResults.flatMap((result) => result.textLines);
    const ocrErrors = ocrResults.filter((result) => result.error).map((result) => result.error);
    const successfulOcr = ocrResults.filter((result) => !result.error);
    const ocrConfidence = successfulOcr.length
      ? successfulOcr.reduce((sum, result) => sum + result.confidence, 0) / successfulOcr.length / 100
      : null;
    const aiFields = flattenVision(vision, now);
    if (textLines.length) {
      aiFields.ocrText = fieldRecord(textLines, "ai", "tesseract.js", ocrConfidence, now);
    }
    return {
      aiFields,
      vision,
      ocr: { textLines, confidence: ocrConfidence == null ? 0 : ocrConfidence * 100, ...(ocrErrors.length ? { errors: [...new Set(ocrErrors)] } : {}) },
      analysis: {
        detectedCategory: materialAnalysis.detectedCategory,
        source: "materialPassportEngine",
        providerConfirmed: false,
      },
    };
  }

  function runMaterialAction(user, passportId, current, passportInput) {
    if (!passportId) {
      requireThat(passportInput && typeof passportInput === "object" && !Array.isArray(passportInput), "Passport details are required.");
      if (!passportInput.projectId) {
        const dataset = datasetModel.load();
        const userProj = dataset.projects?.find(p => datasetModel.ownerId(p.id) === user.id) || dataset.projects?.[0];
        passportInput.projectId = userProj?.id || 'project-1';
      }
      try {
        datasetModel.assignOwner(passportInput.projectId, user.id);
      } catch {}
      const rawPhone = passportInput.providerPhone || passportInput.phone;
      if (rawPhone && typeof rawPhone === "string" && rawPhone.trim() && database) {
        try {
          const row = database.prepare("SELECT * FROM users WHERE id=?").get(user.id);
          if (row) {
            const prof = JSON.parse(row.profile || "{}");
            prof.phone = rawPhone.trim();
            database.prepare("UPDATE users SET profile=? WHERE id=?").run(JSON.stringify(prof), user.id);
          }
        } catch {}
      }
      const created = actionService.execute(user, "addMaterialAction", [passportInput]).result;
      requireThat(created?.id, "Passport creation failed.", 500);
      return created;
    }

    if (!passportInput) return current;
    requireProviderOwner(user, passportId);
    const merged = { ...current, ...passportInput };
    const update = {
      type: merged.type,
      quantityT: merged.quantityT,
      condition: merged.condition,
      grade: merged.grade,
      surveyNotes: merged.surveyNotes ?? "",
      pricePerT: merged.pricePerT ?? null,
      availableFrom: merged.availableFrom ?? null,
      reusable: merged.reusable,
      allowNegotiation: merged.allowNegotiation,
      isQuickPublished: merged.isQuickPublished,
      geo: merged.geo,
      specifications: merged.specifications,
      specificationBadges: merged.specificationBadges,
      nablCertification: merged.nablCertification,
    };
    actionService.execute(user, "updateMaterialAction", [passportId, update]);
    if (["name", "dimensions", "provenance"].some((key) => passportInput[key] !== undefined)) {
      actionService.execute(user, "updateMaterialPassportDetailsAction", [passportId, {
        ...(passportInput.name !== undefined ? { name: passportInput.name } : {}),
        ...(passportInput.dimensions !== undefined ? { dimensions: passportInput.dimensions } : {}),
        ...(passportInput.provenance !== undefined ? { provenance: passportInput.provenance } : {}),
      }]);
    }
    return existingMaterial(passportId);
  }

  function responseData(passport, merged, version, intelligence) {
    return {
      passport: passport ? { ...passport, fieldProvenance: merged.fields } : passport,
      conflicts: merged.conflicts,
      fields: merged.fields,
      version,
      vision: intelligence.vision,
      ocr: intelligence.ocr,
      analysis: intelligence.analysis,
    };
  }

  function commitSqlite(user, passportId, payload, intelligence, now) {
    return datasetModel.transaction(() => {
      const current = passportId ? existingMaterial(passportId) : null;
      if (passportId) {
        requireThat(current, "Passport not found.", 404);
        requireProviderOwner(user, passportId);
      }
      const existingFields = passportId ? storage.getFields(passportId) : {};
      const providerFields = answersFromPassport(payload.passport, payload.providerAnswers, now);
      const merged = mergePassportFields(existingFields, { ...intelligence.aiFields, ...providerFields });
      if (merged.conflicts.length) {
        return {
          ...responseData(current, { ...merged, fields: existingFields }, storage.getVersion(passportId), intelligence),
        };
      }

      const passport = runMaterialAction(user, passportId, current, payload.passport);
      const id = passport.id;
      const version = storage.getVersion(id) + 1;
      storage.saveVersion(id, version, now);
      for (const field of merged.changedFields) storage.saveField(id, field, merged.fields[field]);
      storage.saveHistory(id, version, merged.changedFields, merged.fields, now);
      return responseData(passport, merged, version, intelligence);
    });
  }

  async function commitPostgres(user, passportId, payload, intelligence, now) {
    const current = passportId ? existingMaterial(passportId) : null;
    if (passportId) {
      requireThat(current, "Passport not found.", 404);
      requireProviderOwner(user, passportId);
    }
    const existingFields = passportId ? await storage.getFields(passportId) : {};
    const providerFields = answersFromPassport(payload.passport, payload.providerAnswers, now);
    const merged = mergePassportFields(existingFields, { ...intelligence.aiFields, ...providerFields });
    if (merged.conflicts.length) {
      return {
        ...responseData(current, { ...merged, fields: existingFields }, await storage.getVersion(passportId), intelligence),
      };
    }

    const passport = runMaterialAction(user, passportId, current, payload.passport);
    const id = passport.id;
    const version = (await storage.getVersion(id)) + 1;
    await storage.saveVersion(id, version, now);
    for (const field of merged.changedFields) await storage.saveField(id, field, merged.fields[field]);
    await storage.saveHistory(id, version, merged.changedFields, merged.fields, now);
    return responseData(passport, merged, version, intelligence);
  }

  return {
    async getFieldProvenance(passportId, fieldName) {
      return (await storage.getFields(passportId))[fieldName] ?? null;
    },
    async createOrUpdatePassport({ passportId = null, payload, user }) {
      requireThat(payload && typeof payload === "object" && !Array.isArray(payload), "Invalid passport request.");
      const passportInput = payload.passport;
      const requestedId = passportId || payload.passportId || passportInput?.id || null;
      if (requestedId) requireProviderOwner(user, requestedId);
      const now = new Date().toISOString();
      const intelligence = await prepareIntelligence(payload, passportInput, now);
      return storage.kind === "sqlite"
        ? commitSqlite(user, requestedId, payload, intelligence, now)
        : commitPostgres(user, requestedId, payload, intelligence, now);
    },
  };
}
