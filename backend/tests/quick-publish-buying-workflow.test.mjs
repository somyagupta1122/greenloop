import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";

test("GREENLOOP: Complete Quick Publish Buying & Checkout Workflow", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-qp-workflow-"));
  const server = createBackend({ dataDir: directory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${server.address().port}/api`;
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
      if (response.headers.get("set-cookie")) {
        cookie = response.headers.get("set-cookie").split(";")[0];
      }
      const body = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(body)}`);
      return body;
    };
  };

  const provider = client();
  const receiver = client();
  const action = (request, name, args) => request("/actions", "POST", { action: name, args });

  // 1. Setup Provider and Receiver Accounts
  await provider("/auth/register", "POST", { email: "provider@buildmate.com", password: "password123" }, 201);
  await provider("/profile", "PATCH", {
    workspaces: ["provider"],
    activeWorkspace: "provider",
    organization: "BuildMate Recycling Pvt Ltd",
    location: "Noida, Sector 62",
  });

  await receiver("/auth/register", "POST", { email: "receiver@infraprojects.com", password: "password123" }, 201);
  await receiver("/profile", "PATCH", {
    workspaces: ["receiver"],
    activeWorkspace: "receiver",
    organization: "InfraCorp Delhi",
    location: "Construction Site - Greater Noida",
  });

  const project = (await action(provider, "addProjectAction", [{
    name: "Commercial Demolition Yard",
    location: "Noida, Uttar Pradesh",
    status: "active",
  }])).result;

  // 2. Provider: Incomplete Passport cannot be Quick Published (Guard)
  await t.test("Guard: Incomplete passport is rejected for Quick Publish with missing fields list", async () => {
    const incompletePassport = (await provider("/passport", "POST", {
      passport: {
        projectId: project.id,
        type: "steel",
        name: "Incomplete Steel Lot",
        quantityT: 50,
        quantityRangeT: [50, 50],
        confidence: 1,
        pricePerT: 0, // invalid price
        condition: "good",
        grade: "A",
        evidence: [], // no photos
      },
      providerAnswers: { materialType: "steel" },
    }, 201)).passport;

    const res = await provider(`/passport/${incompletePassport.id}/publish`, "POST", { mode: "quick" }, 400);
    assert.match(res.error, /price greater than zero|Fixed Unit Price|Material Photographs|Dimensions/i);

    // Incomplete passport CAN still be published under Open to Negotiation
    const negRes = await provider(`/passport/${incompletePassport.id}/publish`, "POST", { mode: "negotiate" }, 200);
    assert.equal(negRes.mode, "negotiate");
    assert.equal(negRes.listingStatus, "published");
  });

  // 3. Provider: Complete Passport publishes successfully as Quick Publish product
  let productSteel;
  let productTimber;

  await t.test("Provider: Publishes complete Material Passports under Quick Publish", async () => {
    productSteel = (await provider("/passport", "POST", {
      passport: {
        projectId: project.id,
        type: "steel",
        name: "Structural Steel Beams (I-Beam)",
        quantityT: 20,
        quantityRangeT: [20, 20],
        condition: "good",
        grade: "A",
        confidence: 1,
        pricePerT: 45000,
        dimensions: "ISMB 300 x 140 mm x 6m",
        specifications: {
          sectionType: "I-Beam / Universal Beam",
          grade: "IS 2062 Grade E250",
          dimensions: "300x140 mm",
          length: "Standard Medium Lengths (6m - 9m)",
        },
        evidence: [{ kind: "site-photo", label: "Front Yard Stack Photo", recordedAt: new Date().toISOString() }],
      },
      providerAnswers: { materialType: "steel" },
    }, 201)).passport;

    const pubRes1 = await provider(`/passport/${productSteel.id}/publish`, "POST", { mode: "quick" }, 200);
    assert.equal(pubRes1.mode, "quick");
    assert.equal(pubRes1.listingStatus, "published");

    productTimber = (await provider("/passport", "POST", {
      passport: {
        projectId: project.id,
        type: "timber",
        name: "Reclaimed Teak Structural Beams",
        quantityT: 10,
        quantityRangeT: [10, 10],
        condition: "good",
        grade: "A",
        confidence: 1,
        pricePerT: 38000,
        dimensions: "150mm x 150mm x 3.5m",
        specifications: {
          woodSpecies: "Teak (Sagwan)",
          timberProfile: "Solid Beams / Baulks",
          dimensions: "150mm x 150mm x 3.5m",
        },
        evidence: [{ kind: "site-photo", label: "Teak Lot Overview", recordedAt: new Date().toISOString() }],
      },
      providerAnswers: { materialType: "timber" },
    }, 201)).passport;

    const pubRes2 = await provider(`/passport/${productTimber.id}/publish`, "POST", { mode: "quick" }, 200);
    assert.equal(pubRes2.mode, "quick");
    assert.equal(pubRes2.listingStatus, "published");
  });

  // 4. Receiver: Marketplace listing segregation & details
  await t.test("Receiver: Marketplace listings show Quick Publish with fixed terms", async () => {
    const dataset = (await receiver("/dataset", "GET")).dataset;
    const listings = dataset.providerListings || [];
    const steelListing = listings.find((l) => l.materialId === productSteel.id);
    assert.ok(steelListing, "Steel listing must be available in marketplace");
    assert.equal(steelListing.isQuickPublished, true);
    assert.equal(steelListing.allowNegotiation, false);
    assert.equal(steelListing.pricePerT, 45000);
    assert.equal(steelListing.availableT, 20);
  });

  // 5. Receiver: Cart Operations (Add, Update Quantity, Oversell Prevention, Remove)
  await t.test("Receiver: Cart operations with accurate subtotal and stock boundaries", async () => {
    // Initial cart is empty
    let cartRes = await receiver("/cart", "GET");
    assert.equal(cartRes.cart.itemCount, 0);

    // Add 5 tonnes of steel
    cartRes = await receiver("/cart/items", "POST", { passportId: productSteel.id, quantityT: 5 });
    assert.equal(cartRes.cart.itemCount, 1);
    assert.equal(cartRes.cart.items[0].quantityT, 5);
    assert.equal(cartRes.cart.subtotal, 5 * 45000); // ₹ 2,25,000

    // Update quantity to 8 tonnes
    cartRes = await receiver("/cart/items", "PUT", { passportId: productSteel.id, quantityT: 8 });
    assert.equal(cartRes.cart.items[0].quantityT, 8);
    assert.equal(cartRes.cart.subtotal, 8 * 45000); // ₹ 3,60,000

    // Oversell prevention: attempt to set quantity to 25 tonnes (only 20 available)
    await receiver("/cart/items", "PUT", { passportId: productSteel.id, quantityT: 25 }, 409);

    // Add 3 tonnes of timber
    cartRes = await receiver("/cart/items", "POST", { passportId: productTimber.id, quantityT: 3 });
    assert.equal(cartRes.cart.itemCount, 2);
    assert.equal(cartRes.cart.subtotal, 8 * 45000 + 3 * 38000); // 360,000 + 114,000 = ₹ 4,74,000

    // Remove timber from cart
    cartRes = await receiver(`/cart/items/${productTimber.id}`, "DELETE");
    assert.equal(cartRes.cart.itemCount, 1);
    assert.equal(cartRes.cart.items[0].passportId, productSteel.id);

    // Clear cart
    await receiver("/cart", "DELETE");
    cartRes = await receiver("/cart", "GET");
    assert.equal(cartRes.cart.itemCount, 0);
  });

  // 6. Receiver: Buy Now Direct Checkout (Bypasses Cart)
  await t.test("Receiver: Buy Now creates direct order independently without touching cart", async () => {
    // Put timber in cart to verify it remains untouched
    await receiver("/cart/items", "POST", { passportId: productTimber.id, quantityT: 2 });

    const buyNowResult = await receiver("/cart/checkout", "POST", {
      mode: "buy_now",
      checkoutId: "checkout-buynow-001",
      items: [{ passportId: productSteel.id, quantityT: 5 }],
      destination: "Construction Site - Greater Noida",
      deliveryDate: "2026-11-20",
    }, 201);

    assert.equal(buyNowResult.orders.length, 1);
    assert.equal(buyNowResult.orders[0].materialId, productSteel.id);
    assert.equal(buyNowResult.orders[0].tonnesT, 5);
    assert.equal(buyNowResult.totalAmount, 5 * 45000);

    // Cart still contains the 2 tonnes of timber
    const cartRes = await receiver("/cart", "GET");
    assert.equal(cartRes.cart.itemCount, 1);
    assert.equal(cartRes.cart.items[0].passportId, productTimber.id);

    // Available steel inventory decremented from 20 to 15
    const dataset = (await receiver("/dataset", "GET")).dataset;
    const updatedSteel = dataset.providerListings.find((l) => l.materialId === productSteel.id);
    assert.equal(updatedSteel.availableT, 15);
  });

  // 7. Receiver: Cart Checkout (Multi-Item Order, Idempotency & Cart Emptying)
  await t.test("Receiver: Multi-item Cart Checkout creates orders and empties cart", async () => {
    // Add steel to the existing timber item in cart
    await receiver("/cart/items", "POST", { passportId: productSteel.id, quantityT: 3 });

    const cartCheckoutRes = await receiver("/cart/checkout", "POST", {
      mode: "cart",
      checkoutId: "checkout-cart-002",
      destination: "Construction Site - Greater Noida",
      deliveryDate: "2026-11-25",
    }, 201);

    assert.equal(cartCheckoutRes.orders.length, 2);
    // 2 tonnes timber @ 38,000 = 76,000; 3 tonnes steel @ 45,000 = 135,000. Total = ₹ 2,11,000
    assert.equal(cartCheckoutRes.totalAmount, 76000 + 135000);

    // Cart is now empty
    const cartRes = await receiver("/cart", "GET");
    assert.equal(cartRes.cart.itemCount, 0);

    // Idempotent retry with the same checkoutId returns existing orders without duplicate deduction
    const retryRes = await receiver("/cart/checkout", "POST", {
      mode: "cart",
      checkoutId: "checkout-cart-002",
      destination: "Construction Site - Greater Noida",
      deliveryDate: "2026-11-25",
    }, 201);
    assert.equal(retryRes.checkoutId, cartCheckoutRes.checkoutId);
    assert.equal(retryRes.orders.length, 2);
  });

  // 8. Order Visibility in Receiver and Provider Workspaces
  await t.test("Workspaces: Orders are persistent and visible to both Receiver and Provider", async () => {
    const receiverDataset = (await receiver("/dataset", "GET")).dataset;
    assert.ok(receiverDataset.bookings.length >= 3, "Receiver must see placed orders in bookings");

    const providerDataset = (await provider("/dataset", "GET")).dataset;
    assert.ok(providerDataset.bookings.length >= 3, "Provider must see incoming customer orders in bookings");

    const steelBooking = providerDataset.bookings.find((b) => b.materialId === productSteel.id);
    assert.ok(steelBooking);
    assert.equal(steelBooking.status, "confirmed");
    assert.ok(steelBooking.receiverAcceptedAt);
  });

  // 9. Stock Depletion and Out-of-Stock Enforcement
  await t.test("Inventory: Depleting remaining stock marks material sold out and rejects overselling", async () => {
    // Remaining steel: 20 initial - 5 (Buy Now) - 3 (Cart) = 12 tonnes remaining
    const dataset = (await receiver("/dataset", "GET")).dataset;
    const currentSteel = dataset.materials.find((m) => m.id === productSteel.id);
    assert.equal(currentSteel.available_qty, 12);

    // Buy remaining 12 tonnes
    await receiver("/cart/checkout", "POST", {
      mode: "buy_now",
      checkoutId: "checkout-deplete-003",
      items: [{ passportId: productSteel.id, quantityT: 12 }],
      destination: "Noida Site Gate",
      deliveryDate: "2026-11-26",
    }, 201);

    // Available inventory is now 0
    const finalDataset = (await receiver("/dataset", "GET")).dataset;
    const depletedSteel = finalDataset.materials.find((m) => m.id === productSteel.id);
    assert.equal(depletedSteel.available_qty, 0);

    // Attempting to buy depleted material is rejected
    await receiver("/cart/checkout", "POST", {
      mode: "buy_now",
      checkoutId: "checkout-oversell-004",
      items: [{ passportId: productSteel.id, quantityT: 1 }],
      destination: "Noida Site Gate",
      deliveryDate: "2026-11-26",
    }, 409);
  });
});
