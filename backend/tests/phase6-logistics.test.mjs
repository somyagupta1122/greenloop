import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createMockPaymentProvider } from "../src/services/payment-provider.mock.mjs";
import { createPickupTokenService } from "../src/services/pickupTokenService.mjs";
import { createBackend } from "./databaseHarness.mjs";

const TOKEN_SECRET = "phase-six-pickup-token-test-secret-32-bytes-minimum";
const PAYMENT_SECRET = "phase-six-payment-webhook-secret";

test("pickup JWTs validate signature and expiry", () => {
  let now = new Date("2026-11-01T10:00:00.000Z");
  const service = createPickupTokenService({ secret: TOKEN_SECRET, now: () => now, expiresInSeconds: 30 });
  const issued = service.issue({ bookingId: "BK-TEST", dealId: "DL-TEST", materialId: "MP-TEST", quantityT: 3 });
  const claims = service.verify(issued.token);
  assert.equal(claims.bookingId, "BK-TEST");
  assert.equal(claims.dealId, "DL-TEST");
  assert.equal(claims.quantityT, 3);
  assert.equal(issued.expiresAt, new Date(now.getTime() + 30_000).toISOString());
  assert.throws(() => service.verify(`${issued.token.slice(0, -1)}x`), { status: 401 });
  now = new Date(now.getTime() + 30_000);
  assert.throws(() => service.verify(issued.token), { status: 401 });
});

test("passport to negotiation to paid deal creates an order with a one-time signed pickup token", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-phase6-logistics-"));
  let now = new Date("2026-11-01T10:00:00.000Z");
  const server = createBackend({
    dataDir: directory,
    now: () => now,
    pickupTokenSecret: TOKEN_SECRET,
    paymentOptions: { secret: PAYMENT_SECRET, delayMs: 60_000 },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const paymentProvider = createMockPaymentProvider({ secret: PAYMENT_SECRET, delayMs: 60_000 });

  const client = () => {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200, headers = {}) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-GreenLoop-Client": "web",
          ...(cookie ? { Cookie: cookie } : {}),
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
  const provider = client();
  const buyer = client();
  const outsider = client();
  const action = (request, name, args) => request("/actions", "POST", { action: name, args });

  try {
    await provider("/auth/register", "POST", { email: "logistics-provider@example.com", password: "password123" }, 201);
    await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider" });
    await buyer("/auth/register", "POST", { email: "logistics-buyer@example.com", password: "password123" }, 201);
    await buyer("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });
    await outsider("/auth/register", "POST", { email: "logistics-outsider@example.com", password: "password123" }, 201);
    await outsider("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver" });

    const project = (await action(provider, "addProjectAction", [{
      name: "Pickup site",
      location: "Delhi",
      status: "active",
    }])).result;
    const passportResult = await provider("/passport", "POST", {
      passport: {
        projectId: project.id,
        type: "concrete",
        quantityT: 6,
        quantityRangeT: [6, 6],
        condition: "good",
        grade: "A",
        confidence: 1,
        pricePerT: 500,
        evidence: [],
      },
      providerAnswers: { grade: "A", surveyNotes: "Provider-confirmed material" },
    }, 201);
    const passport = passportResult.passport;
    const demand = (await action(buyer, "addDemandAction", [{
      materialType: "concrete",
      requiredT: 3,
      period: new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10),
      location: "Delhi",
    }])).result;
    const offer = await provider("/offers", "POST", {
      passportId: passport.id,
      demandId: demand.id,
      quantityT: 3,
      pricePerT: 500,
    }, 201);
    const approved = await buyer(`/offers/${offer.offer.id}/accept`, "POST", { version: 1 });
    assert.equal(approved.offer.status, "accepted");
    assert.equal(approved.deal, null, "mutual approval must not create an order before receiver checkout");
    const finalized = await buyer(`/offers/${offer.offer.id}/checkout`, "POST", {}, 201);
    assert.equal(finalized.deal.status, "awaiting_payment");

    const orderId = finalized.deal.bookingId;
    const unpaidOrder = await buyer(`/orders/${orderId}`);
    assert.ok(unpaidOrder.order.transportRequestId.startsWith("TR-"));
    assert.equal(unpaidOrder.order.pickupToken, undefined, "unpaid deals must not receive pickup credentials");
    await outsider(`/orders/${orderId}`, "GET", undefined, 403);
    const transportRequest = await provider(`/orders/${orderId}/transport-request`, "POST", {}, 201);
    assert.equal(transportRequest.transportRequestId, unpaidOrder.order.transportRequestId, "transport requests are idempotent");

    const payment = await buyer(`/deals/${finalized.deal.id}/payment`, "POST", {
      method: "upi",
      simulateOutcome: "manual",
    }, 201);
    const event = {
      eventId: "phase6-logistics-payment",
      type: "payment.captured",
      providerReference: payment.payment.providerReference,
      amountMinor: payment.payment.amountMinor,
      providerName: "mock",
      occurredAt: now.toISOString(),
    };
    const webhook = await buyer("/payments/mock/webhook", "POST", event, 200, {
      "X-Mock-Provider-Signature": paymentProvider.signWebhook(event),
    });
    assert.equal(webhook.processed, true);

    const paidOrder = await provider(`/orders/${orderId}`);
    assert.equal(paidOrder.deal.status, "readyForDispatch");
    assert.equal(paidOrder.deal.paymentStatus, "paid");
    const pickupToken = paidOrder.order.pickupToken;
    assert.equal(typeof pickupToken, "string");
    const pickupClaims = createPickupTokenService({ secret: TOKEN_SECRET, now: () => now }).verify(pickupToken);
    assert.equal(pickupClaims.bookingId, orderId);
    assert.equal(pickupClaims.dealId, finalized.deal.id);
    assert.equal(pickupClaims.materialId, passport.id);
    assert.equal(paidOrder.order.pickupTokenExpiresAt, new Date(pickupClaims.exp * 1000).toISOString());

    const trip = await fetch(`${base}/driver/${encodeURIComponent(pickupToken)}`);
    assert.equal(trip.status, 200);
    assert.equal((await trip.json()).trip.bookingId, orderId);

    const badToken = `${pickupToken.slice(0, -1)}x`;
    await buyer("/driver/pickup/verify", "POST", { pickupToken: badToken }, 401);
    const confirmed = await buyer("/driver/pickup/verify", "POST", { pickupToken });
    assert.equal(confirmed.confirmed, true);
    assert.equal(confirmed.bookingId, orderId);
    await provider("/driver/pickup/verify", "POST", { pickupToken }, 409);
    const afterPickup = await buyer(`/orders/${orderId}`);
    assert.equal(afterPickup.order.pickupConfirmedAt, confirmed.pickupConfirmedAt);

    if (process.env.GREENLOOP_TEST_POSTGRES !== "embedded") {
      const database = new DatabaseSync(join(directory, "greenloop.sqlite"));
      try {
        const row = database.prepare("SELECT * FROM order_logistics WHERE booking_id=?").get(orderId);
        assert.equal(row.transport_request_id, unpaidOrder.order.transportRequestId);
        assert.equal(row.pickup_token, pickupToken);
        assert.equal(row.pickup_confirmed_at, confirmed.pickupConfirmedAt);
        assert.equal(database.prepare("SELECT version FROM schema_migrations WHERE version=4").get().version, 4);
      } finally {
        database.close();
      }
    }

    now = new Date(now.getTime() + 8 * 86_400_000);
    await buyer("/driver/pickup/verify", "POST", { pickupToken }, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
