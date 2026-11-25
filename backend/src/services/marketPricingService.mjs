import { computePricing } from "../../../shared/domain/materialPassportEngine.ts";
import { requireThat } from "../validation.mjs";
import { createMarketPriceService } from "./market-price.service.mjs";
import { fetchGeminiMarketPriceIntelligence } from "../controllers/ai.controller.mjs";

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
};

function providerWorkspace(user) {
  requireThat(user?.id, "Please sign in to continue.", 401);
  requireThat(
    Array.isArray(user.workspaces) &&
      user.workspaces.includes("provider") &&
      user.activeWorkspace === "provider",
    "Switch to your provider workspace to view passport pricing.",
    403,
  );
}

function normalizeQuotes(marketData) {
  if (!Array.isArray(marketData?.quotes)) return [];
  return marketData.quotes.flatMap((quote) => {
    let url;
    try {
      url = new URL(quote.sourceUrl);
    } catch {
      return [];
    }
    if (
      url.protocol !== "https:" ||
      typeof quote.pricePerT !== "number" ||
      !Number.isFinite(quote.pricePerT) ||
      quote.pricePerT <= 0
    ) return [];
    return [{
      amount: quote.pricePerT,
      source: quote.sourceTitle || url.hostname,
      url: url.href,
      timestamp: quote.publishedAt || null,
    }];
  });
}

export function createMarketPricingService({
  datasetModel,
  marketPriceService = createMarketPriceService(),
  getFieldProvenance = async () => null,
  now = () => new Date().toISOString(),
}) {
  function materialWithLocation(material) {
    const project = datasetModel.load().projects.find((item) => item.id === material.projectId);
    return { ...material, location: project?.location || null };
  }

  async function price(passport, location = passport.location || null) {
    const pricingTimestamp = now();
    const deterministic = computePricing({ ...passport, location, pricingTimestamp });

    // 1. Try Gemini + Tavily real mandi pricing intelligence
    try {
      const aiPricing = await fetchGeminiMarketPriceIntelligence({
        material: passport.name || passport.type || "steel",
        category: passport.type || "steel",
        section: passport.specifications?.["Section type"] || passport.specifications?.["Section / Profile"] || passport.specifications?.["timberProfile"] || passport.specifications?.["glassType"],
        condition: passport.condition,
        grade: passport.grade,
        quantityT: passport.quantityT || 10,
        location: location || "Delhi-NCR",
      });

      if (aiPricing && aiPricing.marketBenchmark && aiPricing.aiSuggestedPrice) {
        return {
          ...deterministic,
          marketBenchmark: {
            ...deterministic.marketBenchmark,
            ...aiPricing.marketBenchmark,
            amount: aiPricing.marketBenchmark.amount || aiPricing.marketBenchmark.median || deterministic.marketBenchmark.amount,
            source: aiPricing.marketBenchmark.source || "North India Live Scrap Mandi Feed",
            confidence: aiPricing.marketBenchmark.confidence || 0.9,
            location: location || aiPricing.marketBenchmark.location,
            timestamp: pricingTimestamp,
            status: "external_quotes",
          },
          aiSuggestedPrice: {
            ...deterministic.aiSuggestedPrice,
            ...aiPricing.aiSuggestedPrice,
            amount: aiPricing.aiSuggestedPrice.amount || deterministic.aiSuggestedPrice.amount,
            rationale: aiPricing.aiSuggestedPrice.rationale || deterministic.aiSuggestedPrice.rationale,
            confidence: aiPricing.aiSuggestedPrice.confidence || 0.88,
            source: aiPricing.aiSuggestedPrice.source || "GreenLoop Circular Market Intelligence",
          },
          marketData: {
            status: "ok",
            query: `${passport.name || passport.type} in ${location || 'Delhi-NCR'}`,
            retrievedAt: pricingTimestamp,
            reason: aiPricing.aiSuggestedPrice?.rationale || aiPricing.marketData?.reason || "Live market rates retrieved from regional secondary trade indices.",
          },
        };
      }
    } catch (err) {
      console.warn("Gemini + Tavily market pricing lookup failed:", err?.message || err);
    }

    let marketData;
    try {
      marketData = await marketPriceService.search({
        materialType: String(passport.type || passport.name || "steel").toLowerCase(),
        location: location || "",
      });
    } catch (error) {
      console.error("External market-price lookup failed.", error);
      marketData = {
        status: "unavailable",
        retrievedAt: pricingTimestamp,
        quotes: [],
        reason: "External market data is unavailable.",
      };
    }

    const quotes = normalizeQuotes(marketData);
    const result = {
      ...deterministic,
      marketData: {
        status: marketData?.status || "unavailable",
        query: marketData?.query || null,
        retrievedAt: marketData?.retrievedAt || pricingTimestamp,
        reason: marketData?.reason || null,
      },
    };

    if (quotes.length) {
      result.marketBenchmark = {
        amount: median(quotes.map((quote) => quote.amount)),
        unit: "INR/tonne",
        source: "Brave Search-indexed public market listings; citations provided",
        confidence: Math.min(0.6, 0.3 + quotes.length * 0.05),
        location,
        timestamp: marketData.retrievedAt || pricingTimestamp,
        status: "external_quotes",
        quotes,
      };
    }
    return result;
  }

  return {
    async getPassportPricing({ passportId, user }) {
      providerWorkspace(user);
      const ownerId = datasetModel.ownerId(passportId);
      requireThat(ownerId, "Passport not found.", 404);
      requireThat(ownerId === user.id, "You do not have permission to view this passport pricing.", 403);
      const material = datasetModel.load().materials.find(
        (item) => item.id === passportId && !item.archivedAt,
      );
      requireThat(material, "Passport not found.", 404);
      const located = materialWithLocation(material);
      const priceProvenance = await getFieldProvenance(passportId, "pricePerT");
      return price({
        ...located,
        fieldProvenance: {
          ...located.fieldProvenance,
          ...(priceProvenance ? { pricePerT: priceProvenance } : {}),
        },
      }, located.location);
    },

    async previewPassportPricing({ passport, location, user }) {
      providerWorkspace(user);
      requireThat(passport && typeof passport === "object" && !Array.isArray(passport), "Passport details are required.");
      const providerPrice = passport.pricePerT;
      requireThat(
        providerPrice === undefined ||
          providerPrice === null ||
          typeof providerPrice === "number" && Number.isFinite(providerPrice) && providerPrice >= 0,
        "Provider price must be a non-negative number.",
      );
      const resolvedLocation = typeof location === "string" && location.trim()
        ? location.trim().slice(0, 250)
        : null;
      return price(passport, resolvedLocation);
    },
  };
}
