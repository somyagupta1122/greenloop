import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createBackend } from '../src/app.mjs';
import { createBackend as createTestBackend } from './databaseHarness.mjs';
import { createMockPaymentProvider } from '../src/services/payment-provider.mock.mjs';

test('dispatch is independent of payment and late payment still settles verified deliveries', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-dispatch-payment-'));
  const mock = createMockPaymentProvider({ delayMs: 5 });
  const scheduled = [];
  const server = createTestBackend({ dataDir: directory, paymentProvider: {
    ...mock,
    schedulePaymentResult(intent, deliver) { scheduled.push({ intent, deliver }); },
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', data, expected = 200) => {
      const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-GreenLoop-Client': 'web', Cookie: cookie }, body: data === undefined ? undefined : JSON.stringify(data) });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body)); return body;
    };
  };
  const provider = client(), receiver = client();
  const action = (request, name, ...args) => request('/actions', 'POST', { action: name, args });
  let eventId = 0;
  const deliverPayment = async (entry, type) => {
    const event = { ...entry.intent, eventId: `dispatch-test-${++eventId}`, providerName: 'mock', type, occurredAt: new Date().toISOString() };
    await entry.deliver(event, mock.signWebhook(event));
  };
  try {
    await provider('/auth/register', 'POST', { email: 'dispatch-provider@example.com', password: 'password123' }, 201);
    await provider('/profile', 'PATCH', { workspaces: ['provider'] });
    await receiver('/auth/register', 'POST', { email: 'dispatch-receiver@example.com', password: 'password123' }, 201);
    const receiverId = (await receiver('/profile', 'PATCH', { workspaces: ['receiver'] })).user.receiverId;
    const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const slot = (await action(receiver, 'addCapacityAction', { receiverId, date, materialType: 'concrete', capacityT: 20 })).result;
    const project = (await action(provider, 'addProjectAction', { name: 'Dispatch site', location: 'Delhi', status: 'active' })).result;
    for (const status of ['none', 'pending', 'failed', 'paid']) {
      const material = (await action(provider, 'addMaterialAction', { projectId: project.id, type: 'concrete', quantityT: 2, quantityRangeT: [2, 2], condition: 'good', grade: 'A', confidence: 1, pricePerT: 1000, evidence: [] })).result;
      const reserved = await action(provider, 'requestCapacityAction', { materialId: material.id, receiverId, slotId: slot.id, tonnesT: 2 });
      const booking = reserved.dataset.bookings.find(item => item.materialId === material.id);
      const dispatch = { action: 'dispatchAction', args: [{ bookingId: booking.id }] };
      await provider('/actions', 'POST', dispatch, 409);
      await action(receiver, 'acceptRequestAction', booking.id);
      await action(provider, 'updateDeliveryAction', booking.id, 'ready');
      await provider('/actions', 'POST', dispatch, 409);
      await action(provider, 'updateDeliveryAction', booking.id, 'picked-up');
      let entry;
      if (status !== 'none') {
        await action(receiver, 'createPaymentAttemptAction', { bookingId: booking.id });
        entry = scheduled.at(-1);
        if (status === 'failed') await deliverPayment(entry, 'payment.failed');
        if (status === 'paid') await deliverPayment(entry, 'payment.captured');
      }
      await receiver('/actions', 'POST', dispatch, 403);
      await action(provider, 'dispatchAction', { bookingId: booking.id });
      const dispatched = (await provider('/dataset')).dataset;
      assert.ok(dispatched.bookings.find(item => item.id === booking.id).loadRef, status);
      assert.equal(dispatched.payments.find(item => item.bookingId === booking.id)?.paymentStatus, status === 'none' ? undefined : status);
      await provider('/actions', 'POST', dispatch, 409);
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=';
      const ticket = await receiver('/uploads', 'POST', { name: 'ticket.png', data: png }, 201);
      await action(receiver, 'receiveLoadAction', booking.id, 2, [{ kind: 'weighbridge-ticket', label: 'Ticket', ref: ticket.ref }]);
      const verification = (await receiver('/dataset')).dataset.verifications.find(item => item.bookingId === booking.id);
      await action(receiver, 'verifyLoadAction', verification.id, 1.5, 0.5, 'Rejected portion');
      if (status === 'none' || status === 'failed') {
        // A new payment or retry must remain available after dispatch and verification.
        await provider('/actions', 'POST', { action: 'createPaymentAttemptAction', args: [{ bookingId: booking.id }] }, 403);
        await action(receiver, 'createPaymentAttemptAction', { bookingId: booking.id });
        entry = scheduled.at(-1);
      }
      if (status !== 'paid') await deliverPayment(entry, 'payment.captured');
      let payment;
      for (let attempt = 0; attempt < 100; attempt++) {
        payment = (await receiver('/dataset')).dataset.payments.find(item => item.bookingId === booking.id);
        if (payment.payoutStatus === 'settled' && payment.refundStatus === 'refunded') break;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(payment.payoutStatus, 'settled', status);
      assert.equal(payment.refundStatus, 'refunded', status);
      assert.equal(payment.acceptedValueMinor, 150000);
      assert.equal(payment.refundAmountMinor, 50000);
      assert.equal(payment.payoutAmountMinor, 142500);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('auction award lets the winning receiver propose destination and slot before bilateral booking approval', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-auction-terms-'));
  const server = createBackend({ dataDir: directory, paymentProvider: createMockPaymentProvider({ delayMs: 250 }) });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', data, expected = 200) => {
      const response = await fetch(`${base}/api${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-GreenLoop-Client': 'web', Cookie: cookie }, body: data === undefined ? undefined : JSON.stringify(data) });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      const body = await response.json(); assert.equal(response.status, expected, JSON.stringify(body)); return body;
    };
  };
  const provider = client(), receiver = client();
  const action = (request, name, ...args) => request('/actions', 'POST', { action: name, args });
  const waitFor = async (read, predicate) => {
    for (let count = 0; count < 100; count++) { const value = await read(); if (predicate(value)) return value; await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.fail('Timed out waiting for mock payment verification.');
  };
  try {
    await provider('/auth/register', 'POST', { email: 'auction-provider@example.com', password: 'password123', organization: 'Auction Provider' }, 201);
    await provider('/profile', 'PATCH', { workspaces: ['provider'], activeWorkspace: 'provider' });
    const project = (await action(provider, 'addProjectAction', { name: 'Auction site', location: 'Pune', status: 'active' })).result;
    const material = (await action(provider, 'addMaterialAction', { projectId: project.id, type: 'concrete', quantityT: 10, quantityRangeT: [10, 10], condition: 'good', grade: 'A', confidence: 1, pricePerT: 800, evidence: [] })).result;
    await receiver('/auth/register', 'POST', { email: 'auction-receiver@example.com', password: 'password123', organization: 'Receiver Yard' }, 201);
    const receiverId = (await receiver('/profile', 'PATCH', { workspaces: ['receiver'], activeWorkspace: 'receiver', location: 'Pune' })).user.receiverId;
    const slotDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const slot = (await action(receiver, 'addCapacityAction', { receiverId, date: slotDate, materialType: 'concrete', capacityT: 10 })).result;
    const startsAt = new Date(Date.now() + 1500).toISOString();
    const endsAt = new Date(Date.now() + 300000).toISOString();
    const created = await provider('/auctions', 'POST', { materialId: material.id, quantityT: 5, startsAt, endsAt, minimumIncrement: 100, reservePrice: null, participationFee: 49 }, 201);
    const auctionId = created.auction.id;
    await waitFor(() => provider('/monetization/me'), value => value.attempts.some(item => item.targetId === auctionId && item.status === 'paid'));
    await waitFor(() => receiver('/auctions'), value => value.auctions.some(item => item.id === auctionId && item.status === 'open'));
    await receiver(`/auctions/${auctionId}/join`, 'POST', {});
    await waitFor(() => receiver('/monetization/me'), value => value.attempts.some(item => item.productType === 'auction_participation' && item.targetId === auctionId && item.status === 'paid'));
    const bid = await receiver(`/auctions/${auctionId}/bids`, 'POST', { amount: 500 });
    assert.equal(bid.bid.amount, 500);
    const db = new DatabaseSync(join(directory, 'greenloop.sqlite'));
    try { db.prepare('UPDATE auctions SET ends_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), auctionId); } finally { db.close(); }
    const awarded = (await receiver('/auctions')).auctions.find(item => item.id === auctionId);
    assert.equal(awarded.status, 'awarded');
    const offer = (await receiver('/dataset')).dataset.offers.find(item => item.auctionId === auctionId);
    assert.ok(offer);
    const proposed = (await action(receiver, 'proposeFinalTermsAction', offer.id, { quantityT: 4, pricePerT: 500, destination: 'Pune Receiver Yard, Gate 3', slotId: slot.id })).result;
    assert.equal(proposed.destination, 'Pune Receiver Yard, Gate 3');
    assert.equal((await receiver('/dataset')).dataset.bookings.some(item => item.offerId === offer.id), false);
    const confirmation = await action(provider, 'approveFinalTermsAction', offer.id, proposed.id);
    assert.equal(confirmation.result.status, 'confirmed', JSON.stringify(confirmation.result));
    const finalDataset = (await receiver('/dataset')).dataset;
    const booking = finalDataset.bookings.find(item => item.offerId === offer.id);
    assert.equal(booking.agreementVersionId, proposed.id);
    assert.equal(finalDataset.negotiations.find(item => item.offerId === offer.id).proposals.at(-1).destination, 'Pune Receiver Yard, Gate 3');
    assert.equal((await provider(`/auctions/${auctionId}`)).auction.status, 'completed');
    const sponsorable = (await action(provider, 'addMaterialAction', { projectId: project.id, type: 'brick', quantityT: 2, quantityRangeT: [2, 2], condition: 'good', grade: 'B', confidence: 1, evidence: [] })).result;
    await provider('/monetization/sponsorship', 'POST', { materialId: sponsorable.id, days: 7 }, 201);
    await action(provider, 'deleteMaterialAction', sponsorable.id);
    const refundRequired = await waitFor(() => provider('/monetization/me'), value => value.attempts.some(item => item.productType === 'sponsored_listing' && item.targetId?.startsWith(`${sponsorable.id}:`) && item.status === 'refunded'));
    assert.ok(refundRequired.attempts.some(item => item.productType === 'sponsored_listing' && item.targetId?.startsWith(`${sponsorable.id}:`) && ['refund_pending', 'refunded'].includes(item.status)));
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('material passport uploaded photos are accessible to receivers and dual-workspace users', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-photo-access-'));
  const server = createTestBackend({ dataDir: directory });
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
      const contentType = response.headers.get('content-type') || '';
      const body = contentType.includes('application/json') ? await response.json() : await response.text();
      assert.equal(response.status, expected, typeof body === 'object' ? JSON.stringify(body) : body);
      return body;
    };
  };
  const provider = client(), receiver = client(), outsider = client();
  const action = (request, name, ...args) => request('/actions', 'POST', { action: name, args });
  const samplePng = `data:image/png;base64,${Buffer.from([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,31,21,196,137,0,0,0,10,73,68,65,84,120,156,99,0,1,0,0,5,0,1,13,10,45,180,0,0,0,0,73,69,78,68,174,66,96,130]).toString('base64')}`;

  try {
    await provider('/auth/register', 'POST', { email: 'photo-provider@example.com', password: 'password123', organization: 'Steel Mill' }, 201);
    await provider('/profile', 'PATCH', { workspaces: ['provider'], activeWorkspace: 'provider' });

    await receiver('/auth/register', 'POST', { email: 'photo-receiver@example.com', password: 'password123', organization: 'Contractor Yard' }, 201);
    await receiver('/profile', 'PATCH', { workspaces: ['receiver'], activeWorkspace: 'receiver', location: 'Delhi' });

    await outsider('/auth/register', 'POST', { email: 'photo-outsider@example.com', password: 'password123' }, 201);
    await outsider('/profile', 'PATCH', { workspaces: ['provider'], activeWorkspace: 'provider' });

    // 1. Provider uploads passport photo
    const photoUpload = await provider('/uploads', 'POST', { name: 'steel-rebar.png', data: samplePng }, 201);
    assert.ok(photoUpload.ref);

    // 2. Private unattached upload cannot be accessed by receiver
    await receiver(photoUpload.ref.replace('/api', ''), 'GET', undefined, 403);

    // 3. Provider attaches photo to a material passport
    const project = (await action(provider, 'addProjectAction', { name: 'BPIT Site', location: 'Rohini, Delhi', status: 'active' })).result;
    const material = (await action(provider, 'addMaterialAction', {
      projectId: project.id,
      type: 'steel',
      quantityT: 10,
      quantityRangeT: [10, 10],
      condition: 'good',
      grade: 'A',
      confidence: 1,
      listingStatus: 'published',
      evidence: [{ kind: 'site-photo', label: 'steel-rebar.png', ref: photoUpload.ref }],
    })).result;
    assert.equal(material.evidence[0].ref, photoUpload.ref);

    // 4. Receiver can now fetch the published material's photo with 200 OK
    const receiverPhoto = await receiver(photoUpload.ref.replace('/api', ''), 'GET');
    assert.ok(receiverPhoto);

    // 5. User currently in provider workspace can also fetch the active catalog passport photo
    const outsiderPhoto = await outsider(photoUpload.ref.replace('/api', ''), 'GET');
    assert.ok(outsiderPhoto);

    // 6. Non-existent upload returns 404
    await receiver('/uploads/00000000-0000-0000-0000-000000000000', 'GET', undefined, 404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('commercial offer proposal succeeds with robust participant role, destination trimming, and versioning', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-proposal-terms-'));
  const server = createTestBackend({ dataDir: directory });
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
      const contentType = response.headers.get('content-type') || '';
      const body = contentType.includes('application/json') ? await response.json() : await response.text();
      assert.equal(response.status, expected, typeof body === 'object' ? JSON.stringify(body) : body);
      return body;
    };
  };
  const provider = client(), receiver = client();
  const action = (request, name, ...args) => request('/actions', 'POST', { action: name, args });
  try {
    await provider('/auth/register', 'POST', { email: 'terms-provider@example.com', password: 'password123' }, 201);
    await provider('/profile', 'PATCH', { workspaces: ['provider', 'receiver'], activeWorkspace: 'provider' });

    await receiver('/auth/register', 'POST', { email: 'terms-receiver@example.com', password: 'password123' }, 201);
    await receiver('/profile', 'PATCH', { workspaces: ['receiver', 'provider'], activeWorkspace: 'receiver', location: 'Rohini, Delhi' });

    const project = (await action(provider, 'addProjectAction', { name: 'Metro Civic', location: 'Rohini, Delhi', status: 'active' })).result;
    const material = (await action(provider, 'addMaterialAction', {
      projectId: project.id,
      type: 'steel',
      quantityT: 20,
      quantityRangeT: [20, 20],
      condition: 'good',
      grade: 'A',
      confidence: 1,
      pricePerT: 4900,
      listingStatus: 'published',
    })).result;

    const demand = (await action(receiver, 'addDemandAction', {
      materialType: 'steel',
      requiredT: 10,
      period: '2026-11-20',
      location: 'Rohini, Delhi',
      targetMaterialId: material.id,
    })).result;

    const offer = (await action(provider, 'addOfferAction', {
      demandId: demand.id,
      passportId: material.id,
      offeredQuantityT: 10,
      pricePerT: 4900,
    })).result;

    // Receiver proposes final terms with case-insensitive destination
    const propRes = (await action(receiver, 'proposeFinalTermsAction', offer.id, {
      quantityT: 10,
      pricePerT: 4851,
      destination: '  rohini, delhi  ',
      slotId: 'unscheduled',
    })).result;

    assert.equal(propRes.version, 1);
    assert.equal(propRes.pricePerT, 4851);
    assert.equal(propRes.proposedBy, 'receiver');

    // Provider counter-proposes with new price and destination
    const counterRes = (await action(provider, 'proposeFinalTermsAction', offer.id, {
      quantityT: 10,
      pricePerT: 4900,
      destination: 'Rohini, Delhi',
      slotId: 'unscheduled',
    })).result;

    assert.equal(counterRes.version, 2);
    assert.equal(counterRes.pricePerT, 4900);
    assert.equal(counterRes.proposedBy, 'provider');
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Quick publish creates non-negotiable fixed-terms offer that rejects counter-proposals and allows direct acceptance', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-quick-publish-'));
  const server = createTestBackend({ dataDir: directory });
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
      const contentType = response.headers.get('content-type') || '';
      const body = contentType.includes('application/json') ? await response.json() : await response.text();
      assert.equal(response.status, expected, typeof body === 'object' ? JSON.stringify(body) : body);
      return body;
    };
  };
  const provider = client(), receiver = client();
  const action = (request, name, ...args) => request('/actions', 'POST', { action: name, args });

  try {

    await provider('/auth/register', 'POST', { email: 'qp-provider@example.com', password: 'password123' }, 201);
    await provider('/profile', 'PATCH', { workspaces: ['provider', 'receiver'], activeWorkspace: 'provider' });

    await receiver('/auth/register', 'POST', { email: 'qp-receiver@example.com', password: 'password123' }, 201);
    await receiver('/profile', 'PATCH', { workspaces: ['receiver', 'provider'], activeWorkspace: 'receiver', location: 'BPIT Rohini, Delhi' });

    const project = (await action(provider, 'addProjectAction', { name: 'Metro Civic', location: 'BPIT Rohini, Delhi', status: 'active' })).result;

    // Quick published material: allowNegotiation: false, isQuickPublished: true
    const material = (await action(provider, 'addMaterialAction', {
      projectId: project.id,
      type: 'glass',
      quantityT: 10,
      quantityRangeT: [10, 10],
      condition: 'good',
      grade: 'A',
      confidence: 1,
      pricePerT: 1000,
      listingStatus: 'published',
      allowNegotiation: false,
      isQuickPublished: true,
    })).result;

    const demand = (await action(receiver, 'addDemandAction', {
      materialType: 'glass',
      requiredT: 10,
      period: '2026-11-20',
      location: 'BPIT Rohini, Delhi',
      targetMaterialId: material.id,
    })).result;

    // Provider adds offer
    const offer = (await action(provider, 'addOfferAction', {
      demandId: demand.id,
      passportId: material.id,
      offeredQuantityT: 10,
      pricePerT: 1000,
    })).result;

    // Dataset query should return negotiation with fixed proposal version 1 automatically initialized
    const receiverData = (await receiver('/dataset', 'GET')).dataset;
    const nego = receiverData.negotiations.find(n => n.offerId === offer.id);
    assert.ok(nego, 'Negotiation should exist');
    assert.equal(nego.proposals.length, 1);
    assert.equal(nego.proposals[0].pricePerT, 1000);
    assert.equal(nego.proposals[0].proposedBy, 'provider');
    assert.ok(nego.proposals[0].providerApprovedAt, 'Provider should have approved initial fixed terms');

    // Attempting to negotiate/counter-propose MUST be rejected with 409
    await receiver('/actions', 'POST', {
      action: 'proposeFinalTermsAction',
      args: [offer.id, { quantityT: 10, pricePerT: 900, destination: 'BPIT Rohini, Delhi', slotId: 'unscheduled' }],
    }, 409);

    // Receiver directly approves the fixed terms offer
    const approvalRes = (await action(receiver, 'approveFinalTermsAction', offer.id, nego.proposals[0].id)).result;
    assert.ok(approvalRes, 'Approval should succeed');
    assert.equal(approvalRes.status, 'holding');

    // Offer status in dataset should be accepted
    const updatedData = (await receiver('/dataset', 'GET')).dataset;
    const updatedOffer = updatedData.offers.find(o => o.id === offer.id);
    assert.equal(updatedOffer.status, 'accepted');
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    rmSync(directory, { recursive: true, force: true });
  }
});



