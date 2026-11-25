import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";
import { mergePassportFields } from "../src/services/passportService.mjs";

test("passport provenance merge preserves provider and verified values", () => {
  const now = new Date().toISOString();
  const provider = { value: "E250", status: "provider", source: "provider", confidence: 1, updatedAt: now };
  const verified = { value: "E350", status: "verified", source: "lab-report", confidence: 1, updatedAt: now };
  const ai = { value: "E500", status: "ai", source: "gemini-vision", confidence: 0.6, updatedAt: now };

  const aiMerge = mergePassportFields({ grade: provider }, { grade: ai });
  assert.equal(aiMerge.fields.grade.value, "E250");
  assert.equal(aiMerge.conflicts[0].current.status, "provider");
  assert.deepEqual(aiMerge.changedFields, []);

  const providerMerge = mergePassportFields({ grade: verified }, { grade: provider });
  assert.equal(providerMerge.fields.grade.value, "E350");
  assert.equal(providerMerge.providerConflicts.length, 1);
});

test("passport API creates, versions, protects verified fields, and records history", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-passport-"));
  const server = createBackend({ dataDir: directory });
  let base;
  const listen = async () => {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const client = () => {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200) => {
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-GreenLoop-Client": "web",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      const result = await response.json();
      assert.equal(response.status, expected, JSON.stringify(result));
      return result;
    };
  };

  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });

  await listen();
  await server.databaseReady?.();
  const provider = client();
  await provider("/auth/register", "POST", {
    email: "passport-intelligence@example.com",
    password: "password123",
    organization: "Builder",
  }, 201);
  await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider" });
  const project = (await provider("/actions", "POST", {
    action: "addProjectAction",
    args: [{ name: "Survey Project", location: "Delhi", status: "active" }],
  })).result;

  const created = await provider("/passport", "POST", {
    passport: {
      projectId: project.id,
      type: "concrete",
      quantityT: 10,
      quantityRangeT: [8, 12],
      condition: "good",
      grade: "A",
      confidence: 0.9,
      evidence: [],
    },
    providerAnswers: { grade: "A", surveyNotes: "Provider-confirmed survey" },
  }, 201);
  assert.equal(created.version, 1);
  assert.equal(created.fields.grade.status, "provider");
  assert.equal(created.vision, null);
  assert.deepEqual(created.ocr.textLines, []);

  const updated = await provider(`/passport/${created.passport.id}`, "PATCH", {
    passport: { surveyNotes: "Updated provider notes" },
    providerAnswers: { surveyNotes: "Updated provider notes" },
  });
  assert.equal(updated.version, 2);

  if (process.env.GREENLOOP_TEST_POSTGRES !== "embedded") {
    const database = new DatabaseSync(join(directory, "greenloop.sqlite"));
    try {
      database.prepare(`
        UPDATE passport_fields SET status = 'verified', source = 'lab-report'
        WHERE passport_id = ? AND field_name = 'grade'
      `).run(created.passport.id);
      const conflict = await provider(`/passport/${created.passport.id}`, "PATCH", {
        providerAnswers: { grade: "B" },
      }, 409);
      assert.equal(conflict.version, 2);
      assert.equal(conflict.conflicts[0].field, "grade");
      assert.equal(conflict.conflicts[0].current.status, "verified");
      assert.equal(conflict.conflicts[0].incoming.value, "B");

      const history = database.prepare(`
        SELECT version, changed_fields FROM passport_history
        WHERE passport_id = ? ORDER BY version
      `).all(created.passport.id);
      assert.deepEqual(history.map((entry) => entry.version), [1, 2]);
      assert.deepEqual(JSON.parse(history[1].changed_fields), ["surveyNotes"]);
      assert.deepEqual(database.prepare("PRAGMA foreign_key_check").all(), []);
    } finally {
      database.close();
    }
  }
});
