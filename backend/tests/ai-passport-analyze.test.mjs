import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackend } from './databaseHarness.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('POST /api/ai/passport-analyze returns graceful vision, OCR, and question results', async (t) => {
  const previousApiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const dir = mkdtempSync(join(tmpdir(), 'passport-analyze-test-'));
  const server = createBackend({ dataDir: dir });
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
  });

  const payload = {
    materialCategory: 'steel',
    materialName: 'I-Beam',
    photos: [{ ref: 'https://invalid.example/photo.png' }],
    documents: [{ ref: 'data:application/pdf;base64,JVBERi0xLjQ=' }],
  };
  const response = await fetch(`http://localhost:${server.address().port}/api/ai/passport-analyze`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GreenLoop-Client': 'web',
    },
    body: JSON.stringify(payload),
  });

  assert.equal(response.status, 200);
  const json = await response.json();
  assert.deepEqual(Object.keys(json).sort(), ['ocr', 'questions', 'vision']);
  assert.equal(json.vision, null);
  assert.deepEqual(json.ocr.textLines, []);
  assert.ok(json.ocr.errors.length >= 1);
  assert.equal(json.questions.length, 2);
  assert.ok(json.questions.every((question) =>
    question.options.some((option) => option.label === 'Other / Enter manually') &&
    question.options.some((option) => option.label === "I don't know"),
  ));
});
