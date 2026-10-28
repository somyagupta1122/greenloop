import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePriceQuotes, createMarketPriceService } from '../src/services/market-price.service.mjs';

test('market quotes require an explicit currency, weight unit, material, and safe URL', () => {
  const result = {
    title: 'Recycled concrete aggregate price in Delhi',
    description: 'Current rate: ₹1,200 per tonne for Grade A crushed concrete. Delivery extra.',
    url: 'https://example.com/concrete-prices',
    age: '3 days ago',
  };
  const quotes = parsePriceQuotes(result, 'concrete');
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0].pricePerT, 1200);
  assert.equal(quotes[0].originalUnit, 'tonne');
  assert.equal(quotes[0].sourceUrl, result.url);

  const missingUnit = parsePriceQuotes({ ...result, description: 'Recycled concrete is about ₹1,200 in Delhi.' }, 'concrete');
  assert.equal(missingUnit.length, 0, 'a price without a unit must not be used');

  const wrongMaterial = parsePriceQuotes({ ...result, title: 'Steel market', description: 'Steel is ₹1,200 per tonne.' }, 'concrete');
  assert.equal(wrongMaterial.length, 0, 'a result without the material keyword must not be used');

  const unsafe = parsePriceQuotes({ ...result, url: 'javascript:alert(1)' }, 'concrete');
  assert.equal(unsafe.length, 0, 'non-HTTPS source URLs are rejected');

  const kilograms = parsePriceQuotes({ ...result, description: 'Recycled concrete ₹1.2 per kg.' }, 'concrete');
  assert.equal(kilograms.length, 1);
  assert.equal(kilograms[0].pricePerT, 1200);
  assert.equal(kilograms[0].converted, true);

  const range = parsePriceQuotes({ ...result, description: 'Recycled concrete ₹1,000–₹1,400 per tonne.' }, 'concrete');
  assert.deepEqual(range.map(item => item.pricePerT).sort((a, b) => a - b), [1000, 1400]);
});

test('market search is honest when no key is configured or no explicit quote exists', async () => {
  const noKey = createMarketPriceService({ apiKey: () => '' });
  const unavailable = await noKey.search({ materialType: 'concrete', location: 'Delhi' });
  assert.equal(unavailable.status, 'not_configured');
  assert.equal(unavailable.quotes.length, 0);

  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({ web: { results: [{ title: 'Concrete market', description: 'Recycled concrete news article without a price.', url: 'https://example.com/news', age: '1 day ago' }] } }),
  });
  const service = createMarketPriceService({ apiKey: () => 'test-key', fetchImpl: fakeFetch });
  const noQuotes = await service.search({ materialType: 'concrete', location: 'Delhi' });
  assert.equal(noQuotes.status, 'no_quotes');
  assert.equal(noQuotes.quotes.length, 0);
  assert.match(noQuotes.reason, /did not contain an explicit/i);
});
