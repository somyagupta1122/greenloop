import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackend } from './databaseHarness.mjs';

test('Auction Hosting and Participation: End-to-end material validation, hosting fee, publishing, participation fee and bidding', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'greenloop-auction-e2e-'));
  // Set delayMs: 60000 so mock provider doesn't auto-capture before manual session tests
  const server = createBackend({ dataDir: directory, paymentOptions: { delayMs: 60000 } });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', data, expected = 200) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-GreenLoop-Client': 'web', Cookie: cookie, Connection: 'close' },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      if (response.headers.get('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      const result = (response.headers.get('content-type') ?? '').includes('application/json')
        ? await response.json()
        : await response.text();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
      return result;
    };
  };

  const provider = client();
  const receiver = client();
  const action = (c, name, ...args) => c('/actions', 'POST', { action: name, args });

  try {
    // 1. Setup Provider & Receiver accounts
    await provider('/auth/register', 'POST', { email: 'provider-auction@example.com', password: 'password123', organization: 'Eco Demolition Co' }, 201);
    await provider('/profile', 'PATCH', { workspaces: ['provider'], activeWorkspace: 'provider', location: 'Mumbai' });

    await receiver('/auth/register', 'POST', { email: 'receiver-auction@example.com', password: 'password123', organization: 'Maharashtra Recyclers' }, 201);
    const receiverId = (await receiver('/profile', 'PATCH', { workspaces: ['receiver'], activeWorkspace: 'receiver', location: 'Mumbai' })).user.receiverId;

    // Create capacity slot for receiver
    const slotDate = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await action(receiver, 'addCapacityAction', { receiverId, date: slotDate, materialType: 'crushed-concrete', capacityT: 20 });

    // Create Project & Material (10 tonnes total)
    const project = (await action(provider, 'addProjectAction', { name: 'Metro Line 3 Deconstruction', location: 'Mumbai', status: 'active' })).result;
    const material = (await action(provider, 'addMaterialAction', {
      projectId: project.id,
      type: 'crushed-concrete',
      quantityT: 10,
      quantityRangeT: [10, 10],
      condition: 'good',
      grade: 'A',
      confidence: 1,
      pricePerT: 900,
      evidence: [],
    })).result;

    // 2. Validate Material Availability
    // Try to create an auction with 15 tonnes (exceeding total 10 tonnes)
    const startsAt = new Date(Date.now() + 1000).toISOString();
    const endsAt = new Date(Date.now() + 3600000).toISOString();
    const overRequest = await provider('/auctions', 'POST', {
      materialId: material.id,
      quantityT: 15,
      startsAt,
      endsAt,
      minimumIncrement: 100,
      reservePrice: null,
      autoPublish: false,
    }, 409);
    assert.match(overRequest.error, /exceeds uncommitted available material/i);

    // 3. Create Valid Auction with 6 tonnes (Unpublished, autoPublish: false)
    const created = await provider('/auctions', 'POST', {
      materialId: material.id,
      quantityT: 6,
      startsAt,
      endsAt,
      minimumIncrement: 100,
      reservePrice: null,
      autoPublish: false,
    }, 201);

    const auctionId = created.auction.id;
    assert.equal(created.auction.isPublished, false, 'Auction must start as unpublished');
    assert.equal(created.auction.hostingPaymentStatus, 'pending', 'Hosting payment must be pending');
    assert.ok(created.paymentAttempt, 'Hosting payment attempt must be returned');
    assert.equal(created.paymentAttempt.amountMinor, 19900, 'Hosting fee must be ₹199');
    const hostingRef = created.paymentAttempt.providerReference;

    // Second auction for same material while active auction exists should be rejected
    const duplicateAuction = await provider('/auctions', 'POST', {
      materialId: material.id,
      quantityT: 2,
      startsAt,
      endsAt,
      minimumIncrement: 100,
      reservePrice: null,
      autoPublish: false,
    }, 409);
    assert.match(duplicateAuction.error, /An active auction already exists for this material/i);

    // 4. Verify Receiver CANNOT see unpublished auction
    const receiverAuctionsBeforePublish = await receiver('/auctions');
    assert.equal(
      receiverAuctionsBeforePublish.auctions.some(a => a.id === auctionId),
      false,
      'Receiver must NOT see unpublished auction'
    );

    // 5. Test Payment Session Lookup, Cancellation and Retry
    const sessionRes = await receiver(`/payments/session/${encodeURIComponent(hostingRef)}`);
    assert.equal(sessionRes.session.amountMinor, 19900);
    assert.equal(sessionRes.session.status, 'pending');

    // Cancel the session
    const cancelRes = await provider(`/payments/session/${encodeURIComponent(hostingRef)}/cancel`, 'POST');
    assert.equal(cancelRes.session.status || cancelRes.session.paymentStatus, 'failed');

    // Provider checks auction: payment status is failed
    const auctionAfterCancel = await provider(`/auctions/${encodeURIComponent(auctionId)}`);
    assert.equal(auctionAfterCancel.auction.hostingPaymentStatus, 'failed');
    assert.equal(auctionAfterCancel.auction.isPublished, false);

    // Provider retries hosting payment
    const retried = await provider(`/auctions/${encodeURIComponent(auctionId)}/hosting-payment`, 'POST');
    assert.equal(retried.attempt.status, 'pending');
    assert.equal(retried.attempt.amountMinor, 19900);
    const newHostingRef = retried.attempt.providerReference;

    // Approve the new hosting payment session
    const approved = await provider(`/payments/session/${encodeURIComponent(newHostingRef)}/approve`, 'POST');
    assert.equal(approved.session.status || approved.session.paymentStatus, 'paid');

    // Verify auction hosting fee is now paid, BUT STILL UNPUBLISHED!
    const auctionAfterPay = await provider(`/auctions/${encodeURIComponent(auctionId)}`);
    assert.equal(auctionAfterPay.auction.hostingPaymentStatus, 'paid');
    assert.equal(auctionAfterPay.auction.isPublished, false, 'Auction must remain unpublished until "Host Auction" is clicked');

    // Receiver still cannot see it
    assert.equal((await receiver('/auctions')).auctions.some(a => a.id === auctionId), false);

    // 6. Provider clicks "Host Auction" (POST /auctions/:id/publish)
    await new Promise(r => setTimeout(r, 1100));
    const published = await provider(`/auctions/${encodeURIComponent(auctionId)}/publish`, 'POST', {});
    assert.equal(published.ok, true);
    assert.equal(published.auction.isPublished, true);
    assert.equal(published.auction.status, 'open');

    // Receiver CAN now see published auction
    const receiverAuctionsAfterPublish = await receiver('/auctions');
    assert.ok(receiverAuctionsAfterPublish.auctions.some(a => a.id === auctionId && a.status === 'open'));

    // 7. Test Free Participation Workflow (No Fee Configured)
    // Receiver inspects auction: participationFee is 0
    const receiverAuctionView = await receiver(`/auctions/${encodeURIComponent(auctionId)}`);
    assert.equal(receiverAuctionView.auction.participationFee, 0);
    assert.equal(receiverAuctionView.auction.isParticipant, false);

    // Receiver clicks "Participate in Auction"
    const joinResult = await receiver(`/auctions/${encodeURIComponent(auctionId)}/join`, 'POST', {});
    assert.equal(joinResult.joined, true);
    assert.equal(joinResult.status, 'paid');
    assert.equal(joinResult.requiresFee, false);

    // Verify receiver monetization has NO fee attempt invented
    const receiverMonetization = await receiver('/monetization/me');
    assert.equal(
      receiverMonetization.attempts.some(a => a.targetId === auctionId && a.productType === 'auction_participation'),
      false,
      'No participation fee attempt must be created when no fee is configured'
    );

    // Receiver can now bid
    const bid1 = await receiver(`/auctions/${encodeURIComponent(auctionId)}/bids`, 'POST', { amount: 600 });
    assert.equal(bid1.bid.amount, 600);

    // 8. Test Paid Participation Workflow (When Participation Fee is Configured)
    // Create second material (20 tonnes)
    const material2 = (await action(provider, 'addMaterialAction', {
      projectId: project.id,
      type: 'structural-steel',
      quantityT: 20,
      quantityRangeT: [20, 20],
      condition: 'good',
      grade: 'A',
      confidence: 1,
      pricePerT: 35000,
      evidence: [],
    })).result;

    // Provider creates auction with participationFee: 49 (₹49 entry fee)
    const starts2At = new Date(Date.now() + 500).toISOString();
    const ends2At = new Date(Date.now() + 3600000).toISOString();
    const auction2Created = await provider('/auctions', 'POST', {
      materialId: material2.id,
      quantityT: 10,
      startsAt: starts2At,
      endsAt: ends2At,
      minimumIncrement: 200,
      reservePrice: null,
      participationFee: 49,
      autoPublish: false,
    }, 201);

    const auction2Id = auction2Created.auction.id;
    assert.equal(auction2Created.auction.participationFee, 49);

    // Provider pays hosting fee and publishes auction 2
    const host2Ref = auction2Created.paymentAttempt.providerReference;
    await provider(`/payments/session/${encodeURIComponent(host2Ref)}/approve`, 'POST');
    await new Promise(r => setTimeout(r, 600));
    await provider(`/auctions/${encodeURIComponent(auction2Id)}/publish`, 'POST', {});

    // Receiver tries to bid before participating -> rejected with 402
    const unjoinedBid = await receiver(`/auctions/${encodeURIComponent(auction2Id)}/bids`, 'POST', { amount: 1000 }, 402);
    assert.match(unjoinedBid.error, /Confirm auction participation before bidding/i);

    // Receiver joins auction 2 -> requires fee
    const join2 = await receiver(`/auctions/${encodeURIComponent(auction2Id)}/join`, 'POST', {});
    assert.equal(join2.joined, false);
    assert.equal(join2.status, 'pending');
    assert.equal(join2.requiresFee, true);
    assert.equal(join2.attempt.amountMinor, 4900, 'Participation fee must be ₹49 (4900 minor)');
    const partRef = join2.attempt.providerReference;

    // Session cancellation and retry for participation
    await receiver(`/payments/session/${encodeURIComponent(partRef)}/cancel`, 'POST');
    const receiverAfterCancel = await receiver(`/auctions/${encodeURIComponent(auction2Id)}`);
    assert.equal(receiverAfterCancel.auction.participationStatus, 'failed');

    // Receiver retries participation -> gets new attempt
    const retryJoin = await receiver(`/auctions/${encodeURIComponent(auction2Id)}/join`, 'POST', {});
    assert.equal(retryJoin.attempt.status, 'pending');
    const newPartRef = retryJoin.attempt.providerReference;

    // Approve participation payment session
    const approvedPart = await receiver(`/payments/session/${encodeURIComponent(newPartRef)}/approve`, 'POST');
    assert.equal(approvedPart.session.status || approvedPart.session.paymentStatus, 'paid');

    // Receiver is now verified participant
    const receiverAfterPaid = await receiver(`/auctions/${encodeURIComponent(auction2Id)}`);
    assert.equal(receiverAfterPaid.auction.participationStatus, 'paid');
    assert.equal(receiverAfterPaid.auction.isParticipant, true);

    // Receiver can now bid on auction 2
    const bid2 = await receiver(`/auctions/${encodeURIComponent(auction2Id)}/bids`, 'POST', { amount: 1500 });
    assert.equal(bid2.bid.amount, 1500);

  } finally {
    server.close();
  }
});
