import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computePricing } from "../../shared/domain/materialPassportEngine.ts";
import { createMarketPricingService } from "../src/services/marketPricingService.mjs";
import { createBackend } from "./databaseHarness.mjs";

const user = { id: "provider-1", workspaces: ["provider"], activeWorkspace: "provider" };

test("computePricing labels deterministic values as estimates and keeps provider pricing separate", () => {
  const pricing = computePricing({
    type: "steel",
    quantityT: 4,
    condition: "good",
    grade: "A",
    pricePerT: 47000,
    location: "Delhi",
    pricingTimestamp: "2026-11-01T10:00:00.000Z",
  });

  assert.equal(pricing.marketBenchmark.status, "fallback_estimate");
  assert.match(pricing.marketBenchmark.source, /not live market data/i);
  assert.equal(pricing.aiSuggestedPrice.status, "fallback_estimate");
  assert.equal(pricing.providerPrice.status, "provider_set");
  assert.equal(pricing.providerPrice.amount, 47000);
  assert.equal(pricing.marketBenchmark.amount, 38500);
  assert.equal(pricing.providerPrice.location, "Delhi");
  assert.equal(pricing.providerPrice.timestamp, "2026-11-01T10:00:00.000Z");
});

test("market pricing uses cited external quotes when available", async () => {
  const service = createMarketPricingService({
    datasetModel: { load: () => ({ projects: [], materials: [] }) },
    marketPriceService: {
      async search() {
        return {
          status: "ok",
          retrievedAt: "2026-11-01T10:00:00.000Z",
          quotes: [
            { pricePerT: 44000, sourceTitle: "Market listing A", sourceUrl: "https://example.com/a" },
            { pricePerT: 46000, sourceTitle: "Market listing B", sourceUrl: "https://example.com/b" },
          ],
        };
      },
    },
  });

  const pricing = await service.previewPassportPricing({
    passport: { type: "steel", pricePerT: 52000 },
    location: "Delhi",
    user,
  });
  assert.equal(pricing.marketBenchmark.amount, 45000);
  assert.equal(pricing.marketBenchmark.status, "external_quotes");
  assert.equal(pricing.marketBenchmark.quotes.length, 2);
  assert.equal(pricing.aiSuggestedPrice.status, "fallback_estimate");
  assert.equal(pricing.providerPrice.amount, 52000);
  assert.equal(pricing.marketBenchmark.location, "Delhi");
});

test("market data failures produce a clearly labeled deterministic fallback", async () => {
  const service = createMarketPricingService({
    datasetModel: { load: () => ({ projects: [], materials: [] }) },
    marketPriceService: {
      async search() {
        return {
          status: "unavailable",
          retrievedAt: "2026-11-01T10:00:00.000Z",
          quotes: [],
          reason: "Search service is unavailable.",
        };
      },
    },
  });
  const pricing = await service.previewPassportPricing({
    passport: { type: "concrete" },
    user,
  });

  assert.equal(pricing.marketData.status, "unavailable");
  assert.equal(pricing.marketBenchmark.status, "fallback_estimate");
  assert.match(pricing.marketBenchmark.source, /not live market data/i);
  assert.equal(pricing.marketData.reason, "Search service is unavailable.");
});

test("passport pricing API returns cited benchmark and preserves provider overrides", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-market-pricing-"));
  const server = createBackend({
    dataDir: directory,
    marketPriceService: {
      async search() {
        return {
          status: "ok",
          query: "steel prices Delhi",
          retrievedAt: "2026-11-01T10:00:00.000Z",
          quotes: [
            { pricePerT: 44000, sourceTitle: "Listing A", sourceUrl: "https://example.com/a" },
            { pricePerT: 46000, sourceTitle: "Listing B", sourceUrl: "https://example.com/b" },
          ],
        };
      },
    },
  });
  let base;
  const listen = async () => {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}/api`;
  };
  const client = () => {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200) => {
      const response = await fetch(`${base}${path}`, {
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
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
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
    email: "market-pricing@example.com",
    password: "password123",
    organization: "Pricing Yard",
  }, 201);
  await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider" });
  const project = (await provider("/actions", "POST", {
    action: "addProjectAction",
    args: [{ name: "Pricing Site", location: "Delhi", status: "active" }],
  })).result;
  const passport = (await provider("/passport", "POST", {
    passport: {
      projectId: project.id,
      type: "steel",
      quantityT: 10,
      quantityRangeT: [9, 11],
      condition: "good",
      grade: "A",
      confidence: 0.9,
      evidence: [],
      pricePerT: 51000,
    },
    providerAnswers: { pricePerT: 51000 },
  }, 201)).passport;

  const before = await provider(`/passport/${passport.id}/pricing`);
  assert.equal(before.marketBenchmark.amount, 45000);
  assert.equal(before.marketBenchmark.status, "external_quotes");
  assert.equal(before.providerPrice.amount, 51000);
  assert.equal(before.providerPrice.source, "provider");
  assert.equal(before.providerPrice.confidence, 1);
  assert.ok(before.providerPrice.timestamp);

  await provider(`/passport/${passport.id}`, "PATCH", {
    passport: { pricePerT: 53000 },
    providerAnswers: { pricePerT: 53000 },
  });
  const after = await provider(`/passport/${passport.id}/pricing`);
  assert.equal(after.providerPrice.amount, 53000);
  assert.equal(after.marketBenchmark.amount, before.marketBenchmark.amount);
  assert.equal(after.aiSuggestedPrice.amount, before.aiSuggestedPrice.amount);

  const preview = await provider("/passport/pricing", "POST", {
    location: "Delhi",
    passport: { type: "steel", pricePerT: 55000 },
  });
  assert.equal(preview.marketBenchmark.amount, 45000);
  assert.equal(preview.providerPrice.amount, 55000);
});
