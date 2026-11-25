import { randomUUID } from "node:crypto";
import { requireThat } from "../validation.mjs";
import { inventoryValues, migrateInventoryRecords } from "../database/inventoryMigration.mjs";
import { validateQuickPublishCompleteness, validateNegotiationPublishCompleteness } from "../../../shared/domain/materialTaxonomy.ts";

const RESERVATION_MINUTES = 10;

function quantity(value, label) {
  const parsed = Number(value);
  requireThat(Number.isFinite(parsed) && parsed > 0, `${label} must be greater than zero.`);
  return Math.round(parsed * 1_000_000) / 1_000_000;
}

function assertInventory(inventory) {
  const values = [inventory.total_qty, inventory.available_qty, inventory.reserved_qty, inventory.sold_qty];
  requireThat(values.every((value) => Number.isFinite(value) && value >= 0), "Inventory quantities must be non-negative.");
  requireThat(
    Math.abs(inventory.total_qty - inventory.available_qty - inventory.reserved_qty - inventory.sold_qty) < 0.000001,
    "Inventory quantity invariant violated.",
    500,
  );
}

function setInventory(datasetModel, materialId, inventory) {
  assertInventory(inventory);
  const dataset = datasetModel.load();
  const exists = dataset.materials.some((material) => material.id === materialId);
  requireThat(exists, "Passport not found.", 404);
  dataset.materials = dataset.materials.map((material) =>
    material.id === materialId ? { ...material, ...inventory } : material,
  );
  datasetModel.save(dataset);
  return dataset.materials.find((material) => material.id === materialId);
}

function normalizeReservation(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    passportId: row.passport_id,
    userId: row.user_id,
    quantityT: Number(row.quantity_t),
    mode: row.mode,
    status: row.status,
    expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : row.expires_at,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
    ...(row.booking_id ? { bookingId: row.booking_id } : {}),
    ...(row.consumed_at ? { consumedAt: row.consumed_at instanceof Date ? row.consumed_at.toISOString() : row.consumed_at } : {}),
  };
}

export function createInventoryService({
  database,
  featureQuery,
  datasetModel,
  actionService,
  now = () => new Date(),
}) {
  const postgres = typeof featureQuery === "function";
  const currentTime = () => now().toISOString();
  const runSqliteTransaction = (operation) => datasetModel.transaction(operation);

  function bookingReservationQty(dataset, materialId) {
    return dataset.bookings
      .filter((booking) => booking.materialId === materialId && !booking.reservationId && booking.status !== "cancelled")
      .reduce((total, booking) => {
        const accepted = dataset.verifications
          .filter((record) => record.bookingId === booking.id && record.status === "verified")
          .reduce((sum, record) => sum + Number(record.acceptedT || 0), 0);
        return total + Math.max(0, Number(booking.tonnesT || 0) - accepted);
      }, 0);
  }

  function verifiedSales(dataset, materialId) {
    const reservationBackedBookings = new Set(dataset.bookings
      .filter((booking) => booking.materialId === materialId && booking.reservationId && booking.status !== "cancelled")
      .map((booking) => booking.id));
    return dataset.verifications
      .filter((record) => record.materialId === materialId && record.status === "verified" && !reservationBackedBookings.has(record.bookingId))
      .reduce((sum, record) => sum + Number(record.acceptedT || 0), 0);
  }

  function linkedReservationSales(dataset, materialId) {
    return dataset.bookings
      .filter((booking) => booking.materialId === materialId && booking.reservationId && booking.status !== "cancelled")
      .reduce((sum, booking) => sum + Number(booking.tonnesT || 0), 0);
  }

  function reconcile(previous, next) {
    const changedMaterials = [];
    next.materials = next.materials.map((material) => {
      const before = previous.materials.find((item) => item.id === material.id);
      if (!before) {
        const initialized = inventoryValues(next, material);
        assertInventory(initialized);
        const updated = { ...material, ...initialized };
        changedMaterials.push(updated);
        return updated;
      }

      const oldInventory = inventoryValues(previous, before);
      const oldBookingReserved = bookingReservationQty(previous, material.id);
      const untrackedReserved = Math.max(0, oldInventory.reserved_qty - oldBookingReserved);
      const oldDerivedSales = verifiedSales(previous, material.id) + linkedReservationSales(previous, material.id);
      const untrackedSales = Math.max(0, oldInventory.sold_qty - oldDerivedSales);
      const inventory = {
        total_qty: oldInventory.total_qty,
        reserved_qty: Math.round((untrackedReserved + bookingReservationQty(next, material.id)) * 1_000_000) / 1_000_000,
        sold_qty: Math.round((untrackedSales + verifiedSales(next, material.id) + linkedReservationSales(next, material.id)) * 1_000_000) / 1_000_000,
      };
      if (Number(material.quantityT) !== Number(before.quantityT) &&
          oldInventory.reserved_qty === 0 && oldInventory.sold_qty === 0) {
        inventory.total_qty = Number(material.quantityT);
      }
      inventory.available_qty = Math.round(
        (inventory.total_qty - inventory.reserved_qty - inventory.sold_qty) * 1_000_000,
      ) / 1_000_000;
      requireThat(inventory.available_qty >= -0.000001, "The order exceeds unreserved available inventory.", 409);
      if (inventory.available_qty < 0) inventory.available_qty = 0;
      assertInventory(inventory);
      const updated = { ...material, ...inventory };
      const hasInventoryFields = [before.total_qty, before.available_qty, before.reserved_qty, before.sold_qty].every(Number.isFinite);
      if (!hasInventoryFields || Object.keys(inventory).some((field) => inventory[field] !== oldInventory[field])) {
        changedMaterials.push(updated);
      }
      return updated;
    });
    saveRegistryInventory(changedMaterials);
    return next;
  }

  function saveRegistryInventory(materials) {
    if (postgres) return;
    const ensure = database.prepare(`
      INSERT OR IGNORE INTO material_passports (id, version, created_at, updated_at)
      VALUES (?, 1, ?, ?)
    `);
    const save = database.prepare(`
      UPDATE material_passports SET total_qty=?, available_qty=?, reserved_qty=?, sold_qty=?, updated_at=?
      WHERE id=?
    `);
    const at = currentTime();
    for (const material of materials) {
      ensure.run(material.id, material.surveyedAt || at, at);
      save.run(material.total_qty, material.available_qty, material.reserved_qty, material.sold_qty, at, material.id);
    }
  }

  function reserveStock(material, quantityT) {
    const inventory = {
      total_qty: Number(material.total_qty),
      available_qty: Number(material.available_qty),
      reserved_qty: Number(material.reserved_qty),
      sold_qty: Number(material.sold_qty),
    };
    requireThat(quantityT <= inventory.available_qty + 1e-9, `Requested quantity exceeds available stock (${inventory.available_qty.toFixed(1)} t).`, 409);
    inventory.available_qty = Math.round((inventory.available_qty - quantityT) * 1_000_000) / 1_000_000;
    inventory.reserved_qty = Math.round((inventory.reserved_qty + quantityT) * 1_000_000) / 1_000_000;
    assertInventory(inventory);
    return inventory;
  }

  function releaseStock(material, quantityT) {
    const inventory = {
      total_qty: Number(material.total_qty),
      available_qty: Number(material.available_qty),
      reserved_qty: Number(material.reserved_qty),
      sold_qty: Number(material.sold_qty),
    };
    requireThat(inventory.reserved_qty + 1e-9 >= quantityT, "Reservation inventory is no longer available.", 409);
    inventory.reserved_qty = Math.round((inventory.reserved_qty - quantityT) * 1_000_000) / 1_000_000;
    inventory.available_qty = Math.round((inventory.available_qty + quantityT) * 1_000_000) / 1_000_000;
    assertInventory(inventory);
    return inventory;
  }

  function materialAndOwner(passportId, user) {
    const material = datasetModel.load().materials.find((item) => item.id === passportId && !item.archivedAt);
    requireThat(material, "Passport not found.", 404);
    const ownerId = datasetModel.ownerId(passportId);
    return { material, ownerId, isOwner: ownerId === user.id };
  }

  function provider(user) {
    requireThat(user?.id, "Please sign in to continue.", 401);
    requireThat(user.workspaces?.includes("provider") && user.activeWorkspace === "provider", "Switch to your provider workspace to manage inventory.", 403);
  }

  function receiver(user) {
    requireThat(user?.id, "Please sign in to continue.", 401);
    requireThat(user.workspaces?.includes("receiver") && user.activeWorkspace === "receiver", "Switch to your receiver workspace to reserve inventory.", 403);
  }

  function getReservation(id) {
    if (!postgres) return normalizeReservation(database.prepare("SELECT * FROM reservations WHERE id=?").get(id));
    return featureQuery("SELECT * FROM greenloop.reservations WHERE id=$1", [id])
      .then(([row]) => normalizeReservation(row));
  }

  async function reservationRows(filter) {
    if (!postgres) return database.prepare(filter.sql).all(...filter.params).map(normalizeReservation);
    const rows = await featureQuery(filter.postgresSql, filter.params);
    return rows.map(normalizeReservation);
  }

  async function insertReservation(row) {
    await featureQuery(`
      INSERT INTO greenloop.reservations
        (id, passport_id, user_id, quantity_t, mode, status, expires_at, created_at, updated_at, idempotency_key)
      VALUES ($1,$2,$3,$4,$5,'active',$6,$7,$8,$9)
    `, [row.id, row.passportId, row.userId, row.quantityT, row.mode, row.expiresAt, row.createdAt, row.updatedAt, row.idempotencyKey]);
  }

  async function updateReservationStatus(row, status, at, bookingId = null) {
    const rows = await featureQuery(`
      UPDATE greenloop.reservations SET status=$1, updated_at=$2, booking_id=COALESCE($3, booking_id),
        consumed_at=CASE WHEN $1='consumed' THEN $2 ELSE consumed_at END
      WHERE id=$4 AND status='active' RETURNING id
    `, [status, at, bookingId, row.id]);
    return rows.length === 1;
  }

  function insertReservationSync(row) {
    database.prepare(`
      INSERT INTO reservations (id, passport_id, user_id, quantity_t, mode, status, expires_at, created_at, updated_at, idempotency_key)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
    `).run(row.id, row.passportId, row.userId, row.quantityT, row.mode, row.expiresAt, row.createdAt, row.updatedAt, row.idempotencyKey);
  }

  function updateReservationStatusSync(row, status, at, bookingId = null) {
    const result = database.prepare(`
      UPDATE reservations SET status=?, updated_at=?, booking_id=COALESCE(?, booking_id),
        consumed_at=CASE WHEN ?='consumed' THEN ? ELSE consumed_at END
      WHERE id=? AND status='active'
    `).run(status, at, bookingId, status, at, row.id);
    return result.changes === 1;
  }

  function insertRegistryIfMissing(material, at) {
    if (postgres) return;
    database.prepare(`
      INSERT OR IGNORE INTO material_passports (id, version, created_at, updated_at)
      VALUES (?, 1, ?, ?)
    `).run(material.id, material.surveyedAt || at, at);
  }

  function ensureSqliteInventoryMigrated() {
    if (postgres) return;
    migrateInventoryRecords(database, datasetModel);
  }

  function createReservationInput({ user, passportId, quantityT: inputQuantity, mode = "buyer", idempotencyKey }) {
    requireThat(typeof passportId === "string" && passportId.length > 0, "Passport ID is required.");
    requireThat(["buyer", "quick_publish"].includes(mode), "Invalid reservation mode.");
    requireThat(
      idempotencyKey === undefined || typeof idempotencyKey === "string" && idempotencyKey.length > 0 && idempotencyKey.length <= 100,
      "Invalid idempotency key.",
    );
    return { quantityT: quantity(inputQuantity, "Reservation quantity"), mode, passportId, user, idempotencyKey };
  }

  function validateReservationActor({ user, passportId, quantityT, mode }) {
    if (mode === "buyer") receiver(user);
    else provider(user);
    const { material, isOwner } = materialAndOwner(passportId, user);
    if (mode === "quick_publish") {
      requireThat(isOwner, "You do not have permission to publish this passport.", 403);
      requireThat(Number(material.pricePerT) > 0, "Quick Publish requires a provider price greater than zero.", 400);
      requireThat(material.listingStatus === "published", "Publish the passport before creating a Quick Publish reservation.", 409);
    } else {
      requireThat(!isOwner, "Providers cannot reserve their own inventory.", 403);
      requireThat(material.listingStatus === "published", "This passport is not published.", 409);
    }
    return material;
  }

  function reservationRecord({ user, passportId, quantityT, mode, idempotencyKey }) {
    const at = currentTime();
    return {
      id: randomUUID(),
      passportId,
      userId: user.id,
      quantityT,
      mode,
      status: "active",
      expiresAt: new Date(now().getTime() + RESERVATION_MINUTES * 60_000).toISOString(),
      createdAt: at,
      updatedAt: at,
      idempotencyKey: idempotencyKey || null,
    };
  }

  function scopedIdempotencyKey(user, key) {
    return key ? `${user.id}:${key}` : null;
  }

  function createReservationSqlite(input, idempotencyKey) {
    const normalized = createReservationInput(input);
    return runSqliteTransaction(() => {
      let material = validateReservationActor(normalized);
      const persistedKey = scopedIdempotencyKey(normalized.user, idempotencyKey);
      if (persistedKey) {
        const duplicate = normalizeReservation(database.prepare(
          "SELECT * FROM reservations WHERE user_id=? AND idempotency_key=?",
        ).get(normalized.user.id, persistedKey));
        if (duplicate) {
          return {
            ...duplicate,
            inventory: datasetModel.load().materials.find((item) => item.id === duplicate.passportId),
          };
        }
      }
      if (normalized.mode === "buyer" && material.isQuickPublished && material.allowNegotiation === false) {
        const quickHold = database.prepare(
          "SELECT * FROM reservations WHERE passport_id=? AND mode='quick_publish' AND status='active'",
        ).get(material.id);
        if (quickHold) {
          releaseReservationSqlite(normalizeReservation(quickHold), "cancelled", currentTime());
          material = datasetModel.load().materials.find((item) => item.id === material.id);
        }
      }
      const at = currentTime();
      insertRegistryIfMissing(material, at);
      const updated = setInventory(datasetModel, material.id, reserveStock(material, normalized.quantityT));
      saveRegistryInventory([updated]);
      const storedReservation = reservationRecord({ ...normalized, idempotencyKey: persistedKey });
      const { idempotencyKey: _persistedKey, ...reservation } = storedReservation;
      insertReservationSync(storedReservation);
      return { ...reservation, inventory: updated };
    });
  }

  async function createReservationPostgres(input, idempotencyKey) {
    const normalized = createReservationInput(input);
    let material = validateReservationActor(normalized);
    const persistedKey = scopedIdempotencyKey(normalized.user, idempotencyKey);
    if (persistedKey) {
      const [duplicate] = await featureQuery(
        "SELECT * FROM greenloop.reservations WHERE user_id=$1 AND idempotency_key=$2",
        [normalized.user.id, persistedKey],
      );
      if (duplicate) {
        return {
          ...normalizeReservation(duplicate),
          inventory: datasetModel.load().materials.find((item) => item.id === duplicate.passport_id),
        };
      }
    }
    if (normalized.mode === "buyer" && material.isQuickPublished && material.allowNegotiation === false) {
      const [quickHold] = await featureQuery(
        "SELECT * FROM greenloop.reservations WHERE passport_id=$1 AND mode='quick_publish' AND status='active' FOR UPDATE",
        [material.id],
      );
      if (quickHold) {
        await releaseReservationPostgres(normalizeReservation(quickHold), "cancelled", currentTime());
        material = datasetModel.load().materials.find((item) => item.id === material.id);
      }
    }
    const updated = setInventory(datasetModel, material.id, reserveStock(material, normalized.quantityT));
    const storedReservation = reservationRecord({ ...normalized, idempotencyKey: persistedKey });
    const { idempotencyKey: _persistedKey, ...reservation } = storedReservation;
    await insertReservation(storedReservation);
    return { ...reservation, inventory: updated };
  }

  function createReservation(input) {
    return postgres
      ? createReservationPostgres(input, input.idempotencyKey)
      : createReservationSqlite(input, input.idempotencyKey);
  }

  function releaseReservationSqlite(row, status, at) {
    const changed = updateReservationStatusSync(row, status, at);
    if (!changed) return false;
    const { material } = materialAndOwner(row.passportId, { id: row.userId });
    const updated = setInventory(datasetModel, material.id, releaseStock(material, row.quantityT));
    saveRegistryInventory([updated]);
    return true;
  }

  async function releaseReservationPostgres(row, status, at) {
    const changed = await updateReservationStatus(row, status, at);
    if (!changed) return false;
    const { material } = materialAndOwner(row.passportId, { id: row.userId });
    setInventory(datasetModel, material.id, releaseStock(material, row.quantityT));
    return true;
  }

  function expireReservationsSqlite() {
    const at = currentTime();
    return runSqliteTransaction(() => {
      const expired = database.prepare("SELECT * FROM reservations WHERE status='active' AND expires_at <= ?").all(at);
      let count = 0;
      for (const row of expired) {
        if (releaseReservationSqlite(normalizeReservation(row), "expired", at)) count += 1;
      }
      return count;
    });
  }

  async function expireReservationsPostgres() {
    const at = currentTime();
    const expired = await reservationRows({
      postgresSql: "SELECT * FROM greenloop.reservations WHERE status='active' AND expires_at <= $1 FOR UPDATE",
      params: [at],
    });
    let count = 0;
    for (const row of expired) {
      if (await releaseReservationPostgres(row, "expired", at)) count += 1;
    }
    return count;
  }

  function expireReservations() {
    return postgres ? expireReservationsPostgres() : expireReservationsSqlite();
  }

  function releaseAssociatedReservationSqlite(reservationId) {
    return runSqliteTransaction(() => {
      const reservation = normalizeReservation(database.prepare("SELECT * FROM reservations WHERE id=?").get(reservationId));
      if (!reservation || reservation.status !== "active") return false;
      return releaseReservationSqlite(reservation, "cancelled", currentTime());
    });
  }

  async function releaseAssociatedReservationPostgres(reservationId) {
    const reservation = await getReservation(reservationId);
    if (!reservation || reservation.status !== "active") return false;
    return releaseReservationPostgres(reservation, "cancelled", currentTime());
  }

  function releaseAssociatedReservation(reservationId) {
    return postgres
      ? releaseAssociatedReservationPostgres(reservationId)
      : releaseAssociatedReservationSqlite(reservationId);
  }

  function setPublishMode(user, passportId, mode) {
    actionService.execute(user, "setMaterialListingStatusAction", [passportId, "published"]);
    const dataset = datasetModel.load();
    dataset.materials = dataset.materials.map((item) => item.id === passportId
      ? { ...item, allowNegotiation: mode !== "quick", isQuickPublished: mode === "quick" }
      : item);
    datasetModel.save(dataset);
  }

  function publishSqlite({ user, passportId, mode }) {
    requireThat(["quick", "negotiate"].includes(mode), "Choose Quick Publish or Negotiation Publish.");
    provider(user);
    return runSqliteTransaction(() => {
      const { material, isOwner } = materialAndOwner(passportId, user);
      requireThat(isOwner, "You do not have permission to publish this passport.", 403);
      if (mode === "quick") {
        requireThat(Number(material.pricePerT) > 0, "Quick Publish requires a provider price greater than zero.", 400);
        const project = datasetModel.load().projects.find((p) => p.id === material.projectId);
        const completeness = validateQuickPublishCompleteness(material, project);
        requireThat(completeness.isValid, completeness.error || "Cannot Quick Publish incomplete passport.", 400);
      } else if (mode === "negotiate") {
        const project = datasetModel.load().projects.find((p) => p.id === material.projectId);
        const completeness = validateNegotiationPublishCompleteness(material, project);
        requireThat(completeness.isValid, completeness.error || "Cannot list incomplete passport as Open to Negotiation.", 400);
      }
      setPublishMode(user, passportId, mode);
      const at = currentTime();

      if (mode === "negotiate") {
        const quickRows = database.prepare("SELECT * FROM reservations WHERE passport_id=? AND mode='quick_publish' AND status='active'").all(passportId);
        for (const row of quickRows) releaseReservationSqlite(normalizeReservation(row), "cancelled", at);
        return { mode, listingStatus: "published", reservation: null, inventory: datasetModel.load().materials.find((item) => item.id === passportId) };
      }
      const existing = normalizeReservation(database.prepare(
        "SELECT * FROM reservations WHERE passport_id=? AND mode='quick_publish' AND status='active'",
      ).get(passportId));
      if (existing) return { mode, listingStatus: "published", reservation: existing, inventory: datasetModel.load().materials.find((item) => item.id === passportId) };
      const current = datasetModel.load().materials.find((item) => item.id === passportId);
      requireThat(Number(current?.available_qty) > 0, "No available inventory to reserve for Quick Publish.", 409);
      const reservation = createReservationSqlite({
        user,
        passportId,
        quantityT: current.available_qty,
        mode: "quick_publish",
      });
      return { mode, listingStatus: "published", reservation, inventory: datasetModel.load().materials.find((item) => item.id === passportId) };
    });
  }

  async function publishPostgres({ user, passportId, mode }) {
    requireThat(["quick", "negotiate"].includes(mode), "Choose Quick Publish or Negotiation Publish.");
    provider(user);
    const { material, isOwner } = materialAndOwner(passportId, user);
    requireThat(isOwner, "You do not have permission to publish this passport.", 403);
    if (mode === "quick") {
      requireThat(Number(material.pricePerT) > 0, "Quick Publish requires a provider price greater than zero.", 400);
      const project = datasetModel.load().projects.find((p) => p.id === material.projectId);
      const completeness = validateQuickPublishCompleteness(material, project);
      requireThat(completeness.isValid, completeness.error || "Cannot Quick Publish incomplete passport.", 400);
    } else if (mode === "negotiate") {
      const project = datasetModel.load().projects.find((p) => p.id === material.projectId);
      const completeness = validateNegotiationPublishCompleteness(material, project);
      requireThat(completeness.isValid, completeness.error || "Cannot list incomplete passport as Open to Negotiation.", 400);
    }
    actionService.execute(user, "setMaterialListingStatusAction", [passportId, "published"]);
    let dataset = datasetModel.load();
    dataset.materials = dataset.materials.map((item) => item.id === passportId
      ? { ...item, allowNegotiation: mode !== "quick", isQuickPublished: mode === "quick" }
      : item);
    datasetModel.save(dataset);
    const at = currentTime();
    const quickRows = await reservationRows({
      postgresSql: "SELECT * FROM greenloop.reservations WHERE passport_id=$1 AND mode='quick_publish' AND status='active' FOR UPDATE",
      params: [passportId],
    });
    if (mode === "negotiate") {
      for (const row of quickRows) await releaseReservationPostgres(row, "cancelled", at);
      return { mode, listingStatus: "published", reservation: null, inventory: datasetModel.load().materials.find((item) => item.id === passportId) };
    }
    if (quickRows[0]) return { mode, listingStatus: "published", reservation: quickRows[0], inventory: datasetModel.load().materials.find((item) => item.id === passportId) };
    dataset = datasetModel.load();
    const current = dataset.materials.find((item) => item.id === passportId);
    requireThat(Number(current?.available_qty) > 0, "No available inventory to reserve for Quick Publish.", 409);
    const reservation = await createReservationPostgres({ user, passportId, quantityT: current.available_qty, mode: "quick_publish" });
    return { mode, listingStatus: "published", reservation, inventory: datasetModel.load().materials.find((item) => item.id === passportId) };
  }

  function publish(input) {
    return postgres ? publishPostgres(input) : publishSqlite(input);
  }

  function confirmBookingSqlite(input) {
    receiver(input.user);
    return runSqliteTransaction(() => {
      const reservation = normalizeReservation(database.prepare("SELECT * FROM reservations WHERE id=?").get(input.reservationId));
      requireThat(reservation, "Reservation not found.", 404);
      requireThat(reservation.userId === input.user.id, "You do not have permission to confirm this reservation.", 403);
      requireThat(reservation.mode === "buyer", "Quick Publish holds cannot be converted into a buyer booking.", 409);
      requireThat(reservation.status === "active", "This reservation has already been consumed or released.", 409);
      requireThat(Date.parse(reservation.expiresAt) > now().getTime(), "This reservation has expired.", 409);
      const { material } = materialAndOwner(reservation.passportId, input.user);
      const released = setInventory(datasetModel, material.id, releaseStock(material, reservation.quantityT));
      saveRegistryInventory([released]);
      const actionResult = actionService.execute(input.user, "directOrderMaterialAction", [{
        materialId: reservation.passportId,
        quantityT: reservation.quantityT,
        destination: input.destination,
        deliveryDate: input.deliveryDate,
        deliveryMode: input.deliveryMode,
        checkoutId: input.checkoutId,
        idempotencyKey: `reservation:${reservation.id}`,
        reservationId: reservation.id,
        ...(input.checkoutId ? { checkoutId: input.checkoutId } : {}),
      }], { reservationConfirmed: true });
      const booking = actionResult.result;
      requireThat(booking?.id, "Booking could not be created from the reservation.", 409);
      requireThat(updateReservationStatusSync(reservation, "consumed", currentTime(), booking.id), "Reservation was already consumed.", 409);
      const dataset = datasetModel.load();
      return {
        booking,
        reservation: { ...reservation, status: "consumed", bookingId: booking.id, consumedAt: currentTime() },
        inventory: dataset.materials.find((item) => item.id === material.id),
      };
    });
  }

  async function confirmBookingPostgres(input) {
    receiver(input.user);
    const reservation = await getReservation(input.reservationId);
    requireThat(reservation, "Reservation not found.", 404);
    requireThat(reservation.userId === input.user.id, "You do not have permission to confirm this reservation.", 403);
    requireThat(reservation.mode === "buyer", "Quick Publish holds cannot be converted into a buyer booking.", 409);
    requireThat(reservation.status === "active", "This reservation has already been consumed or released.", 409);
    requireThat(Date.parse(reservation.expiresAt) > now().getTime(), "This reservation has expired.", 409);
    const { material } = materialAndOwner(reservation.passportId, input.user);
    setInventory(datasetModel, material.id, releaseStock(material, reservation.quantityT));
    const actionResult = actionService.execute(input.user, "directOrderMaterialAction", [{
      materialId: reservation.passportId,
      quantityT: reservation.quantityT,
      destination: input.destination,
      deliveryDate: input.deliveryDate,
      deliveryMode: input.deliveryMode,
      checkoutId: input.checkoutId,
      idempotencyKey: `reservation:${reservation.id}`,
      reservationId: reservation.id,
      ...(input.checkoutId ? { checkoutId: input.checkoutId } : {}),
    }], { reservationConfirmed: true });
    const booking = actionResult.result;
    requireThat(booking?.id, "Booking could not be created from the reservation.", 409);
    requireThat(await updateReservationStatus(reservation, "consumed", currentTime(), booking.id), "Reservation was already consumed.", 409);
    const dataset = datasetModel.load();
    return {
      booking,
      reservation: { ...reservation, status: "consumed", bookingId: booking.id, consumedAt: currentTime() },
      inventory: dataset.materials.find((item) => item.id === material.id),
    };
  }

  function confirmOfferReservationSqlite(input) {
    return runSqliteTransaction(() => {
      receiver(input.user);
      const reservation = normalizeReservation(database.prepare("SELECT * FROM reservations WHERE id=?").get(input.reservationId));
      requireThat(reservation, "Reservation not found.", 404);
      requireThat(reservation.userId === input.user.id, "You do not have permission to use this reservation.", 403);
      requireThat(reservation.mode === "buyer" && reservation.status === "active", "This reservation is no longer active.", 409);
      requireThat(Date.parse(reservation.expiresAt) > now().getTime(), "This reservation has expired.", 409);
      requireThat(reservation.passportId === input.passportId && Math.abs(reservation.quantityT - input.quantityT) < 0.000001,
        "The reservation must match the deal material and quantity.", 409);
      const { material } = materialAndOwner(reservation.passportId, input.user);
      setInventory(datasetModel, material.id, releaseStock(material, reservation.quantityT));
      const actionResult = actionService.execute(input.user, "directOrderMaterialAction", [{
        materialId: reservation.passportId,
        demandId: input.demandId,
        offerId: input.offerId,
        quantityT: reservation.quantityT,
        agreedPricePerT: input.pricePerT,
        destination: input.destination,
        deliveryDate: input.deliveryDate,
        deliveryMode: "ex_site",
        idempotencyKey: `deal:${input.offerVersionId}`,
        reservationId: reservation.id,
      }]);
      const booking = actionResult.result;
      requireThat(booking?.id, "Booking could not be created from the offer reservation.", 409);
      requireThat(updateReservationStatusSync(reservation, "consumed", currentTime(), booking.id), "Reservation was already consumed.", 409);
      return booking;
    });
  }

  async function confirmOfferReservationPostgres(input) {
    receiver(input.user);
    const reservation = await getReservation(input.reservationId);
    requireThat(reservation, "Reservation not found.", 404);
    requireThat(reservation.userId === input.user.id, "You do not have permission to use this reservation.", 403);
    requireThat(reservation.mode === "buyer" && reservation.status === "active", "This reservation is no longer active.", 409);
    requireThat(Date.parse(reservation.expiresAt) > now().getTime(), "This reservation has expired.", 409);
    requireThat(reservation.passportId === input.passportId && Math.abs(reservation.quantityT - input.quantityT) < 0.000001,
      "The reservation must match the deal material and quantity.", 409);
    const { material } = materialAndOwner(reservation.passportId, input.user);
    setInventory(datasetModel, material.id, releaseStock(material, reservation.quantityT));
    const actionResult = actionService.execute(input.user, "directOrderMaterialAction", [{
      materialId: reservation.passportId,
      demandId: input.demandId,
      offerId: input.offerId,
      quantityT: reservation.quantityT,
      agreedPricePerT: input.pricePerT,
      destination: input.destination,
      deliveryDate: input.deliveryDate,
      deliveryMode: "ex_site",
      idempotencyKey: `deal:${input.offerVersionId}`,
      reservationId: reservation.id,
    }]);
    const booking = actionResult.result;
    requireThat(booking?.id, "Booking could not be created from the offer reservation.", 409);
    requireThat(await updateReservationStatus(reservation, "consumed", currentTime(), booking.id), "Reservation was already consumed.", 409);
    return booking;
  }

  function confirmBooking(input) {
    return postgres ? confirmBookingPostgres(input) : confirmBookingSqlite(input);
  }

  function checkoutInput({ user, checkoutId, items, destination, deliveryDate }) {
    receiver(user);
    requireThat(typeof checkoutId === "string" && /^[\w-]{8,100}$/.test(checkoutId), "A valid checkout ID is required.");
    requireThat(Array.isArray(items) && items.length > 0 && items.length <= 20, "Choose between 1 and 20 materials to order.");
    const uniqueIds = new Set();
    const normalizedItems = items.map((item) => {
      requireThat(item && typeof item === "object" && !Array.isArray(item), "Invalid checkout item.");
      requireThat(typeof item.passportId === "string" && item.passportId.length > 0, "Passport ID is required.");
      requireThat(!uniqueIds.has(item.passportId), "A material may only appear once in a checkout.");
      uniqueIds.add(item.passportId);
      return { passportId: item.passportId, quantityT: quantity(item.quantityT, "Order quantity") };
    }).sort((a, b) => a.passportId.localeCompare(b.passportId));
    requireThat(typeof destination === "string" && destination.trim().length > 0 && destination.length <= 250, "Enter a delivery or pickup destination.");
    requireThat(typeof deliveryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate), "Choose a valid delivery or pickup date.");
    return { user, checkoutId, items: normalizedItems, destination: destination.trim(), deliveryDate };
  }

  function isQuickPublished(material) {
    return material?.listingStatus === "published" &&
      material.isQuickPublished === true &&
      material.allowNegotiation === false &&
      Number(material.pricePerT) > 0;
  }

  function existingCheckout(input) {
    const dataset = datasetModel.load();
    const orders = dataset.bookings.filter((booking) => booking.checkoutId === input.checkoutId);
    if (orders.length === 0) return null;
    requireThat(orders.every((booking) => booking.receiverId === input.user.receiverId), "Checkout not found.", 404);
    const expected = [...input.items].sort((a, b) => a.passportId.localeCompare(b.passportId));
    const actual = orders.map((booking) => ({ passportId: booking.materialId, quantityT: booking.tonnesT }))
      .sort((a, b) => a.passportId.localeCompare(b.passportId));
    requireThat(
      JSON.stringify(actual) === JSON.stringify(expected),
      "This checkout ID was already used for a different order.",
      409,
    );
    return orders;
  }

  function createQuickPublishCheckoutSqlite(rawInput) {
    const input = checkoutInput(rawInput);
    return runSqliteTransaction(() => {
      const existing = existingCheckout(input);
      if (existing) return { checkoutId: input.checkoutId, orders: existing };
      for (const item of input.items) {
        const material = datasetModel.load().materials.find((candidate) => candidate.id === item.passportId);
        requireThat(isQuickPublished(material), "Only published Quick Publish materials can be purchased directly.", 409);
        requireThat(Number(item.quantityT) <= Number(material.available_qty) +
          Number(database.prepare("SELECT COALESCE(SUM(quantity_t), 0) AS quantity FROM reservations WHERE passport_id=? AND mode='quick_publish' AND status='active'").get(item.passportId)?.quantity ?? 0) + 1e-9,
        `Requested quantity exceeds available stock for ${material.name || material.type}.`, 409);
      }
      const orders = input.items.map((item) => {
        const reservation = createReservationSqlite({
          user: input.user,
          passportId: item.passportId,
          quantityT: item.quantityT,
          mode: "buyer",
          idempotencyKey: `checkout:${input.checkoutId}:${item.passportId}`,
        }, `checkout:${input.checkoutId}:${item.passportId}`);
        const confirmed = confirmBookingSqlite({
          user: input.user,
          reservationId: reservation.id,
          destination: input.destination,
          deliveryDate: input.deliveryDate,
          deliveryMode: "ex_site",
          checkoutId: input.checkoutId,
        });
        return confirmed.booking;
      });
      return { checkoutId: input.checkoutId, orders };
    });
  }

  async function createQuickPublishCheckoutPostgres(rawInput) {
    const input = checkoutInput(rawInput);
    const existing = existingCheckout(input);
    if (existing) return { checkoutId: input.checkoutId, orders: existing };
    for (const item of input.items) {
      const material = datasetModel.load().materials.find((candidate) => candidate.id === item.passportId);
      requireThat(isQuickPublished(material), "Only published Quick Publish materials can be purchased directly.", 409);
      const [quickHold] = await featureQuery(
        "SELECT COALESCE(SUM(quantity_t), 0) AS quantity FROM greenloop.reservations WHERE passport_id=$1 AND mode='quick_publish' AND status='active'",
        [item.passportId],
      );
      requireThat(Number(item.quantityT) <= Number(material.available_qty) + Number(quickHold?.quantity ?? 0) + 1e-9,
        `Requested quantity exceeds available stock for ${material.name || material.type}.`, 409);
    }
    const orders = [];
    for (const item of input.items) {
      const reservation = await createReservationPostgres({
        user: input.user,
        passportId: item.passportId,
        quantityT: item.quantityT,
        mode: "buyer",
        idempotencyKey: `checkout:${input.checkoutId}:${item.passportId}`,
      }, `checkout:${input.checkoutId}:${item.passportId}`);
      const confirmed = await confirmBookingPostgres({
        user: input.user,
        reservationId: reservation.id,
        destination: input.destination,
        deliveryDate: input.deliveryDate,
        deliveryMode: "ex_site",
        checkoutId: input.checkoutId,
      });
      orders.push(confirmed.booking);
    }
    return { checkoutId: input.checkoutId, orders };
  }

  function createQuickPublishCheckout(input) {
    return postgres
      ? createQuickPublishCheckoutPostgres(input)
      : createQuickPublishCheckoutSqlite(input);
  }

  const service = {
    initialize() {
      if (!postgres) migrateInventoryRecords(database, datasetModel);
    },
    reconcile,
    createReservation,
    publish,
    expireReservations,
    releaseAssociatedReservation,
    confirmBooking,
    createQuickPublishCheckout,
    getReservation,
    confirmOfferReservation: (input) => postgres ? confirmOfferReservationPostgres(input) : confirmOfferReservationSqlite(input),
  };
  return service;
}
