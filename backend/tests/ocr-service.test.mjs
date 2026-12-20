import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOcrService } from '../src/services/ocrService.mjs';

const tinyPngBase64 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAA' +
  'AAC0lEQVR42mP8/5+hHgAHggJ/Pv+H7QAAAABJRU5ErkJggg==';

test('OCR extracts lines and always terminates its worker', async () => {
  let terminated = false;
  const service = createOcrService({
    workerFactory: async (language, _oem, options) => {
      assert.equal(language, 'eng');
      assert.equal(typeof options.logger, 'function');
      return {
        async recognize(image) {
          assert.ok(Buffer.isBuffer(image));
          return { data: { text: 'IS 2062\n  E250  \n', confidence: 91 } };
        },
        async terminate() {
          terminated = true;
        },
      };
    },
  });

  assert.deepEqual(await service.ocrImage(tinyPngBase64), {
    textLines: ['IS 2062', 'E250'],
    confidence: 91,
  });
  assert.equal(terminated, true);
});

test('OCR rejects invalid image data without creating a worker', async () => {
  let workerStarted = false;
  const service = createOcrService({
    workerFactory: async () => {
      workerStarted = true;
      throw new Error('The worker should not start.');
    },
  });

  assert.deepEqual(await service.ocrImage('data:image/png;base64,not-an-image'), {
    textLines: [],
    confidence: 0,
    error: 'Unsupported or invalid image file.',
  });
  assert.equal(workerStarted, false);
});

test('OCR reports worker failures and terminates the worker', async () => {
  let terminated = false;
  const service = createOcrService({
    workerFactory: async () => ({
      async recognize() {
        throw new Error('recognition failure');
      },
      async terminate() {
        terminated = true;
      },
    }),
  });

  assert.deepEqual(await service.ocrImage(tinyPngBase64), {
    textLines: [],
    confidence: 0,
    error: 'OCR recognition failed.',
  });
  assert.equal(terminated, true);
});
