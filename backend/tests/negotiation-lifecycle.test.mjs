import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";

test("complete B2B negotiation lifecycle: offer creation, messaging, counter-offer, bilateral approval & checkout", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-negotiation-lifecycle-"));
  const server = createBackend({ dataDir: directory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;

  try {
    const client = () => {
      let cookie = "";
      return async (path, method = "GET", data, expected = 200) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-GreenLoop-Client": "web",
            Cookie: cookie,
            Connection: "close",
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
    const receiver = client();
    const thirdParty = client();
    const action = (request, name, args) => request("/actions", "POST", { action: name, args });
    const deliveryDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

    // 1. Setup Provider & Receiver accounts
    await provider("/auth/register", "POST", { email: "provider-corp@example.com", password: "password123" }, 201);
    await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider", location: "Pune, Maharashtra" });

    await receiver("/auth/register", "POST", { email: "receiver-procurement@example.com", password: "password123" }, 201);
    await receiver("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Mumbai, Maharashtra" });

    await thirdParty("/auth/register", "POST", { email: "unauthorized-user@example.com", password: "password123" }, 201);
    await thirdParty("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver" });

    // 2. Provider creates an OPEN_TO_NEGOTIATION listing (isQuickPublished: false, allowNegotiation: true)
    const project = (await action(provider, "addProjectAction", [{
      name: "Circular Plastics Yard",
      location: "Pune, Maharashtra",
      status: "active",
    }])).result;

    const material = (await action(provider, "addMaterialAction", [{
      projectId: project.id,
      type: "plastic",
      name: "Recycled HDPE Flakes",
      quantityT: 100,
      quantityRangeT: [100, 100],
      pricePerT: 45000,
      condition: "good",
      grade: "A",
      confidence: 1,
      listingStatus: "published",
      allowNegotiation: true,
    }])).result;

    // 3. Receiver selects "Make an Offer": 50 tonnes @ ₹42,000 / tonne with message
    const offerResult = await receiver(`/passports/${encodeURIComponent(material.id)}/offers`, "POST", {
      quantityT: 50,
      pricePerT: 42000,
      destination: "Construction Site · Pune",
      deliveryDate,
      message: "We are interested in 50 tonnes. Can you provide your best price including transport to Pune?",
    }, 201);

    assert.ok(offerResult.offer?.id, "Offer ID generated");
    assert.equal(offerResult.version.version, 1);
    assert.equal(offerResult.version.proposedBy, "receiver");
    assert.equal(offerResult.version.quantityT, 50);
    assert.equal(offerResult.version.pricePerT, 42000);
    assert.ok(offerResult.version.buyerApprovedAt, "Receiver approval recorded at creation");
    assert.equal(offerResult.version.providerApprovedAt, null, "Provider has not approved yet");

    const offerId = offerResult.offer.id;

    // 4. Retrieve offer details: Verify messages and version history
    const detail1 = await receiver(`/offers/${encodeURIComponent(offerId)}`);
    assert.equal(detail1.versions.length, 1);
    assert.equal(detail1.messages.length, 1);
    assert.equal(detail1.messages[0].body, "We are interested in 50 tonnes. Can you provide your best price including transport to Pune?");
    assert.equal(detail1.messages[0].senderRole, "receiver");

    // 5. Provider sends a chat message in the negotiation thread
    const chatReply = await provider(`/offers/${encodeURIComponent(offerId)}/messages`, "POST", {
      body: "We can do ₹45,000 / Tonne. This includes loading and basic transport to Pune.",
    }, 201);
    assert.ok(chatReply.id);
    assert.equal(chatReply.senderRole, "provider");

    // 6. Provider submits Counter-Offer (v2): 50 tonnes @ ₹43,000 / tonne
    const counterResult = await provider(`/offers/${encodeURIComponent(offerId)}`, "PATCH", {
      quantityT: 50,
      pricePerT: 43000,
      message: "We can proceed at ₹43,000 per tonne. Please confirm.",
    });

    assert.equal(counterResult.version.version, 2);
    assert.equal(counterResult.version.proposedBy, "provider");
    assert.equal(counterResult.version.pricePerT, 43000);
    assert.equal(counterResult.version.quantityT, 50);
    assert.ok(counterResult.version.providerApprovedAt, "Provider approval recorded for v2");
    assert.equal(counterResult.version.buyerApprovedAt, null, "Buyer has not approved v2 yet");

    // Check that v1 was marked as superseded
    const detail2 = await receiver(`/offers/${encodeURIComponent(offerId)}`);
    assert.equal(detail2.versions.length, 2);
    const v1 = detail2.versions.find((v) => v.version === 1);
    const v2 = detail2.versions.find((v) => v.version === 2);
    assert.equal(v1.status, "superseded");
    assert.equal(v2.status, "pending");
    assert.equal(detail2.offer.status, "pending");

    // 7. Security: Unauthorized third party cannot view or approve
    await thirdParty(`/offers/${encodeURIComponent(offerId)}`, "GET", undefined, 403);
    await thirdParty(`/offers/${encodeURIComponent(offerId)}/accept`, "POST", { version: 2 }, 403);

    // 8. Security: Checkout is blocked before bilateral approval
    await receiver(`/offers/${encodeURIComponent(offerId)}/checkout`, "POST", {}, 409);

    // 9. Receiver accepts provider's counter-offer v2 (Bilateral Approval!)
    const acceptResult = await receiver(`/offers/${encodeURIComponent(offerId)}/accept`, "POST", { version: 2 });
    assert.equal(acceptResult.offer.status, "accepted");
    assert.equal(acceptResult.version.status, "approved");
    assert.equal(acceptResult.offer.agreedPricePerT, 43000);

    // 10. Receiver proceeds to checkout with delivery & payment preferences
    const checkoutResult = await receiver(`/offers/${encodeURIComponent(offerId)}/checkout`, "POST", {
      destination: "Plot 42, Hinjewadi Industrial Zone, Pune",
      deliveryDate,
      deliveryMode: "pickup",
      paymentMethod: "upi",
      instructions: "Gate passes cleared. Delivery between 8 AM - 4 PM.",
    }, 201);

    assert.ok(checkoutResult.deal?.bookingId || checkoutResult.booking?.id, "Booking created upon checkout");
    const bookingId = checkoutResult.booking?.id || checkoutResult.deal?.bookingId;

    // 11. Verify booking purchase type is NEGOTIATED_ORDER
    const data = await receiver("/dataset");
    const bookings = data.dataset?.bookings || data.bookings || [];
    const bookingDetail = bookings.find((b) => b.id === bookingId);
    assert.ok(bookingDetail, "Booking exists in dataset");
    assert.equal(bookingDetail.status, "confirmed");
    assert.equal(bookingDetail.materialId, material.id);
    assert.equal(bookingDetail.tonnesT, 50);
    assert.equal(bookingDetail.purchaseType, "NEGOTIATED_ORDER");
    assert.equal(bookingDetail.agreedPricePerT, 43000);
    assert.equal(bookingDetail.tonnesT * bookingDetail.agreedPricePerT, 50 * 43000);

    // 12. Idempotency: Repeating checkout returns the existing deal and booking without duplicating
    const idempotentResult = await receiver(`/offers/${encodeURIComponent(offerId)}/checkout`, "POST", {}, 201);
    assert.equal(idempotentResult.deal.bookingId, bookingId);
  } catch (err) {
    console.error("TEST FAILED WITH ERROR:", err);
    throw err;
  } finally {
    server.close();
  }
});
