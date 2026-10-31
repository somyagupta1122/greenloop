import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { createBackend } from './databaseHarness.mjs';

const offlineMarket = {
  async search() {
    return {
      status: 'not_configured',
      query: 'test',
      retrievedAt: new Date().toISOString(),
      quotes: [],
      reason: 'No external market-price search key is configured in this test.',
    };
  },
};

test('provider intelligence: analytics, real price evidence, and assistant listing lifecycle', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-provider-intel-'));
  const server = createBackend({ dataDir: directory, marketPriceService: offlineMarket });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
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
      const result = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
      return result;
    };
  };
  const provider = client(), receiver = client(), comparable = client();
  const action = (request, name, args, expected = 200) => request('/actions', 'POST', { action: name, args }, expected);
  const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  try {
    const providerUser = (await provider('/auth/register', 'POST', { email: 'intel-provider@example.com', password: 'password123', organization: 'Intelligence Yard' }, 201)).user;
    await provider('/profile', 'PATCH', { workspaces: ['provider'], activeWorkspace: 'provider', location: 'Delhi', organization: 'Intelligence Yard' });
    const receiverUser = (await receiver('/auth/register', 'POST', { email: 'intel-receiver@example.com', password: 'password123', organization: 'Intake Yard' }, 201)).user;
    const receiverId = (await receiver('/profile', 'PATCH', { workspaces: ['receiver'], activeWorkspace: 'receiver', location: 'Delhi', organization: 'Intake Yard' })).user.receiverId;
    await comparable('/auth/register', 'POST', { email: 'intel-comparable@example.com', password: 'password123', organization: 'Other Yard' }, 201);
    await comparable('/profile', 'PATCH', { workspaces: ['provider'], activeWorkspace: 'provider', location: 'Delhi', organization: 'Other Yard' });

    const project = (await action(provider, 'addProjectAction', [{ name: 'Intelligence Site', location: 'Delhi', status: 'active' }])).result;
    const material = (await action(provider, 'addMaterialAction', [{
      projectId: project.id, type: 'concrete', quantityT: 10, quantityRangeT: [9, 11], condition: 'good', grade: 'A', confidence: 0.9,
      evidence: [], pricePerT: 1200, availableFrom: day(2), listingStatus: 'published',
    }])).result;
    const pending = (await action(provider, 'addMaterialAction', [{
      projectId: project.id, type: 'brick', quantityT: 5, quantityRangeT: [5, 5], condition: 'fair', grade: 'B', confidence: 0.7,
      evidence: [], pricePerT: 700, listingStatus: 'draft',
    }])).result;
    const comparableProject = (await action(comparable, 'addProjectAction', [{ name: 'Comparable Site', location: 'Delhi', status: 'active' }])).result;
    const comparableMaterial = (await action(comparable, 'addMaterialAction', [{
      projectId: comparableProject.id, type: 'concrete', quantityT: 8, quantityRangeT: [8, 8], condition: 'good', grade: 'A', confidence: 0.8,
      evidence: [], pricePerT: 1000, availableFrom: day(1), listingStatus: 'published',
    }])).result;
    const demand = (await action(receiver, 'addDemandAction', [{ receiverId, materialType: 'concrete', requiredT: 6, period: day(7), location: 'Delhi', budgetPerT: 1100 }])).result;
    const slot = (await action(receiver, 'addCapacityAction', [{ receiverId, date: day(3), materialType: 'concrete', capacityT: 10 }])).result;
    await action(provider, 'requestCapacityAction', [{ materialId: material.id, receiverId, slotId: slot.id, tonnesT: 4 }]);
    const booking = (await provider('/dataset')).dataset.bookings.find(item => item.materialId === material.id);
    assert.equal(booking.status, 'confirmed');
    await action(receiver, 'acceptRequestAction', [booking.id]);

    const current = (await provider('/dataset')).dataset;
    const activeBooking = current.bookings.find(item => item.materialId === material.id);
    await action(provider, 'dispatchAction', [{ bookingId: activeBooking.id }]);
    const upload = await receiver('/uploads', 'POST', {
      name: 'weighbridge.pdf',
      data: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\nProvider intelligence test ticket').toString('base64')}`,
    }, 201);
    await action(receiver, 'receiveLoadAction', [activeBooking.id, 4, [{ kind: 'weighbridge-ticket', label: 'Ticket', ref: upload.ref }]]);
    const verification = (await receiver('/dataset')).dataset.verifications.find(item => item.bookingId === activeBooking.id);
    await action(receiver, 'verifyLoadAction', [verification.id, 4, 0]);

    const analytics = (await provider('/provider/analytics')).analytics;
    assert.equal(analytics.listings.total, 2);
    assert.equal(analytics.listings.active, 1);
    assert.equal(analytics.listings.pending, 1);
    assert.equal(analytics.listings.completed, 1);
    assert.equal(analytics.demand.openDemandCount, 1);
    assert.equal(analytics.demand.remainingT, 2);
    assert.equal(analytics.performance.offers, 0);
    assert.equal(analytics.performance.confirmedReservations, 1);
    assert.equal(analytics.performance.viewsTracked, false);
    assert.equal(analytics.transactions.completedCount, 1);
    assert.equal(analytics.transactions.acceptedT, 4);
    assert.equal(analytics.transactions.totalValue, 4800);
    assert.equal(analytics.pricing.trendSufficient, false);

    const advice = (await provider('/provider/price-advice', 'POST', {
      materialType: 'concrete', quantityT: 10, grade: 'A', condition: 'good', location: 'Delhi', materialId: material.id,
    })).advice;
    assert.equal(advice.currency, 'INR');
    assert.equal(advice.unit, 'tonne');
    assert.ok(advice.range);
    assert.ok(advice.range.low <= advice.range.median && advice.range.median <= advice.range.high);
    assert.equal(advice.manualOnly, false);
    assert.ok(advice.sources.some(source => source.type === 'greenloop_listing' && source.pricePerT === 1000 && source.url));
    assert.ok(advice.sources.every(source => source.date && source.pricePerT > 0));
    assert.equal(advice.demand.openDemandCount, 1);
    assert.equal(advice.demand.medianBudgetPerT, 1100);
    assert.equal(advice.external.status, 'not_configured');
    assert.ok(advice.reasoning.length > 0);

    const unavailable = (await provider('/provider/price-advice', 'POST', {
      materialType: 'glass', quantityT: 2, grade: 'A', condition: 'good', location: 'Delhi',
    })).advice;
    assert.equal(unavailable.range, null);
    assert.equal(unavailable.manualOnly, true);
    assert.equal(unavailable.confidence, 'unavailable');

    await provider('/provider/price-advice', 'POST', {
      materialType: 'concrete', quantityT: 1, grade: 'A', condition: 'good', location: 'Delhi', materialId: comparableMaterial.id,
    }, 403);

    const first = (await provider('/provider/assistant', 'POST', {
      message: `Create a listing for 8 tonnes of Grade A concrete in good condition in Delhi, project ${project.id}, available from ${day(10)}, price 1300`,
    }));
    assert.ok(first.sessionId);
    assert.equal(first.preview.kind, 'create');
    assert.equal((await provider('/dataset')).dataset.materials.length, 2, 'preview must not persist a material');
    const confirmed = await provider('/provider/assistant', 'POST', { sessionId: first.sessionId, message: 'confirm' });
    assert.ok(confirmed.createdListing);
    const createdId = confirmed.createdListing.id;
    const created = (await provider('/dataset')).dataset.materials.find(item => item.id === createdId);
    assert.equal(created.pricePerT, 1300);
    assert.equal(created.quantityT, 8);
    assert.equal(created.type, 'concrete');

    const editDraft = await provider('/provider/assistant', 'POST', { sessionId: first.sessionId, message: `Edit ${createdId} price 1400` });
    assert.equal(editDraft.preview.kind, 'edit');
    await provider('/provider/assistant', 'POST', { sessionId: first.sessionId, message: 'confirm' });
    assert.equal((await provider('/dataset')).dataset.materials.find(item => item.id === createdId).pricePerT, 1400);

    const pause = await provider('/provider/assistant', 'POST', { sessionId: first.sessionId, message: `Pause ${createdId}` });
    assert.equal(pause.preview.kind, 'status');
    await provider('/provider/assistant', 'POST', { sessionId: first.sessionId, message: 'confirm' });
    assert.equal((await provider('/dataset')).dataset.materials.find(item => item.id === createdId).listingStatus, 'paused');

    const listings = await provider('/provider/assistant', 'POST', { sessionId: first.sessionId, message: 'Show my listings' });
    assert.ok(listings.listings.some(item => item.id === createdId));
    const session = await provider(`/provider/assistant/${first.sessionId}`);
    assert.ok(session.messages.length >= 8);
    await comparable(`/provider/assistant/${first.sessionId}`, 'GET', undefined, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
});
