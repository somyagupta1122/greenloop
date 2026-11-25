import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";

test("structured passport offers keep terms versioned and create orders only at receiver checkout", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-structured-negotiation-"));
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
  const outsider = client();
  const action = (request, name, args) => request("/actions", "POST", { action: name, args });
  const deliveryDate = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);

  try {
    await provider("/auth/register", "POST", { email: "structured-provider@example.com", password: "password123" }, 201);
    await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider" });
    await receiver("/auth/register", "POST", { email: "structured-receiver@example.com", password: "password123" }, 201);
    await receiver("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });
    await outsider("/auth/register", "POST", { email: "structured-outsider@example.com", password: "password123" }, 201);
    await outsider("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver" });

    const project = (await action(provider, "addProjectAction", [{
      name: "Structured negotiation yard",
      location: "Delhi",
      status: "active",
    }])).result;
    const material = (await action(provider, "addMaterialAction", [{
      projectId: project.id,
      type: "brick",
      quantityT: 20,
      quantityRangeT: [20, 20],
      condition: "good",
      grade: "A",
      confidence: 1,
      listingStatus: "published",
    }])).result;

    const created = await receiver(`/passports/${encodeURIComponent(material.id)}/offers`, "POST", {
      quantityT: 8,
      pricePerT: 100,
      destination: "Delhi site",
      deliveryDate,
    }, 201);
    assert.equal(created.version.version, 1);
    assert.ok(created.version.buyerApprovedAt);
    assert.equal(created.offer.negotiationMode, "structured");
    assert.equal(JSON.stringify(created).includes("structured-provider@example.com"), false);

    const firstDetail = await provider(`/offers/${created.offer.id}`);
    assert.equal(firstDetail.versions.length, 1);
    assert.equal(firstDetail.versions[0].proposedBy, "receiver");
    const serialized = JSON.stringify(firstDetail);
    assert.equal(serialized.includes("structured-provider@example.com"), false);
    assert.equal(serialized.includes("structured-receiver@example.com"), false);
    await outsider(`/offers/${created.offer.id}`, "GET", undefined, 403);
    await outsider(`/offers/${created.offer.id}/accept`, "POST", { version: 1 }, 403);

    await receiver(`/offers/${created.offer.id}/checkout`, "POST", {}, 409);
    const counter = await provider(`/offers/${created.offer.id}`, "PATCH", {
      quantityT: 6,
      pricePerT: 95,
      destination: "Delhi site",
      deliveryDate,
    });
    assert.equal(counter.version.version, 2);
    assert.ok(counter.version.providerApprovedAt);
    assert.equal(counter.offer.negotiationMode, "structured");
    assert.equal(JSON.stringify(counter).includes("structured-provider@example.com"), false);
    await provider(`/offers/${created.offer.id}/accept`, "POST", { version: 1 }, 409);

    await provider("/actions", "POST", {
      action: "sendNegotiationMessageAction",
      args: [created.offer.id, "Please contact me directly"],
    }, 200);
    await receiver("/actions", "POST", {
      action: "acceptOfferAction",
      args: [created.offer.id],
    }, 409);

    const agreed = await receiver(`/offers/${created.offer.id}/accept`, "POST", { version: 2 });
    assert.equal(agreed.offer.status, "accepted");
    assert.equal(agreed.version.status, "approved");
    assert.equal(agreed.deal, null);
    assert.equal(JSON.stringify(agreed).includes("structured-provider@example.com"), false);
    const beforeCheckout = (await receiver("/dataset")).dataset;
    assert.equal(beforeCheckout.bookings.some((booking) => booking.offerId === created.offer.id), false);
    assert.equal(JSON.stringify(beforeCheckout.offers.find((offer) => offer.id === created.offer.id)).includes("structured-provider@example.com"), false);
    await receiver("/actions", "POST", {
      action: "scheduleAcceptedOfferAction",
      args: [created.offer.id, deliveryDate],
    }, 409);
    await provider(`/offers/${created.offer.id}/checkout`, "POST", {}, 403);

    const checkout = await receiver(`/offers/${created.offer.id}/checkout`, "POST", {}, 201);
    assert.equal(checkout.deal.status, "awaiting_payment");
    assert.equal(checkout.deal.paymentStatus, "awaiting");
    assert.equal(checkout.booking.id, checkout.deal.bookingId);
    const retry = await receiver(`/offers/${created.offer.id}/checkout`, "POST", {}, 201);
    assert.equal(retry.deal.id, checkout.deal.id);
    const detail = await receiver(`/offers/${created.offer.id}`);
    assert.deepEqual(detail.versions.map((version) => version.status), ["superseded", "approved"]);
    assert.ok((await receiver("/dataset")).dataset.events.some((event) => event.kind === "negotiation.version_proposed"));
    assert.ok((await provider("/dataset")).dataset.events.some((event) => event.kind === "negotiation.terms_approved"));

    const rejectedOffer = await receiver(`/passports/${encodeURIComponent(material.id)}/offers`, "POST", {
      quantityT: 2,
      pricePerT: 90,
      destination: "Delhi site",
      deliveryDate,
    }, 201);
    const rejected = await provider(`/offers/${rejectedOffer.offer.id}/reject`, "POST", {});
    assert.equal(rejected.offer.status, "declined");
    assert.equal(JSON.stringify(rejected).includes("structured-provider@example.com"), false);

    const fixedMaterial = (await action(provider, "addMaterialAction", [{
      projectId: project.id,
      type: "brick",
      quantityT: 3,
      quantityRangeT: [3, 3],
      condition: "good",
      grade: "A",
      confidence: 1,
      listingStatus: "published",
      allowNegotiation: false,
      isQuickPublished: true,
      pricePerT: 110,
    }])).result;
    await receiver(`/passports/${encodeURIComponent(fixedMaterial.id)}/offers`, "POST", {
      quantityT: 1,
      pricePerT: 100,
      destination: "Delhi site",
      deliveryDate,
    }, 409);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
