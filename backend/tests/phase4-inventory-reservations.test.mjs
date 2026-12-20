import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBackend } from "./databaseHarness.mjs";

test("Phase 4 inventory reservations, publishing, expiration, and booking confirmation", async () => {
  const directory = mkdtempSync(join(tmpdir(), "greenloop-inventory-"));
  let clock = new Date();
  const server = createBackend({ dataDir: directory, now: () => clock, paymentOptions: { delayMs: 10 } });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const silentLogger = { info() {}, error() {} };

  const client = () => {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200) => {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { "Content-Type": "application/json", "X-GreenLoop-Client": "web", Cookie: cookie, Connection: "close" },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      if (response.headers.get("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      const result = await response.json();
      const expectedStatuses = Array.isArray(expected) ? expected : [expected];
      assert.ok(expectedStatuses.includes(response.status), `${method} ${path}: ${response.status} ${JSON.stringify(result)}`);
      return result;
    };
  };

  const provider = client();
  const receiver = client();
  const receiver2 = client();
  const action = (name, ...args) => provider("/actions", "POST", { action: name, args });
  const createMaterial = async (quantityT, pricePerT = 100) => {
    const project = (await action("addProjectAction", { name: `Inventory Project ${quantityT}`, location: "Delhi", status: "active" })).result;
    return (await action("addMaterialAction", {
      projectId: project.id,
      name: `Structural Steel ${quantityT}`,
      type: "steel",
      quantityT,
      quantityRangeT: [quantityT, quantityT],
      confidence: 1,
      condition: "good",
      grade: "A",
      dimensions: "100x100x10 mm",
      evidence: [{ kind: "site-photo", label: "Stockyard photo", recordedAt: new Date().toISOString() }],
      ...(pricePerT === null ? {} : { pricePerT }),
      listingStatus: "published",
    })).result;
  };

  try {
    await provider("/auth/register", "POST", { email: "inventory-provider@example.com", password: "password123" }, 201);
    await provider("/profile", "PATCH", { workspaces: ["provider"], activeWorkspace: "provider" });
    await receiver("/auth/register", "POST", { email: "inventory-receiver@example.com", password: "password123" }, 201);
    await receiver("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });
    await receiver2("/auth/register", "POST", { email: "inventory-receiver-two@example.com", password: "password123" }, 201);
    await receiver2("/profile", "PATCH", { workspaces: ["receiver"], activeWorkspace: "receiver", location: "Delhi" });

    const material = await createMaterial(100);
    const first = await receiver("/reservations", "POST", {
      passportId: material.id,
      quantityT: 30,
      idempotencyKey: "reservation-first",
    }, 201);
    assert.equal(first.reservation.expiresAt, new Date(clock.getTime() + 10 * 60_000).toISOString());
    assert.equal(first.reservation.inventory.available_qty, 70);
    assert.equal(first.reservation.inventory.reserved_qty, 30);

    const retry = await receiver("/reservations", "POST", {
      passportId: material.id,
      quantityT: 30,
      idempotencyKey: "reservation-first",
    }, 201);
    assert.equal(retry.reservation.id, first.reservation.id);
    assert.equal(retry.reservation.inventory.available_qty, 70);
    await receiver2("/reservations", "POST", {
      passportId: material.id,
      quantityT: 80,
      idempotencyKey: "reservation-first",
    }, 409);

    await receiver2("/reservations", "POST", { passportId: material.id, quantityT: 80 }, 409);
    const second = await receiver2("/reservations", "POST", { passportId: material.id, quantityT: 70 }, 201);
    assert.equal(second.reservation.inventory.available_qty, 0);
    assert.equal(second.reservation.inventory.reserved_qty, 100);
    assert.equal(
      second.reservation.inventory.total_qty,
      second.reservation.inventory.available_qty +
        second.reservation.inventory.reserved_qty +
        second.reservation.inventory.sold_qty,
    );

    const expiryJob = server.startReservationExpiryJob({ intervalMs: 60_000, logger: silentLogger });
    clock = new Date(clock.getTime() + 11 * 60_000);
    assert.equal(await expiryJob.run(), 2);
    expiryJob.stop();
    const afterExpiry = await receiver("/reservations", "POST", { passportId: material.id, quantityT: 100 }, 201);
    assert.equal(afterExpiry.reservation.inventory.available_qty, 0);
    assert.equal(afterExpiry.reservation.inventory.reserved_qty, 100);

    const quickMaterial = await createMaterial(25);
    const quick = await provider(`/passport/${quickMaterial.id}/publish`, "POST", { mode: "quick" });
    assert.equal(quick.reservation.quantityT, 25);
    assert.equal(quick.reservation.mode, "quick_publish");
    assert.equal(new Date(quick.reservation.expiresAt).getTime() - clock.getTime(), 10 * 60_000);
    const negotiation = await provider(`/passport/${quickMaterial.id}/publish`, "POST", { mode: "negotiate" });
    assert.equal(negotiation.reservation, null);
    assert.equal(negotiation.inventory.available_qty, 25);
    assert.equal(negotiation.inventory.reserved_qty, 0);

    const noPriceMaterial = await createMaterial(5, null);
    await provider(`/passport/${noPriceMaterial.id}/publish`, "POST", { mode: "quick" }, 400);

    const confirmationMaterial = await createMaterial(40);
    const held = await receiver("/reservations", "POST", { passportId: confirmationMaterial.id, quantityT: 10 }, 201);
    const confirmation = await receiver(`/reservations/${held.reservation.id}/confirm`, "POST", {
      destination: "Delhi intake",
      deliveryDate: new Date(clock.getTime() + 86_400_000).toISOString().slice(0, 10),
    }, 201);
    assert.equal(confirmation.booking.reservationId, held.reservation.id);
    assert.equal(confirmation.reservation.status, "consumed");
    assert.equal(confirmation.inventory.available_qty, 30);
    assert.equal(confirmation.inventory.sold_qty, 10);
    await receiver(`/reservations/${held.reservation.id}/confirm`, "POST", {}, 409);

    const concurrentMaterial = await createMaterial(100);
    const concurrent = await Promise.all([
      receiver("/reservations", "POST", { passportId: concurrentMaterial.id, quantityT: 60 }, [201, 409]).then((result) => result.reservation ? "reserved" : "rejected"),
      receiver2("/reservations", "POST", { passportId: concurrentMaterial.id, quantityT: 60 }, [201, 409]).then((result) => result.reservation ? "reserved" : "rejected"),
    ]);
    assert.deepEqual(concurrent.sort(), ["rejected", "reserved"]);

    if (process.env.GREENLOOP_TEST_POSTGRES !== "embedded") {
      const { DatabaseSync } = await import("node:sqlite");
      const db = new DatabaseSync(join(directory, "greenloop.sqlite"));
      try {
        const inventoryColumns = db.prepare("PRAGMA table_info(material_passports)").all().map((column) => column.name);
        assert.ok(inventoryColumns.includes("available_qty"));
        assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reservations'").get());
        assert.ok(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='index' AND name='reservations_expiry_status'").get());
      } finally {
        db.close();
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
});
