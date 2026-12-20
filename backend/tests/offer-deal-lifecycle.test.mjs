import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockPaymentProvider } from "../src/services/payment-provider.mock.mjs";
import { createBackend } from "./databaseHarness.mjs";

test("offer revisions, expiry, mutual approval, deal amendments, inventory, and verified payment webhooks", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-deal-lifecycle-"));
  let clock = new Date();
  const webhookSecret = "phase5-test-webhook-secret";
  const server = createBackend({
    dataDir: directory,
    now: () => clock,
    paymentOptions: { secret: webhookSecret, delayMs: 60_000 },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const provider = createMockPaymentProvider({ secret: webhookSecret, delayMs: 60_000 });

  const client = () => {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200, headers = {}) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-GreenLoop-Client": "web",
          Cookie: cookie,
          Connection: "close",
          ...headers,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      const result = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(result)}`);
      return result;
    };
  };

  const providerClient = client();
  const buyerClient = client();
  const outsiderClient = client();
  const action = (clientRequest, name, args) => clientRequest("/actions", "POST", { action: name, args });
  const futureDate = (days = 10) => new Date(clock.getTime() + days * 86_400_000).toISOString().slice(0, 10);

  try {
    await providerClient("/auth/register", "POST", { email: "phase5-provider@example.com", password: "password123" }, 201);
    await providerClient("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider" });
    await buyerClient("/auth/register", "POST", { email: "phase5-buyer@example.com", password: "password123" }, 201);
    await buyerClient("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });
    await outsiderClient("/auth/register", "POST", { email: "phase5-outsider@example.com", password: "password123" }, 201);
    await outsiderClient("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver" });

    const project = (await action(providerClient, "addProjectAction", [{
      name: "Phase 5 site",
      location: "Delhi",
      status: "active",
    }])).result;
    const material = (await action(providerClient, "addMaterialAction", [{
      projectId: project.id,
      type: "brick",
      quantityT: 20,
      quantityRangeT: [20, 20],
      condition: "good",
      grade: "A",
      confidence: 1,
      listingStatus: "published",
    }])).result;
    const demand = (await action(buyerClient, "addDemandAction", [{
      materialType: "brick",
      requiredT: 15,
      period: futureDate(),
      location: "Delhi",
    }])).result;

    const firstOffer = await providerClient("/offers", "POST", {
      passportId: material.id,
      demandId: demand.id,
      quantityT: 5,
      pricePerT: 100,
      expiresAt: new Date(clock.getTime() + 60_000).toISOString(),
    }, 201);
    assert.equal(firstOffer.version.version, 1);
    assert.ok(firstOffer.version.providerApprovedAt);

    const secondOffer = await providerClient("/offers", "POST", {
      passportId: material.id,
      demandId: demand.id,
      quantityT: 4,
      pricePerT: 95,
    }, 201);
    assert.notEqual(secondOffer.offer.id, firstOffer.offer.id, "multiple simultaneous offers must be supported");
    const rejected = await buyerClient(`/offers/${secondOffer.offer.id}/reject`, "POST", {});
    assert.equal(rejected.version.status, "rejected");

    await outsiderClient(`/offers/${firstOffer.offer.id}/accept`, "POST", { version: 1 }, 403);
    const counter = await buyerClient(`/offers/${firstOffer.offer.id}`, "PATCH", {
      quantityT: 8,
      pricePerT: 120,
    });
    assert.equal(counter.version.version, 2);
    assert.ok(counter.version.buyerApprovedAt);
    assert.equal(counter.deal, undefined, "a counter-offer alone cannot finalize a deal");
    await providerClient(`/offers/${firstOffer.offer.id}/accept`, "POST", { version: 1 }, 409);

    const providerApproval = await providerClient(`/offers/${firstOffer.offer.id}/accept`, "POST", { version: 2 });
    assert.equal(providerApproval.deal, null, "agreement must not create an order before the buyer starts checkout");
    const finalized = await buyerClient(`/offers/${firstOffer.offer.id}/checkout`, "POST", {}, 201);
    assert.equal(finalized.deal.status, "awaiting_payment", "the receiver checkout creates the deal after exact-version approval");
    assert.equal(finalized.deal.paymentStatus, "awaiting");
    assert.equal(finalized.deal.quantityT, 8);
    const fetched = await providerClient(`/deals/${finalized.deal.id}`);
    assert.equal(fetched.deal.offerId, firstOffer.offer.id);
    assert.equal(fetched.booking.agreedPricePerT, 120);
    await buyerClient(`/offers/${firstOffer.offer.id}/accept`, "POST", { version: 2 }, 409);

    const amendment = await providerClient(`/deals/${finalized.deal.id}/amendments`, "POST", {
      quantityT: 10,
      pricePerT: 130,
    }, 201);
    await buyerClient(`/deals/${finalized.deal.id}/amendments/${amendment.id}/approve`, "POST", { version: amendment.version + 1 }, 409);
    const beforeAmendmentApproval = await buyerClient(`/deals/${finalized.deal.id}`);
    assert.equal(beforeAmendmentApproval.deal.quantityT, 8, "a proposed amendment is not applied before both approvals");
    const approvedAmendment = await buyerClient(`/deals/${finalized.deal.id}/amendments/${amendment.id}/approve`, "POST", { version: amendment.version });
    assert.equal(approvedAmendment.deal.quantityT, 10);
    assert.equal(approvedAmendment.deal.pricePerT, 130);

    const unavailableEscrow = await buyerClient(`/deals/${finalized.deal.id}/payment`, "POST", {
      method: "upi",
      simulateOutcome: "manual",
    }, 201);
    assert.equal(unavailableEscrow.escrow, false);
    assert.equal(unavailableEscrow.deal.paymentStatus, "pending");
    const failedEvent = {
      eventId: "phase5-payment-failed",
      type: "payment.failed",
      providerReference: unavailableEscrow.payment.providerReference,
      amountMinor: unavailableEscrow.payment.amountMinor,
      providerName: "mock",
      occurredAt: clock.toISOString(),
    };
    const failedSignature = provider.signWebhook(failedEvent);
    await buyerClient("/payments/mock/webhook", "POST", failedEvent, 200, { "X-Mock-Provider-Signature": failedSignature });
    const afterFailure = await buyerClient(`/deals/${finalized.deal.id}`);
    assert.equal(afterFailure.deal.status, "awaiting_payment");
    assert.equal(afterFailure.deal.paymentStatus, "failed");

    const retry = await buyerClient(`/deals/${finalized.deal.id}/payment`, "POST", {
      method: "upi",
      simulateOutcome: "manual",
    }, 201);
    const capturedEvent = {
      eventId: "phase5-payment-captured",
      type: "payment.captured",
      providerReference: retry.payment.providerReference,
      amountMinor: retry.payment.amountMinor,
      providerName: "mock",
      occurredAt: clock.toISOString(),
    };
    const capturedSignature = provider.signWebhook(capturedEvent);
    const paymentSuccess = await buyerClient("/payments/mock/webhook", "POST", capturedEvent, 200, {
      "X-Mock-Provider-Signature": capturedSignature,
    });
    assert.equal(paymentSuccess.processed, true);
    const afterPayment = await providerClient(`/deals/${finalized.deal.id}`);
    assert.equal(afterPayment.deal.status, "readyForDispatch");
    assert.equal(afterPayment.deal.paymentStatus, "paid");
    const duplicate = await buyerClient("/payments/mock/webhook", "POST", capturedEvent, 200, {
      "X-Mock-Provider-Signature": capturedSignature,
    });
    assert.equal(duplicate.duplicate, true);

    const reservedForDeal = await buyerClient("/reservations", "POST", {
      passportId: material.id,
      quantityT: 2,
      idempotencyKey: "phase5-reservation-for-deal",
    }, 201);
    const reservedOffer = await providerClient("/offers", "POST", {
      passportId: material.id,
      demandId: demand.id,
      quantityT: 2,
      pricePerT: 90,
    }, 201);
    const reservedCounter = await buyerClient(`/offers/${reservedOffer.offer.id}`, "PATCH", {
      quantityT: 2,
      pricePerT: 90,
      reservationId: reservedForDeal.reservation.id,
      expiresAt: reservedForDeal.reservation.expiresAt,
    });
    const reservedDeal = await providerClient(`/offers/${reservedOffer.offer.id}/accept`, "POST", { version: reservedCounter.version.version });
    assert.equal(reservedDeal.deal, null);
    const finalizedReservedDeal = await buyerClient(`/offers/${reservedOffer.offer.id}/checkout`, "POST", {}, 201);
    assert.equal(finalizedReservedDeal.deal.status, "awaiting_payment");
    const consumedReservation = await providerClient("/offers", "POST", {
      passportId: material.id,
      demandId: demand.id,
      quantityT: 2,
      pricePerT: 90,
    }, 201);
    await buyerClient(`/offers/${consumedReservation.offer.id}`, "PATCH", {
      quantityT: 2,
      pricePerT: 90,
      reservationId: reservedForDeal.reservation.id,
      expiresAt: new Date(clock.getTime() + 60_000).toISOString(),
    }, 409);

    const reservationForExpiry = await buyerClient("/reservations", "POST", {
      passportId: material.id,
      quantityT: 1,
      idempotencyKey: "phase5-reservation-for-expiry",
    }, 201);
    const linkedExpiring = await providerClient("/offers", "POST", {
      passportId: material.id,
      demandId: demand.id,
      quantityT: 1,
      pricePerT: 85,
    }, 201);
    await buyerClient(`/offers/${linkedExpiring.offer.id}`, "PATCH", {
      quantityT: 1,
      pricePerT: 85,
      reservationId: reservationForExpiry.reservation.id,
      expiresAt: new Date(clock.getTime() + 30_000).toISOString(),
    });
    const expiring = await providerClient("/offers", "POST", {
      passportId: material.id,
      demandId: demand.id,
      quantityT: 1,
      pricePerT: 85,
      expiresAt: new Date(clock.getTime() + 30_000).toISOString(),
    }, 201);
    const expiryJob = server.startOfferExpiryJob({ intervalMs: 60_000, logger: { info() {}, error() {} } });
    clock = new Date(clock.getTime() + 31_000);
    const expired = await expiryJob.run();
    expiryJob.stop();
    assert.equal(expired.offersExpired, 2);
    const expiredAccept = await buyerClient(`/offers/${expiring.offer.id}/accept`, "POST", { version: 1 }, 409);
    assert.equal(expiredAccept.error, "This offer is no longer open.");
    const stockAfterExpiry = (await buyerClient("/dataset")).dataset.materials.find((item) => item.id === material.id);
    assert.equal(stockAfterExpiry.available_qty, 8);
    assert.equal(stockAfterExpiry.reserved_qty, 10);

    if (process.env.GREENLOOP_TEST_POSTGRES !== "embedded") {
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(join(directory, "greenloop.sqlite"));
      try {
        for (const table of ["offer_versions", "deals", "deal_amendments"]) {
          assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table));
        }
        assert.equal(db.prepare("SELECT COUNT(*) AS count FROM offer_versions WHERE offer_id=?").get(firstOffer.offer.id).count, 2);
        const stock = db.prepare("SELECT available_qty, reserved_qty, sold_qty, total_qty FROM material_passports WHERE id=?").get(material.id);
        assert.equal(stock.total_qty, stock.available_qty + stock.reserved_qty + stock.sold_qty);
        assert.equal(stock.reserved_qty, 10);
      } finally {
        db.close();
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
