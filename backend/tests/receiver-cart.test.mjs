import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";

test("receiver cart supports Quick Publish checkout and remains idempotent", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-receiver-cart-"));
  const server = createBackend({ dataDir: directory });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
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
      if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      const body = await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(body)}`);
      return body;
    };
  };
  const provider = client();
  const receiver = client();
  const action = (request, name, args) => request("/actions", "POST", { action: name, args });

  try {
    await provider("/auth/register", "POST", { email: "cart-provider@example.com", password: "password123" }, 201);
    await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider", organization: "Cart Provider" });
    await receiver("/auth/register", "POST", { email: "cart-receiver@example.com", password: "password123" }, 201);
    await receiver("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });

    const project = (await action(provider, "addProjectAction", [{
      name: "Cart stockyard", location: "Delhi", status: "active",
    }])).result;
    const passport = (await provider("/passport", "POST", {
      passport: {
        projectId: project.id,
        type: "steel",
        name: "Quick Publish steel",
        quantityT: 100,
        quantityRangeT: [100, 100],
        condition: "good",
        grade: "A",
        confidence: 1,
        pricePerT: 42000,
        dimensions: "100x100x10 mm",
        specifications: { sectionType: "I-Beam", grade: "IS 2062 E250" },
        evidence: [{ kind: "site-photo", label: "Stockyard photo", recordedAt: new Date().toISOString() }],
      },
      providerAnswers: { materialType: "steel" },
    }, 201)).passport;
    await provider(`/passport/${passport.id}/publish`, "POST", { mode: "quick" });

    const unauthenticated = await fetch(`${base}/cart`);
    assert.equal(unauthenticated.status, 401);
    const nonQuick = await action(provider, "addMaterialAction", [{
      projectId: project.id,
      type: "steel",
      quantityT: 10,
      quantityRangeT: [10, 10],
      condition: "good",
      grade: "A",
      confidence: 1,
      pricePerT: 42000,
    }]);
    await receiver("/cart/items", "POST", { passportId: nonQuick.result.id, quantityT: 1 }, 409);
    await receiver("/cart/checkout", "POST", {
      mode: "buy_now",
      checkoutId: "non-quick-checkout",
      items: [{ passportId: nonQuick.result.id, quantityT: 1 }],
    }, 409);

    const initialCart = await receiver("/cart");
    assert.equal(initialCart.cart.itemCount, 0);
    const added = await receiver("/cart/items", "POST", { passportId: passport.id, quantityT: 30 });
    assert.equal(added.cart.items[0].quantityT, 30);
    assert.equal(added.cart.items[0].availableT, 100);
    const updated = await receiver("/cart/items", "PUT", { passportId: passport.id, quantityT: 25 });
    assert.equal(updated.cart.subtotal, 1_050_000);

    const checkoutRequest = {
      mode: "cart",
      checkoutId: "cart-checkout-001",
      destination: "Delhi receiver",
      deliveryDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    };
    const checkout = await receiver("/cart/checkout", "POST", checkoutRequest, 201);
    assert.equal(checkout.itemCount, 1);
    assert.equal(checkout.orders[0].checkoutId, checkout.checkoutId);
    assert.equal(checkout.orders[0].tonnesT, 25);
    assert.equal(checkout.paymentStatus, "pending");
    assert.ok(checkout.payments.every((payment) => payment.paymentStatus === "pending"));
    assert.equal((await receiver("/cart")).cart.itemCount, 0);
    const afterCartCheckout = (await receiver("/dataset")).dataset.materials.find((item) => item.id === passport.id);
    assert.equal(afterCartCheckout.available_qty, 75);
    assert.equal(afterCartCheckout.reserved_qty, 0);
    assert.equal(afterCartCheckout.sold_qty, 25);
    assert.equal(afterCartCheckout.total_qty, 100);

    const retry = await receiver("/cart/checkout", "POST", checkoutRequest, 201);
    assert.equal(retry.orders[0].id, checkout.orders[0].id);
    assert.equal(retry.payments[0].attemptId, checkout.payments[0].attemptId);
    const buyNow = await receiver("/cart/checkout", "POST", {
      mode: "buy_now",
      checkoutId: "buy-now-checkout-001",
      items: [{ passportId: passport.id, quantityT: 5 }],
      destination: "Delhi receiver",
      deliveryDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    }, 201);
    assert.equal(buyNow.orders[0].tonnesT, 5);
    assert.equal((await receiver("/cart")).cart.itemCount, 0, "Buy Now must not modify the cart");
    const afterBuyNow = (await receiver("/dataset")).dataset.materials.find((item) => item.id === passport.id);
    assert.equal(afterBuyNow.available_qty, 70);
    assert.equal(afterBuyNow.sold_qty, 30);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    rmSync(directory, { recursive: true, force: true });
  }
});
