const LABELS = {
  concrete: 'recycled concrete aggregate',
  brick: 'reclaimed bricks',
  steel: 'recycled structural steel',
  timber: 'reclaimed timber',
  plasterboard: 'recycled plasterboard',
  glass: 'recycled glass',
};

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function numeric(value) {
  const parsed = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function normalizeQuote(price, unit) {
  const normalizedUnit = String(unit).toLowerCase();
  if (['t', 'ton', 'tonne', 'tonnes', 'tons', 'metric tonne'].includes(normalizedUnit)) {
    return { pricePerT: Math.round(price), originalUnit: 'tonne' };
  }
  if (normalizedUnit === 'kg') {
    return { pricePerT: Math.round(price * 1000), originalUnit: 'kg', converted: true };
  }
  return null;
}

/**
 * Extract only prices that are explicitly written in a search result with a
 * currency and a supported weight unit. Nothing is inferred from prose.
 */
export function parsePriceQuotes(result, materialType) {
  const title = typeof result?.title === 'string' ? result.title : '';
  const description = typeof result?.description === 'string' ? result.description : '';
  const text = `${title} ${description}`.replace(/\s+/g, ' ').trim();
  const url = safeHttpsUrl(result?.url);
  if (!text || !url) return [];

  const label = LABELS[materialType] ?? String(materialType).replace(/[-_]+/g, ' ');
  const token = label.split(' ').filter(part => part.length > 3).at(-1) ?? label;
  if (!new RegExp(escapeRegex(token), 'i').test(text)) return [];

  const quotes = [];
  const rangePattern = /(?:₹|INR|Rs\.?)\s*([\d][\d,]*(?:\.\d+)?)\s*(?:-|–|to)\s*(?:₹|INR|Rs\.?)?\s*([\d][\d,]*(?:\.\d+)?)\s*(?:\/|per\s*)?(tonnes?|tons?|t|kg)\b/gi;
  const singlePattern = /(?:₹|INR|Rs\.?)\s*([\d][\d,]*(?:\.\d+)?)\s*(?:\/|per\s*)?(tonnes?|tons?|t|kg)\b/gi;
  const claimed = new Set();
  for (const match of text.matchAll(rangePattern)) {
    for (const raw of [match[1], match[2]]) {
      const price = numeric(raw);
      const normalized = price && normalizeQuote(price, match[3]);
      if (!price || !normalized) continue;
      const key = `${url}|${price}|${normalized.originalUnit}`;
      if (claimed.has(key)) continue;
      claimed.add(key);
      quotes.push({ ...normalized, originalPrice: price, sourceUrl: url, sourceTitle: title || url, excerpt: text.slice(0, 320), dateBasis: result.page_age || result.age ? 'published' : 'retrieved', ...(result.page_age ? { publishedAt: result.page_age } : {}), ...(result.age ? { age: result.age } : {}) });
    }
  }
  for (const match of text.matchAll(singlePattern)) {
    const price = numeric(match[1]);
    const normalized = price && normalizeQuote(price, match[2]);
    if (!price || !normalized) continue;
    const key = `${url}|${price}|${normalized.originalUnit}`;
    if (claimed.has(key)) continue;
    claimed.add(key);
    quotes.push({ ...normalized, originalPrice: price, sourceUrl: url, sourceTitle: title || url, excerpt: text.slice(0, 320), dateBasis: result.page_age || result.age ? 'published' : 'retrieved', ...(result.page_age ? { publishedAt: result.page_age } : {}), ...(result.age ? { age: result.age } : {}) });
  }
  return quotes;
}

export function createMarketPriceService({ fetchImpl = fetch, apiKey = () => process.env.BRAVE_SEARCH_API_KEY, now = Date.now } = {}) {
  const cache = new Map();
  const ttlMs = 10 * 60 * 1000;

  return {
    async search({ materialType, location }) {
      const label = LABELS[materialType] ?? String(materialType);
      const locationText = String(location ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const query = `${label} price per tonne ${locationText ? `${locationText} ` : ''}India`;
      const key = `${materialType}|${locationText}`.toLowerCase();
      const cached = cache.get(key);
      if (cached && cached.expiresAt > now()) return cached.value;
      const retrievedAt = new Date(now()).toISOString();
      if (!apiKey()) {
        return { status: 'not_configured', query, retrievedAt, quotes: [], reason: 'No external market-price search key is configured. GreenLoop will use only verified internal listing and demand records.' };
      }
      let response;
      try {
        response = await fetchImpl(`https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: '10', freshness: 'py' })}`, {
          headers: { Accept: 'application/json', 'X-Subscription-Token': apiKey() },
          signal: AbortSignal.timeout(12000),
        });
      } catch (error) {
        return { status: 'unavailable', query, retrievedAt, quotes: [], reason: error?.name === 'TimeoutError' ? 'The external market search timed out.' : 'The external market search could not be reached.' };
      }
      if (!response.ok) {
        return { status: 'unavailable', query, retrievedAt, quotes: [], reason: response.status === 429 ? 'External market search rate limit reached.' : 'The external market search returned an error.' };
      }
      let body;
      try { body = await response.json(); } catch { return { status: 'invalid', query, retrievedAt, quotes: [], reason: 'The external market search returned an unreadable response.' }; }
      const results = Array.isArray(body?.web?.results) ? body.web.results.slice(0, 10) : [];
      const quotes = results.flatMap(result => parsePriceQuotes(result, materialType));
      const unique = [...new Map(quotes.map(quote => [`${quote.sourceUrl}|${quote.originalPrice}|${quote.originalUnit}`, quote])).values()];
      const value = {
        status: unique.length ? 'ok' : 'no_quotes',
        query,
        retrievedAt,
        quotes: unique,
        resultCount: results.length,
        ...(unique.length ? {} : { reason: 'Public search results did not contain an explicit currency-and-unit price for this material, so no external price was inferred.' }),
      };
      cache.set(key, { expiresAt: now() + ttlMs, value });
      return value;
    },
  };
}
