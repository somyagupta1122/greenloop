import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeMaterialPhotos } from '../src/services/visionService.mjs';

const tinyPngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAA' +
  'AAC0lEQVR42mP8/5+hHgAHggJ/Pv+H7QAAAABJRU5ErkJggg==';

test('Gemini Vision returns clearly marked suggestions for a valid photo', async (t) => {
  const originalFetch = global.fetch;
  const previousApiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.ok(request.contents[0].parts.some((part) => part.inlineData?.mimeType === 'image/png'));
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: JSON.stringify({
          detectedType: 'Structural steel',
          detectedSection: 'I-beam',
          condition: 'Surface rust visible',
          confidenceScore: 0.9,
          visualObservations: ['Visible flanges'],
        }) }] } }],
      }),
    };
  };
  t.after(() => {
    global.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
  });

  const result = await analyzeMaterialPhotos('Steel', [{ ref: tinyPngBase64 }]);
  assert.equal(result.detectedType, 'Structural steel');
  assert.equal(result.source, 'ai-suggestion');
  assert.equal(result.providerConfirmed, false);
  assert.equal(result.confidenceScore, 0.9);
});

test('Gemini Vision handles missing keys, invalid files, and failed requests', async (t) => {
  const originalFetch = global.fetch;
  const previousApiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  assert.equal(await analyzeMaterialPhotos('Steel', [{ ref: tinyPngBase64 }]), null);

  process.env.GEMINI_API_KEY = 'test-key';
  global.fetch = async () => ({ ok: false, status: 503 });
  assert.equal(await analyzeMaterialPhotos('Steel', [{ ref: 'data:image/png;base64,invalid' }]), null);
  assert.equal(await analyzeMaterialPhotos('Steel', [{ ref: tinyPngBase64 }]), null);

  t.after(() => {
    global.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
  });
});
