import { randomUUID } from "node:crypto";
import { number, requireThat, text } from "../validation.mjs";
import { availableT } from "../../../shared/domain/capacity.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

function iso(value) {
  return value instanceof Date ? value.toISOString() : value;
}

function dealFromRow(row) {
  return row && {
    id: row.id,
    offerId: row.offer_id,
    offerVersionId: row.offer_version_id,
    bookingId: row.booking_id,
    buyerId: row.buyer_id,
    providerId: row.provider_id,
    quantityT: Number(row.quantity_t),
    pricePerT: Number(row.price_per_t),
    status: row.status,
    paymentStatus: row.payment_status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function amendmentFromRow(row) {
  return row && {
    id: row.id,
    dealId: row.deal_id,
    version: Number(row.version),
    proposedBy: row.proposed_by,
    quantityT: Number(row.quantity_t),
    pricePerT: Number(row.price_per_t),
    status: row.status,
    ...(row.buyer_approved_at ? { buyerApprovedAt: iso(row.buyer_approved_at) } : {}),
    ...(row.provider_approved_at ? { providerApprovedAt: iso(row.provider_approved_at) } : {}),
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
  };
}

export function createDealService({
  database,
  featureQuery,
  datasetModel,
  userModel,
  actionService,
  inventoryService,
  paymentService,
  orderLogisticsService,
  now = () => new Date(),
}) {
  const postgres = typeof featureQuery === "function";
  const currentTime = () => now().toISOString();
  const transaction = (operation) => postgres ? operation() : datasetModel.transaction(operation);

  function getDealSync(id) {
    return dealFromRow(database.prepare("SELECT * FROM deals WHERE id=?").get(id));
  }

  async function getDealPostgres(id) {
    const [row] = await featureQuery("SELECT * FROM greenloop.deals WHERE id=$1", [id]);
    return dealFromRow(row);
  }

  function getForUserSync({ dealId, user }) {
    const deal = getDealSync(dealId);
    authorize(deal, user);
    return { deal, booking: datasetModel.load().bookings.find((item) => item.id === deal.bookingId) };
  }

  async function getForUserPostgres({ dealId, user }) {
    const deal = await getDealPostgres(dealId);
    authorize(deal, user);
    return { deal, booking: datasetModel.load().bookings.find((item) => item.id === deal.bookingId) };
  }

  function authorize(deal, user) {
    requireThat(deal, "Deal not found.", 404);
    requireThat(user?.id === deal.buyerId || user?.id === deal.providerId, "You are not a participant in this deal.", 403);
    const role = user.id === deal.buyerId ? "receiver" : "provider";
    requireThat(user.activeWorkspace === role && user.workspaces?.includes(role), `Switch to your ${role} workspace to continue.`, 403);
    return role;
  }

  function insertDealSync(deal) {
    database.prepare(`
      INSERT INTO deals
        (id, offer_id, offer_version_id, booking_id, buyer_id, provider_id, quantity_t, price_per_t, status, payment_status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(deal.id, deal.offerId, deal.offerVersionId, deal.bookingId, deal.buyerId, deal.providerId, deal.quantityT, deal.pricePerT, deal.status, deal.paymentStatus, deal.createdAt, deal.updatedAt);
    return deal;
  }

  async function insertDealPostgres(deal) {
    await featureQuery(`
      INSERT INTO greenloop.deals
        (id, offer_id, offer_version_id, booking_id, buyer_id, provider_id, quantity_t, price_per_t, status, payment_status, created_at, updated_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    `, [deal.id, deal.offerId, deal.offerVersionId, deal.bookingId, deal.buyerId, deal.providerId, deal.quantityT, deal.pricePerT, deal.status, deal.paymentStatus, deal.createdAt, deal.updatedAt]);
    return deal;
  }

  function prepareBooking(context, version) {
    requireThat(version.status === "approved" && version.buyerApprovedAt && version.providerApprovedAt, "Both parties must approve the same offer version.", 409);
    const duplicate = postgres ? null : database.prepare("SELECT id FROM deals WHERE offer_id=?").get(context.offer.id);
    requireThat(!duplicate, "A deal already exists for this offer.", 409);
    const dataset = datasetModel.load();
    const demand = dataset.demands.find((item) => item.id === context.offer.demandId);
    const material = dataset.materials.find((item) => item.id === context.offer.passportId);
    requireThat(demand && material && !demand.archivedAt && !material.archivedAt, "The request or material is no longer available.", 409);
    const alreadyBooked = dataset.bookings
      .filter((booking) => booking.demandId === demand.id && booking.status !== "cancelled")
      .reduce((sum, booking) => sum + Number(booking.tonnesT || 0), 0);
    requireThat(version.quantityT <= demand.requiredT - alreadyBooked + 1e-9, "Offer quantity exceeds remaining request quantity.", 409);
    const receiver = userModel.findProfileById(context.buyerId);
    requireThat(receiver, "Receiver account is not available.", 409);
    const receiverActor = { ...receiver, activeWorkspace: "receiver", workspaces: [...new Set([...(receiver.workspaces ?? []), "receiver"])] };
    const bookingInput = {
      materialId: material.id,
      demandId: demand.id,
      offerId: context.offer.id,
      quantityT: version.quantityT,
      agreedPricePerT: version.pricePerT,
      destination: version.destination,
      deliveryDate: version.deliveryDate,
      deliveryMode: "ex_site",
      idempotencyKey: `deal:${version.id}`,
    };
    return { receiverActor, bookingInput };
  }

  function saveDeal(context, version, booking) {
    const transportRequestId = orderLogisticsService.ensureTransportRequestForBooking(booking.id);
    const at = currentTime();
    const deal = {
      id: randomUUID(),
      offerId: context.offer.id,
      offerVersionId: version.id,
      bookingId: booking.id,
      buyerId: context.buyerId,
      providerId: context.providerId,
      quantityT: version.quantityT,
      pricePerT: version.pricePerT,
      status: "awaiting_payment",
      paymentStatus: "awaiting",
      createdAt: at,
      updatedAt: at,
    };
    const latest = datasetModel.load();
    latest.bookings = latest.bookings.map((item) => item.id === booking.id
      ? { ...item, transportRequestId }
      : item);
    latest.offers = latest.offers.map((offer) => offer.id === context.offer.id
      ? { ...offer, status: "accepted", agreedPricePerT: version.pricePerT }
      : offer);
    datasetModel.save(latest);
    return deal;
  }

  function createBooking(context, version) {
    const { receiverActor, bookingInput } = prepareBooking(context, version);
    const booking = version.reservationId
      ? inventoryService.confirmOfferReservation({
        ...bookingInput,
        reservationId: version.reservationId,
        passportId: bookingInput.materialId,
        quantityT: version.quantityT,
        pricePerT: version.pricePerT,
        offerVersionId: version.id,
        user: receiverActor,
      })
      : actionService.execute(receiverActor, "directOrderMaterialAction", [bookingInput]).result;
    requireThat(booking?.id, "The booking could not be created for this deal.", 409);
    return { deal: saveDeal(context, version, booking), booking };
  }

  async function createBookingPostgres(context, version) {
    const { receiverActor, bookingInput } = prepareBooking(context, version);
    const booking = version.reservationId
      ? await inventoryService.confirmOfferReservation({
        ...bookingInput,
        reservationId: version.reservationId,
        passportId: bookingInput.materialId,
        quantityT: version.quantityT,
        pricePerT: version.pricePerT,
        offerVersionId: version.id,
        user: receiverActor,
      })
      : actionService.execute(receiverActor, "directOrderMaterialAction", [bookingInput]).result;
    requireThat(booking?.id, "The booking could not be created for this deal.", 409);
    return { deal: saveDeal(context, version, booking), booking };
  }

  function finalizeSqlite(context) {
    const duplicate = database.prepare("SELECT * FROM deals WHERE offer_id=?").get(context.offer.id);
    requireThat(!duplicate, "A deal already exists for this offer.", 409);
    const { deal } = createBooking(context, context.version);
    return insertDealSync(deal);
  }

  async function finalizePostgres(context) {
    const [duplicate] = await featureQuery("SELECT id FROM greenloop.deals WHERE offer_id=$1", [context.offer.id]);
    requireThat(!duplicate, "A deal already exists for this offer.", 409);
    const { deal } = await createBookingPostgres(context, context.version);
    return insertDealPostgres(deal);
  }

  function insertAmendmentSync(row) {
    database.prepare(`
      INSERT INTO deal_amendments
        (id, deal_id, version, proposed_by, quantity_t, price_per_t, status, buyer_approved_at, provider_approved_at, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
    `).run(row.id, row.dealId, row.version, row.proposedBy, row.quantityT, row.pricePerT, row.buyerApprovedAt, row.providerApprovedAt, row.createdAt, row.expiresAt);
    return row;
  }

  async function insertAmendmentPostgres(row) {
    await featureQuery(`
      INSERT INTO greenloop.deal_amendments
        (id, deal_id, version, proposed_by, quantity_t, price_per_t, status, buyer_approved_at, provider_approved_at, created_at, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8,$9,$10)
    `, [row.id, row.dealId, row.version, row.proposedBy, row.quantityT, row.pricePerT, row.buyerApprovedAt, row.providerApprovedAt, row.createdAt, row.expiresAt]);
    return row;
  }

  function createAmendment({ dealId, user, input }) {
    const deal = getDealSync(dealId);
    const role = authorize(deal, user);
    requireThat(deal.status === "awaiting_payment" && ["awaiting", "failed"].includes(deal.paymentStatus), "This deal can no longer be amended.", 409);
    const quantityT = number(input.quantityT, "amended quantity");
    const pricePerT = number(input.pricePerT, "amended price per tonne");
    const expiry = input.expiresAt === undefined ? new Date(now().getTime() + DAY_MS) : new Date(input.expiresAt);
    requireThat(!Number.isNaN(expiry.getTime()) && expiry.getTime() > now().getTime(), "Amendment expiry must be in the future.");
    const expiresAt = expiry.toISOString();
    const version = Number(database.prepare("SELECT COALESCE(MAX(version),0)+1 AS version FROM deal_amendments WHERE deal_id=?").get(dealId).version);
    const createdAt = currentTime();
    const row = {
      id: randomUUID(),
      dealId,
      version,
      proposedBy: user.id,
      quantityT,
      pricePerT,
      status: "pending",
      buyerApprovedAt: role === "receiver" ? createdAt : null,
      providerApprovedAt: role === "provider" ? createdAt : null,
      createdAt,
      expiresAt,
    };
    const pending = database.prepare("SELECT id FROM deal_amendments WHERE deal_id=? AND status='pending'").get(dealId);
    requireThat(!pending, "Resolve the current amendment before proposing another.", 409);
    return insertAmendmentSync(row);
  }

  async function createAmendmentPostgres({ dealId, user, input }) {
    const deal = await getDealPostgres(dealId);
    const role = authorize(deal, user);
    requireThat(deal.status === "awaiting_payment" && ["awaiting", "failed"].includes(deal.paymentStatus), "This deal can no longer be amended.", 409);
    const quantityT = number(input.quantityT, "amended quantity");
    const pricePerT = number(input.pricePerT, "amended price per tonne");
    const parsedExpiry = input.expiresAt === undefined ? new Date(now().getTime() + DAY_MS) : new Date(input.expiresAt);
    requireThat(!Number.isNaN(parsedExpiry.getTime()) && parsedExpiry.getTime() > now().getTime(), "Amendment expiry must be in the future.");
    const expiresAt = parsedExpiry.toISOString();
    const [versionRow] = await featureQuery("SELECT COALESCE(MAX(version),0)+1 AS version FROM greenloop.deal_amendments WHERE deal_id=$1", [dealId]);
    const createdAt = currentTime();
    const row = {
      id: randomUUID(),
      dealId,
      version: Number(versionRow.version),
      proposedBy: user.id,
      quantityT,
      pricePerT,
      status: "pending",
      buyerApprovedAt: role === "receiver" ? createdAt : null,
      providerApprovedAt: role === "provider" ? createdAt : null,
      createdAt,
      expiresAt,
    };
    const [pending] = await featureQuery("SELECT id FROM greenloop.deal_amendments WHERE deal_id=$1 AND status='pending'", [dealId]);
    requireThat(!pending, "Resolve the current amendment before proposing another.", 409);
    return insertAmendmentPostgres(row);
  }

  function getAmendmentSync(dealId, amendmentId) {
    return amendmentFromRow(database.prepare("SELECT * FROM deal_amendments WHERE deal_id=? AND id=?").get(dealId, amendmentId));
  }

  async function getAmendmentPostgres(dealId, amendmentId) {
    const [row] = await featureQuery("SELECT * FROM greenloop.deal_amendments WHERE deal_id=$1 AND id=$2", [dealId, amendmentId]);
    return amendmentFromRow(row);
  }

  function applyAmendment(deal, amendment) {
    const previous = datasetModel.load();
    const booking = previous.bookings.find((item) => item.id === deal.bookingId);
    requireThat(booking && booking.status === "confirmed", "The deal booking is no longer amendable.", 409);
    const material = previous.materials.find((item) => item.id === booking.materialId);
    requireThat(material, "Deal material is no longer available.", 409);
    requireThat(amendment.quantityT <= booking.tonnesT + Number(material.available_qty ?? 0) + 1e-9, "The amended quantity exceeds available inventory.", 409);
    const demand = previous.demands.find((item) => item.id === booking.demandId);
    if (demand) {
      const committedOther = previous.bookings
        .filter((item) => item.demandId === demand.id && item.id !== booking.id && item.status !== "cancelled")
        .reduce((sum, item) => sum + Number(item.tonnesT || 0), 0);
      requireThat(amendment.quantityT <= demand.requiredT - committedOther + 1e-9, "The amended quantity exceeds remaining request quantity.", 409);
    }
    if (booking.slotId) {
      const slot = previous.slots.find((item) => item.id === booking.slotId);
      requireThat(slot && amendment.quantityT <= availableT(slot, previous.bookings) + booking.tonnesT + 1e-9, "The amended quantity exceeds receiving capacity.", 409);
    }
    const next = {
      ...previous,
      bookings: previous.bookings.map((item) => item.id === booking.id
        ? { ...item, tonnesT: amendment.quantityT, agreedPricePerT: amendment.pricePerT }
        : item),
    };
    inventoryService.reconcile(previous, next);
    datasetModel.save(next);
  }

  function approveAmendment({ dealId, amendmentId, user, version }) {
    return transaction(() => {
      const deal = getDealSync(dealId);
      const role = authorize(deal, user);
      requireThat(deal.status === "awaiting_payment" && ["awaiting", "failed"].includes(deal.paymentStatus), "This deal can no longer be amended.", 409);
      const amendment = getAmendmentSync(dealId, amendmentId);
      requireThat(Number.isInteger(version) && version > 0, "A valid amendment version is required.");
      requireThat(amendment && amendment.version === version, "Only the exact current amendment version can be approved.", 409);
      requireThat(amendment.status === "pending" && Date.parse(amendment.expiresAt) > now().getTime(), "This amendment has expired or is no longer active.", 409);
      const column = role === "receiver" ? "buyer_approved_at" : "provider_approved_at";
      const result = database.prepare(`UPDATE deal_amendments SET ${column}=? WHERE id=? AND status='pending' AND ${column} IS NULL`)
        .run(currentTime(), amendment.id);
      requireThat(result.changes === 1, "You have already approved this amendment.", 409);
      const updated = getAmendmentSync(dealId, amendmentId);
      if (!updated.buyerApprovedAt || !updated.providerApprovedAt) return { amendment: updated, deal };
      applyAmendment(deal, updated);
      database.prepare("UPDATE deal_amendments SET status='approved' WHERE id=? AND status='pending'").run(amendment.id);
      database.prepare("UPDATE deals SET quantity_t=?, price_per_t=?, updated_at=? WHERE id=?")
        .run(updated.quantityT, updated.pricePerT, currentTime(), deal.id);
      return { amendment: { ...updated, status: "approved" }, deal: { ...deal, quantityT: updated.quantityT, pricePerT: updated.pricePerT, updatedAt: currentTime() } };
    });
  }

  async function approveAmendmentPostgres({ dealId, amendmentId, user, version }) {
    const deal = await getDealPostgres(dealId);
    const role = authorize(deal, user);
    requireThat(deal.status === "awaiting_payment" && ["awaiting", "failed"].includes(deal.paymentStatus), "This deal can no longer be amended.", 409);
    const amendment = await getAmendmentPostgres(dealId, amendmentId);
    requireThat(Number.isInteger(version) && version > 0, "A valid amendment version is required.");
    requireThat(amendment && amendment.version === version, "Only the exact current amendment version can be approved.", 409);
    requireThat(amendment.status === "pending" && Date.parse(amendment.expiresAt) > now().getTime(), "This amendment has expired or is no longer active.", 409);
    const column = role === "receiver" ? "buyer_approved_at" : "provider_approved_at";
    const rows = await featureQuery(`UPDATE greenloop.deal_amendments SET ${column}=$1 WHERE id=$2 AND status='pending' AND ${column} IS NULL RETURNING id`, [currentTime(), amendment.id]);
    requireThat(rows.length === 1, "You have already approved this amendment.", 409);
    const updated = await getAmendmentPostgres(dealId, amendmentId);
    if (!updated.buyerApprovedAt || !updated.providerApprovedAt) return { amendment: updated, deal };
    applyAmendment(deal, updated);
    await featureQuery("UPDATE greenloop.deal_amendments SET status='approved' WHERE id=$1 AND status='pending'", [amendment.id]);
    await featureQuery("UPDATE greenloop.deals SET quantity_t=$1, price_per_t=$2, updated_at=$3 WHERE id=$4", [updated.quantityT, updated.pricePerT, currentTime(), deal.id]);
    return { amendment: { ...updated, status: "approved" }, deal: { ...deal, quantityT: updated.quantityT, pricePerT: updated.pricePerT, updatedAt: currentTime() } };
  }

  function initiatePayment({ dealId, user, method, simulateOutcome }) {
    return transaction(() => {
      const deal = getDealSync(dealId);
      authorize(deal, user);
      requireThat(user.id === deal.buyerId, "Only the buyer can initiate deal payment.", 403);
      requireThat(deal.status === "awaiting_payment" && ["awaiting", "failed"].includes(deal.paymentStatus), "This deal is not awaiting payment.", 409);
      const booking = datasetModel.load().bookings.find((item) => item.id === deal.bookingId);
      requireThat(booking, "Deal booking not found.", 404);
      const attempt = paymentService.createAttempt({ booking, dataset: datasetModel.load(), user, method, simulateOutcome });
      database.prepare("UPDATE deals SET payment_status='pending', updated_at=? WHERE id=?").run(currentTime(), deal.id);
      return { deal: { ...deal, paymentStatus: "pending", updatedAt: currentTime() }, payment: attempt, escrow: false };
    });
  }

  async function initiatePaymentPostgres({ dealId, user, method, simulateOutcome }) {
    const deal = await getDealPostgres(dealId);
    authorize(deal, user);
    requireThat(user.id === deal.buyerId, "Only the buyer can initiate deal payment.", 403);
    requireThat(deal.status === "awaiting_payment" && ["awaiting", "failed"].includes(deal.paymentStatus), "This deal is not awaiting payment.", 409);
    const booking = datasetModel.load().bookings.find((item) => item.id === deal.bookingId);
    requireThat(booking, "Deal booking not found.", 404);
    const attempt = paymentService.createAttempt({ booking, dataset: datasetModel.load(), user, method, simulateOutcome });
    await featureQuery("UPDATE greenloop.deals SET payment_status='pending', updated_at=$1 WHERE id=$2", [currentTime(), deal.id]);
    return { deal: { ...deal, paymentStatus: "pending", updatedAt: currentTime() }, payment: attempt, escrow: false };
  }

  function paymentUpdatedSync({ bookingId, paymentStatus }) {
    const deal = dealFromRow(database.prepare("SELECT * FROM deals WHERE booking_id=?").get(bookingId));
    if (!deal) return false;
    if (paymentStatus === "paid") {
      database.prepare("UPDATE deals SET status='readyForDispatch', payment_status='paid', updated_at=? WHERE id=? AND status='awaiting_payment' AND payment_status='pending'")
        .run(currentTime(), deal.id);
      return orderLogisticsService.issuePickupToken({ bookingId, dealId: deal.id });
    } else if (paymentStatus === "failed") {
      database.prepare("UPDATE deals SET payment_status='failed', updated_at=? WHERE id=? AND status='awaiting_payment' AND payment_status='pending'")
        .run(currentTime(), deal.id);
    }
    return true;
  }

  async function paymentUpdatedPostgres({ bookingId, paymentStatus }) {
    const [dealRow] = await featureQuery("SELECT * FROM greenloop.deals WHERE booking_id=$1", [bookingId]);
    const deal = dealFromRow(dealRow);
    if (!deal) return false;
    if (paymentStatus === "paid") {
      await featureQuery("UPDATE greenloop.deals SET status='readyForDispatch', payment_status='paid', updated_at=$1 WHERE id=$2 AND status='awaiting_payment' AND payment_status='pending'", [currentTime(), deal.id]);
      return orderLogisticsService.issuePickupToken({ bookingId, dealId: deal.id });
    } else if (paymentStatus === "failed") {
      await featureQuery("UPDATE greenloop.deals SET payment_status='failed', updated_at=$1 WHERE id=$2 AND status='awaiting_payment' AND payment_status='pending'", [currentTime(), deal.id]);
    }
    return true;
  }

  return {
    finalize: (context) => postgres ? finalizePostgres(context) : finalizeSqlite(context),
    getForUser: (input) => postgres ? getForUserPostgres(input) : getForUserSync(input),
    createAmendment: (input) => postgres ? createAmendmentPostgres(input) : createAmendment(input),
    approveAmendment: (input) => postgres ? approveAmendmentPostgres(input) : approveAmendment(input),
    initiatePayment: (input) => postgres ? initiatePaymentPostgres(input) : initiatePayment(input),
    handlePaymentUpdate: (input) => postgres ? paymentUpdatedPostgres(input) : paymentUpdatedSync(input),
  };
}
