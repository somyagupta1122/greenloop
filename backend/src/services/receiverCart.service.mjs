import { randomUUID } from "node:crypto";
import { requireThat } from "../validation.mjs";

function parseQuantity(value) {
  const parsed = Number(value);
  requireThat(Number.isFinite(parsed) && parsed > 0, "Quantity must be greater than zero.");
  return Math.round(parsed * 1_000_000) / 1_000_000;
}

export function createReceiverCartService({
  database,
  featureQuery,
  datasetModel,
  userModel,
  paymentModel,
  inventoryService,
  actionService,
  postgres = false,
  now = () => new Date(),
}) {
  const requireReceiver = (user) => {
    requireThat(user?.id, "Please sign in to continue.", 401);
    requireThat(user.workspaces?.includes("receiver") && user.activeWorkspace === "receiver", "Switch to your receiver workspace to use the cart.", 403);
    if (!user.receiverId) {
      const dataset = datasetModel.load();
      const existing = dataset.receivers.find(r => datasetModel.ownerId(r.id) === user.id) || dataset.receivers[0];
      user.receiverId = existing?.id || "REC-APEX-001";
      try { userModel.updateProfile(user); } catch {}
    }
  };

  const quickPublish = (material) => material?.listingStatus === "published" &&
    material.isQuickPublished === true &&
    material.allowNegotiation === false &&
    Number(material.pricePerT) > 0;

  async function cartRows(userId) {
    if (!postgres) {
      return database.prepare(
        "SELECT passport_id, quantity_t, created_at, updated_at FROM receiver_cart_items WHERE user_id=? ORDER BY created_at, passport_id",
      ).all(userId);
    }
    return featureQuery(
      "SELECT passport_id, quantity_t, created_at, updated_at FROM greenloop.receiver_cart_items WHERE user_id=$1 ORDER BY created_at, passport_id",
      [userId],
    );
  }

  async function quickPublishHoldQuantity(passportId) {
    if (!postgres) {
      return Number(database.prepare(
        "SELECT COALESCE(SUM(quantity_t), 0) AS quantity FROM reservations WHERE passport_id=? AND mode='quick_publish' AND status='active'",
      ).get(passportId)?.quantity ?? 0);
    }
    const [row] = await featureQuery(
      "SELECT COALESCE(SUM(quantity_t), 0) AS quantity FROM greenloop.reservations WHERE passport_id=$1 AND mode='quick_publish' AND status='active'",
      [passportId],
    );
    return Number(row?.quantity ?? 0);
  }

  async function availableForPurchase(material) {
    return Math.max(0, Number(material.available_qty ?? 0) + await quickPublishHoldQuantity(material.id));
  }

  async function materialDetails(material, quantityT) {
    const project = datasetModel.load().projects.find((item) => item.id === material.projectId);
    const providerId = datasetModel.ownerId(material.id);
    const provider = providerId ? userModel.publicContact(providerId)?.profile : undefined;
    return {
      passportId: material.id,
      quantityT: Number(quantityT),
      name: material.name || material.type,
      materialType: material.type,
      pricePerT: Number(material.pricePerT),
      availableT: await availableForPurchase(material),
      providerName: provider?.organization || provider?.name || "Provider",
      location: project?.location || provider?.location || "Location not listed",
      projectName: project?.name,
      grade: material.grade,
      condition: material.condition,
      originalUnit: material.originalUnit || "tonnes",
      coverImage: material.coverImage || material.image || material.photoUrl || (Array.isArray(material.evidence) ? material.evidence.find((e) => e && typeof e.ref === "string" && e.ref.trim().length > 0)?.ref : undefined),
      evidence: material.evidence ?? [],
      specifications: material.specifications ?? {},
      specificationBadges: material.specificationBadges ?? [],
      verificationStatus: material.verificationStatus,
      listingStatus: material.listingStatus,
      isQuickPublished: Boolean(material.isQuickPublished),
      allowNegotiation: material.allowNegotiation,
    };
  }

  async function buildCart(user) {
    requireReceiver(user);
    const dataset = datasetModel.load();
    const lines = await cartRows(user.id);
    const items = [];
    for (const line of lines) {
      const material = dataset.materials.find((candidate) => candidate.id === line.passport_id && !candidate.archivedAt);
      if (!material || !quickPublish(material)) continue;
      items.push(await materialDetails(material, Number(line.quantity_t)));
    }
    const subtotal = items.reduce((total, item) => total + item.quantityT * item.pricePerT, 0);
    return {
      items,
      itemCount: items.length,
      totalQuantityT: items.reduce((total, item) => total + item.quantityT, 0),
      subtotal: Math.round(subtotal * 100) / 100,
      currency: "INR",
    };
  }

  async function validateCartItem(user, passportId, quantityT) {
    requireReceiver(user);
    requireThat(typeof passportId === "string" && passportId.length > 0 && passportId.length <= 250, "A valid passport ID is required.");
    const material = datasetModel.load().materials.find((candidate) => candidate.id === passportId && !candidate.archivedAt);
    requireThat(material && quickPublish(material), "Only published Quick Publish materials can be added to the cart.", 409);
    requireThat(datasetModel.ownerId(passportId) !== user.id, "You cannot purchase your own material.", 403);
    requireThat(!material.availableFrom || material.availableFrom <= new Date(now()).toISOString().slice(0, 10),
      "This material is not available yet.", 409);
    const availableT = await availableForPurchase(material);
    requireThat(quantityT <= availableT + 1e-9, `Only ${availableT.toFixed(3)} tonnes are currently available.`, 409);
    return { material, availableT };
  }

  async function addItem(user, input = {}) {
    const passportId = input.passportId || input.materialId;
    const quantityT = parseQuantity(input.quantityT);
    const { availableT } = await validateCartItem(user, passportId, quantityT);
    const current = (await cartRows(user.id)).find((line) => line.passport_id === passportId);
    const nextQuantity = Math.round(((Number(current?.quantity_t ?? 0) + quantityT) * 1_000_000)) / 1_000_000;
    requireThat(nextQuantity <= availableT + 1e-9, `Only ${availableT.toFixed(3)} tonnes are currently available.`, 409);
    const at = now().toISOString();
    if (!postgres) {
      database.prepare(`
        INSERT INTO receiver_cart_items (user_id, passport_id, quantity_t, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id, passport_id) DO UPDATE SET quantity_t=excluded.quantity_t, updated_at=excluded.updated_at
      `).run(user.id, passportId, nextQuantity, current?.created_at ?? at, at);
    } else {
      await featureQuery(`
        INSERT INTO greenloop.receiver_cart_items (user_id, passport_id, quantity_t, created_at, updated_at)
        VALUES ($1, $2, $3, COALESCE((SELECT created_at FROM greenloop.receiver_cart_items WHERE user_id=$1 AND passport_id=$2), $4), $4)
        ON CONFLICT(user_id, passport_id) DO UPDATE SET quantity_t=EXCLUDED.quantity_t, updated_at=EXCLUDED.updated_at
      `, [user.id, passportId, nextQuantity, at]);
    }
    return buildCart(user);
  }

  async function setItem(user, input = {}) {
    const passportId = input.passportId || input.materialId;
    const quantityT = parseQuantity(input.quantityT);
    await validateCartItem(user, passportId, quantityT);
    const at = now().toISOString();
    if (!postgres) {
      database.prepare(`
        INSERT INTO receiver_cart_items (user_id, passport_id, quantity_t, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id, passport_id) DO UPDATE SET quantity_t=excluded.quantity_t, updated_at=excluded.updated_at
      `).run(user.id, passportId, quantityT, at, at);
    } else {
      await featureQuery(`
        INSERT INTO greenloop.receiver_cart_items (user_id, passport_id, quantity_t, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $4)
        ON CONFLICT(user_id, passport_id) DO UPDATE SET quantity_t=EXCLUDED.quantity_t, updated_at=EXCLUDED.updated_at
      `, [user.id, passportId, quantityT, at]);
    }
    return buildCart(user);
  }

  async function removeItem(user, passportId) {
    requireReceiver(user);
    requireThat(typeof passportId === "string" && passportId.length > 0 && passportId.length <= 250, "A valid passport ID is required.");
    if (!postgres) database.prepare("DELETE FROM receiver_cart_items WHERE user_id=? AND passport_id=?").run(user.id, passportId);
    else await featureQuery("DELETE FROM greenloop.receiver_cart_items WHERE user_id=$1 AND passport_id=$2", [user.id, passportId]);
    return buildCart(user);
  }

  async function clearCart(user) {
    requireReceiver(user);
    if (!postgres) database.prepare("DELETE FROM receiver_cart_items WHERE user_id=?").run(user.id);
    else await featureQuery("DELETE FROM greenloop.receiver_cart_items WHERE user_id=$1", [user.id]);
  }

  async function checkout(user, input) {
    requireReceiver(user);
    requireThat(input && typeof input === "object" && !Array.isArray(input), "Invalid checkout request.");
    const mode = input.mode;
    requireThat(mode === "cart" || mode === "buy_now", "Choose cart checkout or Buy Now.");
    const checkoutId = typeof input.checkoutId === "string" ? input.checkoutId : randomUUID();
    const existingOrders = datasetModel.load().bookings.filter((booking) => booking.checkoutId === checkoutId);
    if (existingOrders.length) {
      requireThat(existingOrders.every((booking) => booking.receiverId === user.receiverId), "Checkout not found.", 404);
    }
    let items;
    if (mode === "cart") {
      if (Array.isArray(input.items) && input.items.length > 0) {
        items = input.items.map((item) => ({
          passportId: item?.passportId || item?.materialId,
          quantityT: Number(item?.quantityT),
        }));
      } else {
        items = existingOrders.length ? existingOrders.map((booking) => ({
          passportId: booking.materialId,
          quantityT: booking.tonnesT,
        })) : (await cartRows(user.id)).map((row) => ({
          passportId: row.passport_id,
          quantityT: Number(row.quantity_t),
        }));
      }
      requireThat(items.length > 0, "Your cart is empty.", 409);
    } else {
      requireThat(Array.isArray(input.items) && input.items.length === 1, "Buy Now requires exactly one material.");
      items = input.items.map((item) => ({
        passportId: item?.passportId || item?.materialId,
        quantityT: item?.quantityT,
      }));
    }
    const result = await inventoryService.createQuickPublishCheckout({
      user,
      checkoutId,
      items,
      destination: input.destination || user.location || "Provider pickup",
      deliveryDate: input.deliveryDate || new Date(now().getTime() + 5 * 86400000).toISOString().slice(0, 10),
    });
    const payments = result.orders.map((booking) => {
      const existing = paymentModel.latestForBooking(booking.id);
      if (existing && ["pending", "paid", "adjustment", "disputed"].includes(existing.paymentStatus)) return existing;
      const attemptResult = actionService.execute(user, "createPaymentAttemptAction", [{
        bookingId: booking.id,
        method: "upi",
        simulateOutcome: "manual",
      }]);
      return attemptResult.result;
    });
    if (mode === "cart") {
      if (Array.isArray(input.items) && input.items.length > 0) {
        for (const it of items) {
          await removeItem(user, it.passportId).catch(() => {});
        }
      } else {
        await clearCart(user);
      }
    } else if (mode === "buy_now" && items.length === 1) {
      await removeItem(user, items[0].passportId).catch(() => {});
    }
    const totalAmount = result.orders.reduce((total, booking) =>
      total + booking.tonnesT * Number(booking.agreedPricePerT || 0), 0);
    return {
      checkoutId: result.checkoutId,
      orders: result.orders,
      payments,
      itemCount: result.orders.length,
      totalAmount: Math.round(totalAmount * 100) / 100,
      currency: "INR",
      paymentStatus: payments.every((payment) => payment?.paymentStatus === "paid") ? "paid" : "pending",
      paymentProvider: "mock",
      paymentNote: "Payment remains pending until the existing payment provider confirms it.",
    };
  }

  return { buildCart, addItem, setItem, removeItem, clearCart, checkout };
}
