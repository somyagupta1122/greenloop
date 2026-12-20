import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackend } from './databaseHarness.mjs';
import {
  calculateSmartPriceAdvice,
} from '../../shared/domain/smartPriceAdvisor.ts';
import {
  parseProviderPrompt,
  generateProviderAssistantResponse,
} from '../../shared/domain/providerAssistant.ts';
import {
  computeFullProviderAnalytics,
} from '../../shared/domain/providerAnalytics.ts';

test('Provider Dashboard Upgrade: Smart Price Advisor, Chatbot, and Provider Analytics', async (t) => {
  await t.test('1. Smart Price Advisor: Defensible benchmark pricing, quality factors, and source citations', () => {
    // A. Reclaimed Structural Steel (Grade A, good condition)
    const steelAdvice = calculateSmartPriceAdvice({
      materialType: 'steel',
      grade: 'A',
      condition: 'good',
      quantityT: 25,
      distanceKm: 30,
    });

    assert.equal(steelAdvice.isAvailable, true);
    assert.equal(steelAdvice.materialType, 'steel');
    assert.ok(steelAdvice.recommendedRange.optimalPricePerT > 0);
    assert.ok(steelAdvice.recommendedRange.minPricePerT < steelAdvice.recommendedRange.optimalPricePerT);
    assert.ok(steelAdvice.recommendedRange.optimalPricePerT <= steelAdvice.recommendedRange.maxPricePerT);

    // Verify virgin benchmark source citation is present and authoritative
    assert.ok(steelAdvice.virginBenchmark);
    assert.equal(steelAdvice.virginBenchmark.pricePerT, 62000);
    assert.ok(steelAdvice.virginBenchmark.source.includes('CPWD'));
    assert.ok(steelAdvice.sourceCitations.length >= 1);
    assert.ok(steelAdvice.sourceCitations.some((c) => c.referenceType === 'official_benchmark'));

    // Quality factor for Grade A
    assert.equal(steelAdvice.qualityFactor.grade, 'A');
    assert.ok(steelAdvice.qualityFactor.percentageOfVirgin >= 50);

    // B. Concrete Aggregate
    const concreteAdvice = calculateSmartPriceAdvice({
      materialType: 'concrete',
      grade: 'B',
      condition: 'fair',
      quantityT: 50,
      distanceKm: 15,
    });
    assert.equal(concreteAdvice.isAvailable, true);
    assert.ok(concreteAdvice.recommendedRange.optimalPricePerT > 0);
    assert.ok(concreteAdvice.virginBenchmark?.source.includes('RMCMA'));

    // C. CRITICAL POLICY: Unknown / unclassified material with no benchmark and no comps MUST NOT invent prices
    const unknownAdvice = calculateSmartPriceAdvice({
      materialType: 'unobtanium_speculative_polymer_xyz',
      grade: 'A',
      condition: 'good',
      quantityT: 10,
    });
    assert.equal(unknownAdvice.isAvailable, false);
    assert.equal(unknownAdvice.recommendedRange.optimalPricePerT, 0);
    assert.ok(unknownAdvice.unavailableReason && unknownAdvice.unavailableReason.includes('unavailable'));
    assert.ok(unknownAdvice.reasoning.some((r) => r.includes('No official CPWD') || r.includes('Zero comparable')));
  });

  await t.test('2. Provider Assistant NLP: Entity extraction, intent classification, and actionable response', () => {
    // Test A: Create Listing intent
    const p1 = parseProviderPrompt('Create a listing for 25 tonnes of Grade A structural steel at 32000 per tonne');
    assert.equal(p1.intent, 'create_listing');
    assert.equal(p1.extracted.materialType, 'steel');
    assert.equal(p1.extracted.quantityT, 25);
    assert.equal(p1.extracted.grade, 'A');
    assert.equal(p1.extracted.pricePerT, 32000);

    // Test B: Quick Publish intent
    const p2 = parseProviderPrompt('Quick publish 10t of glass for 1000 in BPIT Rohini');
    assert.equal(p2.intent, 'create_listing');
    assert.equal(p2.extracted.materialType, 'glass');
    assert.equal(p2.extracted.quantityT, 10);
    assert.equal(p2.extracted.pricePerT, 1000);
    assert.equal(p2.extracted.isQuickPublished, true);
    assert.equal(p2.extracted.allowNegotiation, false);
    assert.equal(p2.extracted.listingStatus, 'published');

    // Test C: Price Advisor intent
    const p3 = parseProviderPrompt('What price should I recommend for 15t concrete?');
    assert.equal(p3.intent, 'price_advice');
    assert.equal(p3.extracted.materialType, 'concrete');

    // Test D: Assistant Response generation
    const mockDataset = {
      projects: [{ id: 'proj-1', name: 'Metro Civic', location: 'Delhi', status: 'active' }],
      materials: [],
      receivers: [],
      slots: [],
      allocations: [],
      bookings: [],
      verifications: [],
      events: [],
      demands: [],
    };
    const response = generateProviderAssistantResponse(
      'Create listing for 30 tonnes of Grade A steel at 35000',
      mockDataset,
      { id: 'usr-1', name: 'Somya Provider' }
    );
    assert.equal(response.sender, 'assistant');
    assert.equal(response.intent, 'create_listing');
    assert.ok(response.card);
    assert.equal(response.card.type, 'listing_draft');
    assert.equal(response.card.draftData?.materialType, 'steel');
    assert.equal(response.card.draftData?.quantityT, 30);
    assert.equal(response.card.draftData?.pricePerT, 35000);
  });

  await t.test('3. End-to-end Backend integration: Listing creation, status update, and price update', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'greenloop-prov-dash-'));
    const server = createBackend({ dataDir: directory });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;

    const client = () => {
      let cookie = '';
      return async (path, method = 'GET', data, expected = 200) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json', 'X-GreenLoop-Client': 'web', Cookie: cookie },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
        const contentType = response.headers.get('content-type') || '';
        const body = contentType.includes('application/json') ? await response.json() : await response.text();
        assert.equal(response.status, expected, typeof body === 'object' ? JSON.stringify(body) : body);
        return body;
      };
    };

    const provider = client();
    const action = (request, name, ...args) => request('/actions', 'POST', { action: name, args });

    try {
      await provider('/auth/register', 'POST', { email: 'provider-dash@example.com', password: 'password123' }, 201);
      await provider('/profile', 'PATCH', { workspaces: ['provider', 'receiver'], activeWorkspace: 'provider' });

      // Add Project
      const project = (await action(provider, 'addProjectAction', {
        name: 'Aerocity Terminal 3',
        location: 'Aerocity, New Delhi',
        status: 'active',
      })).result;
      assert.ok(project.id);

      // Add Material Listing via addMaterialAction (as invoked by the Smart Assistant)
      const material = (await action(provider, 'addMaterialAction', {
        projectId: project.id,
        name: 'Grade A Reclaimed Steel Beams',
        type: 'steel',
        quantityT: 40,
        quantityRangeT: [36, 44],
        condition: 'good',
        grade: 'A',
        confidence: 0.95,
        pricePerT: 34000,
        listingStatus: 'draft',
        allowNegotiation: true,
      })).result;
      assert.ok(material.id);
      assert.equal(material.pricePerT, 34000);
      assert.equal(material.listingStatus, 'draft');

      // Update Price via updateMaterialAction (as invoked by Smart Price Advisor)
      const updated = (await action(provider, 'updateMaterialAction', material.id, {
        type: material.type,
        quantityT: material.quantityT,
        condition: material.condition,
        grade: material.grade,
        surveyNotes: 'Updated via Smart Price Advisor recommendation',
        pricePerT: 33500,
        availableFrom: null,
      })).result;
      assert.ok(updated);

      // Publish Listing via setMaterialListingStatusAction
      const published = (await action(provider, 'setMaterialListingStatusAction', material.id, 'published')).result;
      assert.equal(published, true);

      // Query live dataset to verify persistence
      const snapshot = (await provider('/dataset', 'GET')).dataset;
      const persistedMat = snapshot.materials.find((m) => m.id === material.id);
      assert.equal(persistedMat.pricePerT, 33500);
      assert.equal(persistedMat.listingStatus, 'published');
    } finally {
      await new Promise((resolve) => server.close(resolve));
      rmSync(directory, { recursive: true, force: true });
    }
  });

  await t.test('4. Provider Analytics: Direct calculation from live database records', () => {
    const mockDataset = {
      projects: [{ id: 'proj-1', name: 'Metro Civic', location: 'Rohini, Delhi', status: 'active' }],
      materials: [
        {
          id: 'mat-1',
          projectId: 'proj-1',
          name: 'Grade A Rebar',
          type: 'steel',
          quantityT: 50,
          quantityRangeT: [45, 55],
          condition: 'good',
          grade: 'A',
          pricePerT: 32000,
          listingStatus: 'published',
          status: 'surveyed',
          confidence: 1,
          evidence: [],
          surveyedAt: '2026-10-01T00:00:00Z',
        },
        {
          id: 'mat-2',
          projectId: 'proj-1',
          name: 'Crushed Concrete',
          type: 'concrete',
          quantityT: 100,
          quantityRangeT: [90, 110],
          condition: 'good',
          grade: 'B',
          pricePerT: 2200,
          listingStatus: 'published',
          status: 'allocated',
          confidence: 1,
          evidence: [],
          surveyedAt: '2026-10-01T00:00:00Z',
        },
      ],
      bookings: [
        {
          id: 'book-1',
          materialId: 'mat-2',
          receiverId: 'rec-1',
          slotId: 'slot-1',
          tonnesT: 40,
          status: 'confirmed',
          createdAt: '2026-10-05T00:00:00Z',
          confirmedAt: '2026-10-05T00:00:00Z',
        },
      ],
      verifications: [
        {
          id: 'ver-1',
          bookingId: 'book-1',
          loadRef: 'WT-001',
          materialId: 'mat-2',
          receiverId: 'rec-1',
          plannedT: 40,
          actualT: 40,
          acceptedT: 38,
          rejectedT: 2,
          status: 'verified',
          verifiedAt: '2026-10-10T12:00:00Z',
          evidence: [],
        },
      ],
      demands: [
        {
          id: 'dem-1',
          receiverId: 'rec-1',
          materialType: 'steel',
          requiredT: 30,
          period: '2026-11-01',
          location: 'Rohini, Delhi',
          budgetPerT: 33000,
          status: 'OPEN',
        },
      ],
      receivers: [],
      slots: [],
      allocations: [],
      events: [],
    };

    const analytics = computeFullProviderAnalytics(mockDataset);

    // 1. Listings performance
    assert.equal(analytics.listings.totalMaterials, 2);
    assert.equal(analytics.listings.publishedCount, 2);
    assert.equal(analytics.listings.totalSurveyedTonnes, 150);
    assert.equal(analytics.listings.committedTonnes, 40);
    assert.equal(analytics.listings.availableSurplusTonnes, 110);
    assert.equal(analytics.listings.inventoryTurnoverPercent, 27); // 40 / 150 ~ 27%
    assert.ok(analytics.listings.totalEstimatedAssetValueINR > 0);

    // 2. Demand insights & opportunity matching
    assert.equal(analytics.demand.totalActiveDemands, 1);
    assert.equal(analytics.demand.totalDemandedTonnes, 30);
    assert.equal(analytics.demand.averageBuyerBudgetPerT, 33000);
    assert.equal(analytics.demand.opportunities.length, 1);
    assert.equal(analytics.demand.opportunities[0].materialType, 'steel');
    assert.equal(analytics.demand.opportunities[0].coveragePercent, 100); // 50t available vs 30t needed

    // 3. Pricing insights
    assert.equal(analytics.pricing.length, 2);
    const steelPricing = analytics.pricing.find((p) => p.materialType === 'steel');
    assert.ok(steelPricing);
    assert.equal(steelPricing.virginBenchmarkPerT, 62000);
    assert.ok(steelPricing.discountVsVirginPercent && steelPricing.discountVsVirginPercent >= 45);
    assert.equal(steelPricing.competitiveness, 'HIGHLY_COMPETITIVE');

    // 4. Completed transaction settlement
    assert.equal(analytics.settlement.verifiedDeliveriesCount, 1);
    assert.equal(analytics.settlement.totalVerifiedTonnes, 38);
    assert.equal(analytics.settlement.totalRejectedTonnes, 2);
    assert.equal(analytics.settlement.totalSettledRevenueINR, 38 * 2200);
  });
});
