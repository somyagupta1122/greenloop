import { requireThat } from "../validation.mjs";

function dealFromRow(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    bookingId: row.booking_id,
    buyerId: row.buyer_id,
    providerId: row.provider_id,
    status: row.status,
    paymentStatus: row.payment_status,
    materialId: row.material_id,
    quantityT: Number(row.quantity_t),
  };
}

export function createOrderLogisticsService({
  database,
  featureQuery,
  datasetModel,
  userModel,
  pickupTokenService,
  transportRequestService,
  now = () => new Date(),
}) {
  const postgres = typeof featureQuery === "function";
  const currentTime = () => now().toISOString();

  function getDealSync(bookingId) {
    const row = database.prepare(`
      SELECT deals.*
      FROM deals
      WHERE deals.booking_id=?
    `).get(bookingId);
    if (!row) return undefined;
    const offer = datasetModel.load().offers.find((item) => item.id === row.offer_id);
    return dealFromRow({ ...row, material_id: offer?.passportId });
  }

  async function getDealPostgres(bookingId) {
    const [row] = await featureQuery(`
      SELECT d.*, o."passportId" AS material_id
      FROM greenloop.deals d
      JOIN greenloop.offers o ON o.id = d.offer_id
      WHERE d.booking_id=$1
    `, [bookingId]);
    return dealFromRow(row);
  }

  function authorize(deal, user) {
    requireThat(deal, "Order not found.", 404);
    requireThat(user?.id === deal.buyerId || user?.id === deal.providerId, "You are not a participant in this order.", 403);
    const role = user.id === deal.buyerId ? "receiver" : "provider";
    requireThat(user.activeWorkspace === role && user.workspaces?.includes(role), `Switch to your ${role} workspace to continue.`, 403);
  }

  function saveBookingLogistics(bookingId, fields) {
    const dataset = datasetModel.load();
    const booking = dataset.bookings.find((item) => item.id === bookingId);
    requireThat(booking, "Order not found.", 404);
    const updated = { ...booking, ...fields };
    dataset.bookings = dataset.bookings.map((item) => item.id === bookingId ? updated : item);
    datasetModel.save(dataset);
    if (!postgres) {
      database.prepare(`
        INSERT INTO order_logistics
          (booking_id, pickup_token, pickup_token_jti, pickup_token_expires_at, transport_request_id, pickup_confirmed_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(booking_id) DO UPDATE SET
          pickup_token=COALESCE(excluded.pickup_token, order_logistics.pickup_token),
          pickup_token_jti=COALESCE(excluded.pickup_token_jti, order_logistics.pickup_token_jti),
          pickup_token_expires_at=COALESCE(excluded.pickup_token_expires_at, order_logistics.pickup_token_expires_at),
          transport_request_id=COALESCE(excluded.transport_request_id, order_logistics.transport_request_id),
          pickup_confirmed_at=COALESCE(excluded.pickup_confirmed_at, order_logistics.pickup_confirmed_at),
          updated_at=excluded.updated_at
      `).run(
        bookingId,
        fields.pickupToken ?? null,
        fields.pickupTokenJti ?? null,
        fields.pickupTokenExpiresAt ?? null,
        fields.transportRequestId ?? null,
        fields.pickupConfirmedAt ?? null,
        currentTime(),
      );
    }
    return updated;
  }

  function ensureTransportRequestForBooking(bookingId) {
    const booking = datasetModel.load().bookings.find((item) => item.id === bookingId);
    requireThat(booking, "Order not found.", 404);
    if (booking.transportRequestId) return booking.transportRequestId;
    const request = transportRequestService.createRequest({ bookingId });
    saveBookingLogistics(bookingId, { transportRequestId: request.id });
    return request.id;
  }

  function issuePickupTokenSync({ bookingId, dealId }) {
    const deal = getDealSync(bookingId);
    requireThat(deal?.id === dealId && deal.status === "readyForDispatch" && deal.paymentStatus === "paid",
      "A paid, finalized deal is required before issuing a pickup token.", 409);
    const booking = datasetModel.load().bookings.find((item) => item.id === bookingId);
    requireThat(booking, "Order not found.", 404);
    if (booking.pickupToken && booking.pickupTokenJti) {
      return {
        pickupToken: booking.pickupToken,
        pickupTokenJti: booking.pickupTokenJti,
        pickupTokenExpiresAt: booking.pickupTokenExpiresAt,
      };
    }
    const issued = pickupTokenService.issue({
      bookingId,
      dealId,
      materialId: deal.materialId,
      quantityT: deal.quantityT,
    });
    saveBookingLogistics(bookingId, { pickupToken: issued.token, pickupTokenJti: issued.jti, pickupTokenExpiresAt: issued.expiresAt });
    return { pickupToken: issued.token, pickupTokenJti: issued.jti, pickupTokenExpiresAt: issued.expiresAt };
  }

  async function issuePickupTokenPostgres({ bookingId, dealId }) {
    const deal = await getDealPostgres(bookingId);
    requireThat(deal?.id === dealId && deal.status === "readyForDispatch" && deal.paymentStatus === "paid",
      "A paid, finalized deal is required before issuing a pickup token.", 409);
    const booking = datasetModel.load().bookings.find((item) => item.id === bookingId);
    requireThat(booking, "Order not found.", 404);
    if (booking.pickupToken && booking.pickupTokenJti) {
      return {
        pickupToken: booking.pickupToken,
        pickupTokenJti: booking.pickupTokenJti,
        pickupTokenExpiresAt: booking.pickupTokenExpiresAt,
      };
    }
    const issued = pickupTokenService.issue({
      bookingId,
      dealId,
      materialId: deal.materialId,
      quantityT: deal.quantityT,
    });
    saveBookingLogistics(bookingId, { pickupToken: issued.token, pickupTokenJti: issued.jti, pickupTokenExpiresAt: issued.expiresAt });
    return { pickupToken: issued.token, pickupTokenJti: issued.jti, pickupTokenExpiresAt: issued.expiresAt };
  }

  function getOrderSync({ orderId, user }) {
    const booking = datasetModel.load().bookings.find((item) => item.id === orderId);
    const deal = getDealSync(orderId);
    authorize(deal, user);
    requireThat(booking, "Order not found.", 404);
    return { order: booking, deal };
  }

  async function getOrderPostgres({ orderId, user }) {
    const booking = datasetModel.load().bookings.find((item) => item.id === orderId);
    const deal = await getDealPostgres(orderId);
    authorize(deal, user);
    requireThat(booking, "Order not found.", 404);
    return { order: booking, deal };
  }

  function requestTransportSync({ orderId, user }) {
    const deal = getDealSync(orderId);
    authorize(deal, user);
    const requestId = ensureTransportRequestForBooking(orderId);
    return { transportRequestId: requestId };
  }

  async function requestTransportPostgres({ orderId, user }) {
    const deal = await getDealPostgres(orderId);
    authorize(deal, user);
    const requestId = ensureTransportRequestForBooking(orderId);
    return { transportRequestId: requestId };
  }

  function verifyPickupSync(token) {
    return datasetModel.transaction(() => {
      const claims = pickupTokenService.verify(token);
      const booking = datasetModel.load().bookings.find((item) => item.id === claims.bookingId);
      requireThat(booking && booking.pickupToken === token && booking.pickupTokenJti === claims.jti,
        "Pickup token is not active for this order.", 401);
      const deal = getDealSync(booking.id);
      requireThat(deal?.id === claims.dealId && deal.status === "readyForDispatch" && deal.paymentStatus === "paid",
        "Order is not eligible for pickup confirmation.", 409);
      requireThat(!booking.pickupConfirmedAt, "Pickup has already been confirmed.", 409);
      const pickupConfirmedAt = currentTime();
      const updated = saveBookingLogistics(booking.id, { pickupConfirmedAt });
      return { confirmed: true, bookingId: booking.id, pickupConfirmedAt: updated.pickupConfirmedAt };
    });
  }

  async function verifyPickupPostgres(token) {
    const claims = pickupTokenService.verify(token);
    const booking = datasetModel.load().bookings.find((item) => item.id === claims.bookingId);
    requireThat(booking && booking.pickupToken === token && booking.pickupTokenJti === claims.jti,
      "Pickup token is not active for this order.", 401);
    const deal = await getDealPostgres(booking.id);
    requireThat(deal?.id === claims.dealId && deal.status === "readyForDispatch" && deal.paymentStatus === "paid",
      "Order is not eligible for pickup confirmation.", 409);
    requireThat(!booking.pickupConfirmedAt, "Pickup has already been confirmed.", 409);
    const pickupConfirmedAt = currentTime();
    const updated = saveBookingLogistics(booking.id, { pickupConfirmedAt });
    return { confirmed: true, bookingId: booking.id, pickupConfirmedAt: updated.pickupConfirmedAt };
  }

  return {
    ensureTransportRequestForBooking,
    issuePickupToken: (input) => postgres ? issuePickupTokenPostgres(input) : issuePickupTokenSync(input),
    getOrder: (input) => postgres ? getOrderPostgres(input) : getOrderSync(input),
    requestTransport: (input) => postgres ? requestTransportPostgres(input) : requestTransportSync(input),
    verifyPickup: (token) => postgres ? verifyPickupPostgres(token) : verifyPickupSync(token),
  };
}
