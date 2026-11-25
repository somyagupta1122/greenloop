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

export function createMarketPriceService({
  fetchImpl = fetch,
  braveKey = () => process.env.BRAVE_SEARCH_API_KEY,
  tavilyKey = () => process.env.TAVILY_API_KEY,
  now = Date.now,
} = {}) {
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

      const activeTavilyKey = tavilyKey();
      const activeBraveKey = braveKey();

      if (!activeTavilyKey && !activeBraveKey) {
        return { status: 'not_configured', query, retrievedAt, quotes: [], reason: 'No external market-price search key is configured. GreenLoop will use only verified internal listing and demand records.' };
      }

      let results = [];

      // 1. Prefer Tavily if configured
      if (activeTavilyKey) {
        try {
          const tavilyRes = await fetchImpl('https://api.tavily.com/search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              api_key: activeTavilyKey,
              query: `${query} wholesale scrap mandi rate`,
              search_depth: 'basic',
              max_results: 5,
            }),
            signal: AbortSignal.timeout(8000),
          });
          if (tavilyRes.ok) {
            const data = await tavilyRes.json();
            if (Array.isArray(data.results)) {
              results = data.results.map((r) => ({
                title: r.title || '',
                description: r.content || '',
                url: r.url || '',
              }));
            }
          }
        } catch (err) {
          console.warn('Tavily search lookup failed, trying fallback:', err?.message || err);
        }
      }

      // 2. Fall back to Brave Search if Tavily didn't yield results and Brave is configured
      if (results.length === 0 && activeBraveKey) {
        try {
          const response = await fetchImpl(`https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: '10', freshness: 'py' })}`, {
            headers: { Accept: 'application/json', 'X-Subscription-Token': activeBraveKey },
            signal: AbortSignal.timeout(8000),
          });
          if (response.ok) {
            const body = await response.json().catch(() => ({}));
            results = Array.isArray(body?.web?.results) ? body.web.results.slice(0, 10) : [];
          }
        } catch (err) {
          console.warn('Brave search lookup failed:', err?.message || err);
        }
      }

      const quotes = results.flatMap((result) => parsePriceQuotes(result, materialType));
      const unique = [...new Map(quotes.map((quote) => [`${quote.sourceUrl}|${quote.originalPrice}|${quote.originalUnit}`, quote])).values()];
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
