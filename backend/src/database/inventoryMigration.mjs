function roundQuantity(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function verifiedQuantity(dataset, materialId) {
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

function unlinkedBookingReservations(dataset, materialId) {
  return dataset.bookings
    .filter((booking) => booking.materialId === materialId && !booking.reservationId && booking.status !== "cancelled")
    .reduce((sum, booking) => {
      const verified = dataset.verifications
        .filter((record) => record.bookingId === booking.id && record.status === "verified")
        .reduce((accepted, record) => accepted + Number(record.acceptedT || 0), 0);
      return sum + Math.max(0, Number(booking.tonnesT || 0) - verified);
    }, 0);
}

export function inventoryValues(dataset, material) {
  const total = Number(material.total_qty);
  const reserved = Number(material.reserved_qty);
  const sold = Number(material.sold_qty);
  const available = Number(material.available_qty);
  const hasSavedInventory = [total, reserved, sold, available].every(Number.isFinite) &&
    total >= 0 && reserved >= 0 && sold >= 0 && available >= 0 &&
    Math.abs(total - reserved - sold - available) < 0.000001;
  if (hasSavedInventory) {
    return {
      total_qty: roundQuantity(total),
      available_qty: roundQuantity(available),
      reserved_qty: roundQuantity(reserved),
      sold_qty: roundQuantity(sold),
    };
  }

  const soldQty = verifiedQuantity(dataset, material.id) + linkedReservationSales(dataset, material.id);
  const reservedQty = unlinkedBookingReservations(dataset, material.id);
  const totalQty = Math.max(Number(material.quantityT) || 0, soldQty + reservedQty);
  return {
    total_qty: roundQuantity(totalQty),
    available_qty: roundQuantity(totalQty - reservedQty - soldQty),
    reserved_qty: roundQuantity(reservedQty),
    sold_qty: roundQuantity(soldQty),
  };
}

export function migrateInventoryRecords(db, datasetModel) {
  datasetModel.transaction(() => {
    const dataset = datasetModel.load();
    dataset.materials = dataset.materials.map((material) => {
      const inventory = inventoryValues(dataset, material);
      db.prepare(`
        INSERT OR IGNORE INTO material_passports (id, version, created_at, updated_at)
        VALUES (?, 1, ?, ?)
      `).run(material.id, material.surveyedAt || new Date().toISOString(), material.surveyedAt || new Date().toISOString());
      db.prepare(`
        UPDATE material_passports
        SET total_qty=?, available_qty=?, reserved_qty=?, sold_qty=?
        WHERE id=?
      `).run(inventory.total_qty, inventory.available_qty, inventory.reserved_qty, inventory.sold_qty, material.id);
      return { ...material, ...inventory };
    });
    datasetModel.save(dataset);
  });
}
