import { randomUUID } from "node:crypto";
import { date, number, requireThat, text } from "../validation.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

function iso(value) {
  return value instanceof Date ? value.toISOString() : value;
}

function versionFromRow(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    offerId: row.offer_id,
    version: Number(row.version),
    proposedBy: row.proposed_by,
    quantityT: Number(row.quantity_t),
    pricePerT: Number(row.price_per_t),
    destination: row.destination,
    deliveryDate: typeof row.delivery_date === "string" ? row.delivery_date.slice(0, 10) : iso(row.delivery_date).slice(0, 10),
    status: row.status,
    ...(row.buyer_approved_at ? { buyerApprovedAt: iso(row.buyer_approved_at) } : {}),
    ...(row.provider_approved_at ? { providerApprovedAt: iso(row.provider_approved_at) } : {}),
    ...(row.reservation_id ? { reservationId: row.reservation_id } : {}),
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
  };
}

export function createOfferService({
  database,
  featureQuery,
  datasetModel,
  userModel,
  actionService,
  negotiationModel,
  inventoryService,
  now = () => new Date(),
}) {
  const postgres = typeof featureQuery === "function";
  const currentTime = () => now().toISOString();
  let dealService;
  let whatsAppService;

  function transaction(operation) {
    return postgres ? operation() : datasetModel.transaction(operation);
  }

  function offerContext(offerId, user) {
    const dataset = datasetModel.load();
    const offer = dataset.offers.find((item) => item.id === offerId);
    requireThat(offer, "Offer not found.", 404);
    const demand = dataset.demands.find((item) => item.id === offer.demandId);
    const material = dataset.materials.find((item) => item.id === offer.passportId);
    requireThat(demand && material, "Offer details are no longer available.", 409);
    const providerId = datasetModel.ownerId(material.id);
    const buyerId = datasetModel.ownerId(demand.receiverId);
    requireThat(providerId && buyerId && providerId !== buyerId, "Offer participants are unavailable.", 409);
    requireThat(user?.id === providerId || user?.id === buyerId, "You are not a participant in this offer.", 403);
    const role = user.id === providerId ? "provider" : "receiver";
    requireThat(user.activeWorkspace === role && user.workspaces?.includes(role), `Switch to your ${role} workspace to continue.`, 403);
    requireThat(negotiationModel.participant(offerId, user.id), "You are not a participant in this offer.", 403);
    return { dataset, offer, demand, material, providerId, buyerId, role };
  }

  function expiry(inputExpiry, currentExpiry) {
    const parsed = inputExpiry === undefined
      ? currentExpiry ? new Date(currentExpiry) : new Date(now().getTime() + FORTY_EIGHT_HOURS_MS)
      : new Date(inputExpiry);
    requireThat(!Number.isNaN(parsed.getTime()) && parsed.getTime() > now().getTime(), "Offer expiry must be in the future.");
    requireThat(parsed.getTime() <= now().getTime() + 30 * DAY_MS, "Offer expiry cannot be more than 30 days away.");
    return parsed.toISOString();
  }

  function validateReservationSync({ context, reservationId, quantityT, expiresAt }) {
    if (!reservationId) return undefined;
    requireThat(context.role === "receiver", "Only the buyer can attach an inventory reservation.", 403);
    const reservation = inventoryService.getReservation(reservationId);
    requireThat(reservation, "Reservation not found.", 404);
    requireThat(reservation.userId === context.buyerId, "You do not have permission to use this reservation.", 403);
    requireThat(reservation.passportId === context.material.id && reservation.mode === "buyer", "Reservation material does not match this offer.", 409);
    requireThat(reservation.status === "active" && Date.parse(reservation.expiresAt) > now().getTime(), "Reservation is no longer active.", 409);
    requireThat(Math.abs(reservation.quantityT - quantityT) < 0.000001, "Reservation quantity must match the offer quantity.", 409);
    requireThat(Date.parse(expiresAt) <= Date.parse(reservation.expiresAt), "Offer expiry cannot outlast its linked reservation.", 400);
    return reservation;
  }

  async function validateReservationPostgres({ context, reservationId, quantityT, expiresAt }) {
    if (!reservationId) return undefined;
    requireThat(context.role === "receiver", "Only the buyer can attach an inventory reservation.", 403);
    const reservation = await inventoryService.getReservation(reservationId);
    requireThat(reservation, "Reservation not found.", 404);
    requireThat(reservation.userId === context.buyerId, "You do not have permission to use this reservation.", 403);
    requireThat(reservation.passportId === context.material.id && reservation.mode === "buyer", "Reservation material does not match this offer.", 409);
    requireThat(reservation.status === "active" && Date.parse(reservation.expiresAt) > now().getTime(), "Reservation is no longer active.", 409);
    requireThat(Math.abs(reservation.quantityT - quantityT) < 0.000001, "Reservation quantity must match the offer quantity.", 409);
    requireThat(Date.parse(expiresAt) <= Date.parse(reservation.expiresAt), "Offer expiry cannot outlast its linked reservation.", 400);
    return reservation;
  }

  function deliveryDate(input, demand) {
    const requested = input ?? (typeof demand.period === "string" && /^\d{4}-\d{2}-\d{2}$/.test(demand.period) ? demand.period : undefined);
    if (requested) {
      const parsed = date(requested);
      requireThat(parsed >= now().toISOString().slice(0, 10), "Offer delivery date must be today or later.");
      return parsed;
    }
    return new Date(now().getTime() + DAY_MS).toISOString().slice(0, 10);
  }

  function createVersionRow({ offerId, version, proposedBy, quantityT, pricePerT, destination, deliveryDate: dateValue, status = "pending", buyerApprovedAt, providerApprovedAt, reservationId, createdAt, expiresAt }) {
    return {
      id: randomUUID(),
      offerId,
      version,
      proposedBy,
      quantityT,
      pricePerT,
      destination,
      deliveryDate: dateValue,
      status,
      buyerApprovedAt: buyerApprovedAt ?? null,
      providerApprovedAt: providerApprovedAt ?? null,
      reservationId: reservationId ?? null,
      createdAt,
      expiresAt,
    };
  }

  function insertVersionSync(row) {
    database.prepare(`
      INSERT INTO offer_versions
        (id, offer_id, version, proposed_by, quantity_t, price_per_t, destination, delivery_date, status,
         buyer_approved_at, provider_approved_at, reservation_id, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(row.id, row.offerId, row.version, row.proposedBy, row.quantityT, row.pricePerT, row.destination, row.deliveryDate, row.status,
      row.buyerApprovedAt, row.providerApprovedAt, row.reservationId, row.createdAt, row.expiresAt);
    return row;
  }

  async function insertVersionPostgres(row) {
    await featureQuery(`
      INSERT INTO greenloop.offer_versions
        (id, offer_id, version, proposed_by, quantity_t, price_per_t, destination, delivery_date, status,
         buyer_approved_at, provider_approved_at, reservation_id, created_at, expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    `, [row.id, row.offerId, row.version, row.proposedBy, row.quantityT, row.pricePerT, row.destination, row.deliveryDate, row.status,
    row.buyerApprovedAt, row.providerApprovedAt, row.reservationId, row.createdAt, row.expiresAt]);
    return row;
  }

  function latestVersionSync(offerId) {
    return versionFromRow(database.prepare("SELECT * FROM offer_versions WHERE offer_id=? ORDER BY version DESC LIMIT 1").get(offerId));
  }

  async function latestVersionPostgres(offerId) {
    const [row] = await featureQuery("SELECT * FROM greenloop.offer_versions WHERE offer_id=$1 ORDER BY version DESC LIMIT 1", [offerId]);
    return versionFromRow(row);
  }

  function updateOfferTerms(offerId, quantityT, pricePerT) {
    const dataset = datasetModel.load();
    dataset.offers = dataset.offers.map((offer) => offer.id === offerId
      ? { ...offer, offeredQuantityT: quantityT, pricePerT, agreedPricePerT: undefined }
      : offer);
    datasetModel.save(dataset);
  }

  function recordOfferEvent(context, kind, summary) {
    const dataset = datasetModel.load();
    const highest = dataset.events.reduce((max, event) =>
      Math.max(max, Number(/^EV-(\d+)$/.exec(event.id)?.[1] ?? 0)), 0);
    dataset.events.push({
      id: `EV-${String(highest + 1).padStart(3, "0")}`,
      at: currentTime(),
      kind,
      actor: {
        kind: context.role === "provider" ? "contractor" : "receiver",
        name: context.role === "provider" ? context.user?.name || "Provider" : context.user?.name || "Receiver",
      },
      summary,
      subjectIds: [context.offer.id, context.demand.id, context.material.id],
    });
    datasetModel.save(dataset);
  }

  function createSqlite({ user, input }) {
    return transaction(() => {
      requireThat(user?.activeWorkspace === "provider" && user.workspaces?.includes("provider"), "Switch to your provider workspace to create an offer.", 403);
      const quantityT = number(input.quantityT, "offer quantity");
      const pricePerT = number(input.pricePerT, "price per tonne");
      const destination = text(input.destination ?? "", "destination", 250, true);
      const dataset = datasetModel.load();
      const demand = dataset.demands.find((item) => item.id === input.demandId);
      requireThat(demand, "Request not found.", 404);
      const material = dataset.materials.find((item) => item.id === input.passportId);
      requireThat(material && !material.isQuickPublished, "Quick Publish material must use its existing checkout flow.", 409);
      const expiresAt = expiry(input.expiresAt);
      const dateValue = deliveryDate(input.deliveryDate, demand);
      const created = actionService.execute(user, "createNegotiatedOfferAction", [{
        demandId: input.demandId,
        passportId: input.passportId,
        offeredQuantityT: quantityT,
        pricePerT,
      }]).result;
      const latestDataset = datasetModel.load();
      const createdMaterial = latestDataset.materials.find((item) => item.id === input.passportId);
      const normalizedDestination = destination || demand.location || createdMaterial?.geo?.address || "Site Intake";
      const createdAt = currentTime();
      const version = createVersionRow({
        offerId: created.id,
        version: 1,
        proposedBy: "provider",
        quantityT,
        pricePerT,
        destination: normalizedDestination,
        deliveryDate: dateValue,
        providerApprovedAt: createdAt,
        createdAt,
        expiresAt,
      });
      insertVersionSync(version);
      return { offer: publicOffer(created), version };
    });
  }

  async function createPostgres({ user, input }) {
    requireThat(user?.activeWorkspace === "provider" && user.workspaces?.includes("provider"), "Switch to your provider workspace to create an offer.", 403);
    const quantityT = number(input.quantityT, "offer quantity");
    const pricePerT = number(input.pricePerT, "price per tonne");
    const destination = text(input.destination ?? "", "destination", 250, true);
    const dataset = datasetModel.load();
    const demand = dataset.demands.find((item) => item.id === input.demandId);
    requireThat(demand, "Request not found.", 404);
    const material = dataset.materials.find((item) => item.id === input.passportId);
    requireThat(material && !material.isQuickPublished, "Quick Publish material must use its existing checkout flow.", 409);
    const expiresAt = expiry(input.expiresAt);
    const dateValue = deliveryDate(input.deliveryDate, demand);
    const created = actionService.execute(user, "createNegotiatedOfferAction", [{
      demandId: input.demandId,
      passportId: input.passportId,
      offeredQuantityT: quantityT,
      pricePerT,
    }]).result;
    const createdMaterial = datasetModel.load().materials.find((item) => item.id === input.passportId);
    const normalizedDestination = destination || demand.location || createdMaterial?.geo?.address || "Site Intake";
    const createdAt = currentTime();
    const version = createVersionRow({
      offerId: created.id,
      version: 1,
      proposedBy: "provider",
      quantityT,
      pricePerT,
      destination: normalizedDestination,
      deliveryDate: dateValue,
      providerApprovedAt: createdAt,
      createdAt,
      expiresAt,
    });
    await insertVersionPostgres(version);
    return { offer: publicOffer(created), version };
  }

  function createReceiverSqlite({ user, input }) {
    return transaction(() => {
      requireThat(user?.activeWorkspace === "receiver" && user.workspaces?.includes("receiver"),
        "Switch to your receiver workspace to propose terms.", 403);
      const quantityT = number(input.quantityT, "offer quantity");
      const pricePerT = number(input.pricePerT, "price per tonne");
      const rawDestination = typeof input.destination === "string" && input.destination.trim()
        ? input.destination.trim()
        : (user?.location || user?.organization || "Delhi NCR");
      const destination = text(rawDestination, "destination", 250);
      const rawDate = input.deliveryDate || new Date(Date.now() + 7 * DAY_MS).toISOString().slice(0, 10);
      const deliveryDate = date(rawDate);
      const expiresAt = expiry(input.expiresAt);
      const result = actionService.execute(user, "createPassportNegotiationOfferAction", [{
        passportId: input.passportId,
        quantityT,
        pricePerT,
        destination,
        deliveryDate,
      }]).result;
      const createdAt = currentTime();
      const version = createVersionRow({
        offerId: result.offer.id,
        version: 1,
        proposedBy: "receiver",
        quantityT,
        pricePerT,
        destination,
        deliveryDate,
        buyerApprovedAt: createdAt,
        createdAt,
        expiresAt,
      });
      insertVersionSync(version);
      if (input.message && typeof input.message === "string" && input.message.trim()) {
        negotiationModel.addMessage({
          offerId: result.offer.id,
          senderUserId: user.id,
          senderRole: "receiver",
          senderName: user.name || user.organization || user.email,
          body: input.message.trim(),
          createdAt,
        });
      }
      if (input.buyerPhone && typeof input.buyerPhone === "string" && input.buyerPhone.trim()) {
        try {
          const row = database.prepare("SELECT * FROM users WHERE id=?").get(user.id);
          if (row) {
            const prof = JSON.parse(row.profile || "{}");
            prof.phone = input.buyerPhone.trim();
            database.prepare("UPDATE users SET profile=? WHERE id=?").run(JSON.stringify(prof), user.id);
          }
        } catch { }
      }
      const currentMaterial = datasetModel.load().materials.find((item) => item.id === input.passportId);
      const providerId = datasetModel.ownerId(input.passportId);
      sendOfferWhatsAppNotification({
        type: "offer_created",
        offer: result.offer,
        version,
        context: { material: currentMaterial, providerId, buyerId: user.id, buyerPhone: input.buyerPhone, initialMessage: input.message, role: "receiver" },
      });
      return { offer: publicOffer(result.offer), version, demandId: result.demandId };
    });
  }

  async function createReceiverPostgres({ user, input }) {
    requireThat(user?.activeWorkspace === "receiver" && user.workspaces?.includes("receiver"),
      "Switch to your receiver workspace to propose terms.", 403);
    const quantityT = number(input.quantityT, "offer quantity");
    const pricePerT = number(input.pricePerT, "price per tonne");
    const rawDestination = typeof input.destination === "string" && input.destination.trim()
      ? input.destination.trim()
      : (user?.location || user?.organization || "Delhi NCR");
    const destination = text(rawDestination, "destination", 250);
    const rawDate = input.deliveryDate || new Date(Date.now() + 7 * DAY_MS).toISOString().slice(0, 10);
    const deliveryDate = date(rawDate);
    const expiresAt = expiry(input.expiresAt);
    const result = actionService.execute(user, "createPassportNegotiationOfferAction", [{
      passportId: input.passportId,
      quantityT,
      pricePerT,
      destination,
      deliveryDate,
    }]).result;
    const createdAt = currentTime();
    const version = createVersionRow({
      offerId: result.offer.id,
      version: 1,
      proposedBy: "receiver",
      quantityT,
      pricePerT,
      destination,
      deliveryDate,
      buyerApprovedAt: createdAt,
      createdAt,
      expiresAt,
    });
    await insertVersionPostgres(version);
    if (input.message && typeof input.message === "string" && input.message.trim()) {
      negotiationModel.addMessage({
        offerId: result.offer.id,
        senderUserId: user.id,
        senderRole: "receiver",
        senderName: user.name || user.organization || user.email,
        body: input.message.trim(),
        createdAt,
      });
    }
    const currentMaterial = datasetModel.load().materials.find((item) => item.id === input.passportId);
    const providerId = datasetModel.ownerId(input.passportId);
    sendOfferWhatsAppNotification({
      type: "offer_created",
      offer: result.offer,
      version,
      context: { material: currentMaterial, providerId, buyerId: user.id, buyerPhone: input.buyerPhone, initialMessage: input.message, role: "receiver" },
    });
    return { offer: publicOffer(result.offer), version, demandId: result.demandId };
  }

  function modifySqlite({ offerId, user, input }) {
    return transaction(() => {
      const context = offerContext(offerId, user);
      requireThat(context.offer.status === "pending", "This offer is no longer open.", 409);
      const previous = latestVersionSync(offerId);
      requireThat(previous && previous.status === "pending" && Date.parse(previous.expiresAt) > now().getTime(), "This offer has expired.", 409);
      requireThat(previous.version < 5, "Maximum 5 rounds of counter-offers reached. Round 5 is the Best & Final Offer.", 400);
      requireThat(previous.proposedBy !== context.role, "It is the other party's turn to respond to the offer.", 400);
      const quantityT = previous.quantityT;
      const destination = previous.destination;
      const deliveryDate = previous.deliveryDate;
      const pricePerT = input.pricePerT === undefined ? previous.pricePerT : number(input.pricePerT, "price per tonne");
      const expiresAt = expiry(undefined);
      const reservationId = input.reservationId === undefined ? previous.reservationId : input.reservationId || undefined;
      validateReservationSync({ context, reservationId, quantityT, expiresAt });
      const next = createVersionRow({
        offerId,
        version: previous.version + 1,
        proposedBy: context.role,
        quantityT,
        pricePerT,
        destination,
        deliveryDate,
        ...(reservationId ? { reservationId } : {}),
        ...(context.role === "provider" ? { providerApprovedAt: currentTime() } : { buyerApprovedAt: currentTime() }),
        createdAt: currentTime(),
        expiresAt,
      });
      database.prepare("UPDATE offer_versions SET status='superseded' WHERE offer_id=? AND status='pending'").run(offerId);
      insertVersionSync(next);
      updateOfferTerms(offerId, quantityT, pricePerT);
      if (previous.reservationId && previous.reservationId !== reservationId) inventoryService.releaseAssociatedReservation(previous.reservationId);
      if (input.message && typeof input.message === "string" && input.message.trim()) {
        negotiationModel.addMessage({
          offerId,
          senderUserId: user.id,
          senderRole: context.role,
          senderName: user.name || user.organization || user.email,
          body: input.message.trim(),
          createdAt: next.createdAt,
        });
      }
      recordOfferEvent({ ...context, user }, "negotiation.version_proposed", `${context.role === "provider" ? "Provider" : "Receiver"} proposed offer version ${next.version}: ₹${next.pricePerT.toLocaleString("en-IN")}/t for ${next.quantityT} tonnes`);
      sendOfferWhatsAppNotification({
        type: "counter_proposed",
        offer: context.offer,
        version: next,
        context,
      });
      return { offer: publicOffer(datasetModel.load().offers.find((offer) => offer.id === offerId)), version: next };
    });
  }

  async function modifyPostgres({ offerId, user, input }) {
    const context = offerContext(offerId, user);
    requireThat(context.offer.status === "pending", "This offer is no longer open.", 409);
    const previous = await latestVersionPostgres(offerId);
    requireThat(previous && previous.status === "pending" && Date.parse(previous.expiresAt) > now().getTime(), "This offer has expired.", 409);
    requireThat(previous.version < 5, "Maximum 5 rounds of counter-offers reached. Round 5 is the Best & Final Offer.", 400);
    requireThat(previous.proposedBy !== context.role, "It is the other party's turn to respond to the offer.", 400);
    const quantityT = previous.quantityT;
    const destination = previous.destination;
    const deliveryDate = previous.deliveryDate;
    const pricePerT = input.pricePerT === undefined ? previous.pricePerT : number(input.pricePerT, "price per tonne");
    const expiresAt = expiry(undefined);
    const reservationId = input.reservationId === undefined ? previous.reservationId : input.reservationId || undefined;
    await validateReservationPostgres({ context, reservationId, quantityT, expiresAt });
    const next = createVersionRow({
      offerId,
      version: previous.version + 1,
      proposedBy: context.role,
      quantityT,
      pricePerT,
      destination,
      deliveryDate,
      ...(reservationId ? { reservationId } : {}),
      ...(context.role === "provider" ? { providerApprovedAt: currentTime() } : { buyerApprovedAt: currentTime() }),
      createdAt: currentTime(),
      expiresAt,
    });
    await featureQuery("UPDATE greenloop.offer_versions SET status='superseded' WHERE offer_id=$1 AND status='pending'", [offerId]);
    await insertVersionPostgres(next);
    updateOfferTerms(offerId, quantityT, pricePerT);
    if (previous.reservationId && previous.reservationId !== reservationId) await inventoryService.releaseAssociatedReservation(previous.reservationId);
    if (input.message && typeof input.message === "string" && input.message.trim()) {
      negotiationModel.addMessage({
        offerId,
        senderUserId: user.id,
        senderRole: context.role,
        senderName: user.name || user.organization || user.email,
        body: input.message.trim(),
        createdAt: next.createdAt,
      });
    }
    recordOfferEvent({ ...context, user }, "negotiation.version_proposed", `${context.role === "provider" ? "Provider" : "Receiver"} proposed offer version ${next.version}: ₹${next.pricePerT.toLocaleString("en-IN")}/t for ${next.quantityT} tonnes`);
    sendOfferWhatsAppNotification({
      type: "counter_proposed",
      offer: context.offer,
      version: next,
      context,
    });
    return { offer: publicOffer(datasetModel.load().offers.find((offer) => offer.id === offerId)), version: next };
  }

  function acceptSqlite({ offerId, user, versionNumber }) {
    return transaction(() => {
      const context = offerContext(offerId, user);
      requireThat(context.offer.status === "pending", "This offer is no longer open.", 409);
      requireThat(Number.isInteger(versionNumber) && versionNumber > 0, "A valid offer version is required.");
      const version = latestVersionSync(offerId);
      requireThat(version && version.version === versionNumber, "Only the current offer version can be approved.", 409);
      requireThat(version.status === "pending" && Date.parse(version.expiresAt) > now().getTime(), "This offer has expired.", 409);
      const column = context.role === "provider" ? "provider_approved_at" : "buyer_approved_at";
      const result = database.prepare(`UPDATE offer_versions SET ${column}=? WHERE id=? AND status='pending' AND ${column} IS NULL`)
        .run(currentTime(), version.id);
      requireThat(result.changes === 1, "You have already approved this version.", 409);
      const approved = latestVersionSync(offerId);
      recordOfferEvent({ ...context, user }, "negotiation.version_approved", `${context.role === "provider" ? "Provider" : "Receiver"} approved offer version ${approved.version}`);
      if (!approved.buyerApprovedAt || !approved.providerApprovedAt) return { offer: publicOffer(context.offer), version: approved, deal: null };
      database.prepare("UPDATE offer_versions SET status='approved' WHERE id=? AND status='pending'").run(approved.id);
      const dataset = datasetModel.load();
      dataset.offers = dataset.offers.map((offer) => offer.id === offerId
        ? { ...offer, status: "accepted", agreedPricePerT: approved.pricePerT }
        : offer);
      datasetModel.save(dataset);
      recordOfferEvent({ ...context, user }, "negotiation.terms_approved", `Both parties approved offer version ${approved.version}`);
      const deal = dealService.finalize({ ...context, version: { ...approved, status: "approved" } });
      sendOfferWhatsAppNotification({
        type: "deal_approved",
        offer: context.offer,
        version: approved,
        context,
        deal,
      });
      return { offer: publicOffer({ ...context.offer, status: "accepted", agreedPricePerT: approved.pricePerT }), version: { ...approved, status: "approved" }, deal, bookingId: deal?.bookingId };
    });
  }

  async function acceptPostgres({ offerId, user, versionNumber }) {
    const context = offerContext(offerId, user);
    requireThat(context.offer.status === "pending", "This offer is no longer open.", 409);
    requireThat(Number.isInteger(versionNumber) && versionNumber > 0, "A valid offer version is required.");
    const version = await latestVersionPostgres(offerId);
    requireThat(version && version.version === versionNumber, "Only the current offer version can be approved.", 409);
    requireThat(version.status === "pending" && Date.parse(version.expiresAt) > now().getTime(), "This offer has expired.", 409);
    const column = context.role === "provider" ? "provider_approved_at" : "buyer_approved_at";
    const rows = await featureQuery(`UPDATE greenloop.offer_versions SET ${column}=$1 WHERE id=$2 AND status='pending' AND ${column} IS NULL RETURNING id`, [currentTime(), version.id]);
    requireThat(rows.length === 1, "You have already approved this version.", 409);
    const approved = await latestVersionPostgres(offerId);
    recordOfferEvent({ ...context, user }, "negotiation.version_approved", `${context.role === "provider" ? "Provider" : "Receiver"} approved offer version ${approved.version}`);
    if (!approved.buyerApprovedAt || !approved.providerApprovedAt) return { offer: publicOffer(context.offer), version: approved, deal: null };
    await featureQuery("UPDATE greenloop.offer_versions SET status='approved' WHERE id=$1 AND status='pending'", [approved.id]);
    const dataset = datasetModel.load();
    dataset.offers = dataset.offers.map((offer) => offer.id === offerId
      ? { ...offer, status: "accepted", agreedPricePerT: approved.pricePerT }
      : offer);
    datasetModel.save(dataset);
    recordOfferEvent({ ...context, user }, "negotiation.terms_approved", `Both parties approved offer version ${approved.version}`);
    const deal = await dealService.finalize({ ...context, version: { ...approved, status: "approved" } });
    sendOfferWhatsAppNotification({
      type: "deal_approved",
      offer: context.offer,
      version: approved,
      context,
      deal,
    });
    return { offer: publicOffer({ ...context.offer, status: "accepted", agreedPricePerT: approved.pricePerT }), version: { ...approved, status: "approved" }, deal, bookingId: deal?.bookingId };
  }

  function rejectSqlite({ offerId, user }) {
    return transaction(() => {
      const context = offerContext(offerId, user);
      requireThat(context.offer.status === "pending", "This offer is no longer open.", 409);
      const version = latestVersionSync(offerId);
      requireThat(version?.status === "pending", "This offer is no longer open.", 409);
      database.prepare("UPDATE offer_versions SET status='rejected' WHERE id=? AND status='pending'").run(version.id);
      const dataset = datasetModel.load();
      dataset.offers = dataset.offers.map((offer) => offer.id === offerId ? { ...offer, status: "declined" } : offer);
      datasetModel.save(dataset);
      if (version.reservationId) inventoryService.releaseAssociatedReservation(version.reservationId);
      recordOfferEvent({ ...context, user }, "negotiation.offer_declined", `${context.role === "provider" ? "Provider" : "Receiver"} declined the current offer`);
      return { offer: publicOffer({ ...context.offer, status: "declined" }), version: { ...version, status: "rejected" } };
    });
  }

  async function rejectPostgres({ offerId, user }) {
    const context = offerContext(offerId, user);
    requireThat(context.offer.status === "pending", "This offer is no longer open.", 409);
    const version = await latestVersionPostgres(offerId);
    requireThat(version?.status === "pending", "This offer is no longer open.", 409);
    await featureQuery("UPDATE greenloop.offer_versions SET status='rejected' WHERE id=$1 AND status='pending'", [version.id]);
    const dataset = datasetModel.load();
    dataset.offers = dataset.offers.map((offer) => offer.id === offerId ? { ...offer, status: "declined" } : offer);
    datasetModel.save(dataset);
    if (version.reservationId) await inventoryService.releaseAssociatedReservation(version.reservationId);
    recordOfferEvent({ ...context, user }, "negotiation.offer_declined", `${context.role === "provider" ? "Provider" : "Receiver"} declined the current offer`);
    return { offer: publicOffer({ ...context.offer, status: "declined" }), version: { ...version, status: "rejected" } };
  }

  function publicOffer(offer) {
    return {
      id: offer.id,
      demandId: offer.demandId,
      passportId: offer.passportId,
      offeredQuantityT: offer.offeredQuantityT,
      status: offer.status,
      createdAt: offer.createdAt,
      ...(offer.pricePerT !== undefined ? { pricePerT: offer.pricePerT } : {}),
      ...(offer.agreedPricePerT !== undefined ? { agreedPricePerT: offer.agreedPricePerT } : {}),
      negotiationMode: offer.negotiationMode ?? "legacy",
    };
  }

  function getSync({ offerId, user }) {
    const context = offerContext(offerId, user);
    const versions = database.prepare("SELECT * FROM offer_versions WHERE offer_id=? ORDER BY version").all(offerId).map(versionFromRow);
    const messages = negotiationModel.messagesFor ? negotiationModel.messagesFor(offerId) : [];
    return { offer: publicOffer(context.offer), versions, messages };
  }

  async function getPostgres({ offerId, user }) {
    const context = offerContext(offerId, user);
    const versions = (await featureQuery("SELECT * FROM greenloop.offer_versions WHERE offer_id=$1 ORDER BY version", [offerId])).map(versionFromRow);
    const messages = negotiationModel.messagesFor ? negotiationModel.messagesFor(offerId) : [];
    return { offer: publicOffer(context.offer), versions, messages };
  }

  function checkoutSync({ offerId, user, input = {} }) {
    return transaction(() => {
      const context = offerContext(offerId, user);
      requireThat(context.offer.negotiationMode === "structured", "This offer uses the existing order flow.", 409);
      requireThat(context.role === "receiver", "Only the receiver can proceed to checkout.", 403);
      requireThat(context.offer.status === "accepted", "Both parties must approve the same offer version before checkout.", 409);
      const existing = database.prepare("SELECT id FROM deals WHERE offer_id=?").get(offerId);
      if (existing) return dealService.getForUser({ dealId: existing.id, user });
      const version = latestVersionSync(offerId);
      requireThat(version?.status === "approved" && version.buyerApprovedAt && version.providerApprovedAt,
        "Both parties must approve the same offer version before checkout.", 409);
      const effectiveVersion = {
        ...version,
        ...(input.destination ? { destination: input.destination } : {}),
        ...(input.deliveryDate ? { deliveryDate: input.deliveryDate } : {}),
      };
      const deal = dealService.finalize({ ...context, version: effectiveVersion });
      recordOfferEvent({ ...context, user }, "negotiation.checkout_started", "Receiver proceeded to checkout for the approved terms");
      const booking = datasetModel.load().bookings.find((item) => item.id === deal.bookingId);
      if (input.paymentMethod && deal?.id) {
        try {
          dealService.initiatePayment({ dealId: deal.id, user, method: input.paymentMethod });
        } catch { /* Payment initialization is best-effort */ }
      }
      return { deal, booking, orderId: booking?.id ?? deal.bookingId };
    });
  }

  async function checkoutPostgres({ offerId, user, input = {} }) {
    const context = offerContext(offerId, user);
    requireThat(context.offer.negotiationMode === "structured", "This offer uses the existing order flow.", 409);
    requireThat(context.role === "receiver", "Only the receiver can proceed to checkout.", 403);
    requireThat(context.offer.status === "accepted", "Both parties must approve the same offer version before checkout.", 409);
    const [existing] = await featureQuery("SELECT id FROM greenloop.deals WHERE offer_id=$1", [offerId]);
    if (existing) return dealService.getForUser({ dealId: existing.id, user });
    const version = await latestVersionPostgres(offerId);
    requireThat(version?.status === "approved" && version.buyerApprovedAt && version.providerApprovedAt,
      "Both parties must approve the same offer version before checkout.", 409);
    const effectiveVersion = {
      ...version,
      ...(input.destination ? { destination: input.destination } : {}),
      ...(input.deliveryDate ? { deliveryDate: input.deliveryDate } : {}),
    };
    const deal = await dealService.finalize({ ...context, version: effectiveVersion });
    recordOfferEvent({ ...context, user }, "negotiation.checkout_started", "Receiver proceeded to checkout for the approved terms");
    const booking = datasetModel.load().bookings.find((item) => item.id === deal.bookingId);
    if (input.paymentMethod && deal?.id) {
      try {
        await dealService.initiatePayment({ dealId: deal.id, user, method: input.paymentMethod });
      } catch { /* Payment initialization is best-effort */ }
    }
    return { deal, booking, orderId: booking?.id ?? deal.bookingId };
  }

  function expireSqlite() {
    return transaction(() => {
      const at = currentTime();
      const expired = database.prepare("SELECT * FROM offer_versions WHERE status='pending' AND expires_at<=?").all(at).map(versionFromRow);
      let offersExpired = 0;
      for (const version of expired) {
        const result = database.prepare("UPDATE offer_versions SET status='expired' WHERE id=? AND status='pending'").run(version.id);
        if (result.changes !== 1) continue;
        const dataset = datasetModel.load();
        dataset.offers = dataset.offers.map((offer) => offer.id === version.offerId && offer.status === "pending"
          ? { ...offer, status: "declined" }
          : offer);
        datasetModel.save(dataset);
        if (version.reservationId) inventoryService.releaseAssociatedReservation(version.reservationId);
        offersExpired += 1;
      }
      const amendments = database.prepare("UPDATE deal_amendments SET status='expired' WHERE status='pending' AND expires_at<=?").run(at);
      return { offersExpired, amendmentsExpired: amendments.changes };
    });
  }

  async function expirePostgres() {
    const at = currentTime();
    const expired = (await featureQuery("SELECT * FROM greenloop.offer_versions WHERE status='pending' AND expires_at<=$1 FOR UPDATE", [at])).map(versionFromRow);
    let offersExpired = 0;
    for (const version of expired) {
      const rows = await featureQuery("UPDATE greenloop.offer_versions SET status='expired' WHERE id=$1 AND status='pending' RETURNING id", [version.id]);
      if (!rows.length) continue;
      const dataset = datasetModel.load();
      dataset.offers = dataset.offers.map((offer) => offer.id === version.offerId && offer.status === "pending"
        ? { ...offer, status: "declined" }
        : offer);
      datasetModel.save(dataset);
      if (version.reservationId) await inventoryService.releaseAssociatedReservation(version.reservationId);
      offersExpired += 1;
    }
    const amendments = await featureQuery("UPDATE greenloop.deal_amendments SET status='expired' WHERE status='pending' AND expires_at<=$1 RETURNING id", [at]);
    return { offersExpired, amendmentsExpired: amendments.length };
  }

  async function sendOfferWhatsAppNotification({ type, offer, version, context, deal }) {
    // WhatsApp feature disabled per user request
    return;
    if (!whatsAppService || typeof whatsAppService.sendWhatsAppMessage !== "function") return;
    try {
      const dataset = datasetModel.load();
      const material = context?.material || dataset.materials.find(m => m.id === offer?.passportId);
      const isPlastics = material?.type === "plastics" || material?.name?.toLowerCase().includes("tank");
      const unit = isPlastics ? "Units" : "Tonnes";
      const unitRate = isPlastics ? "Unit" : "t";

      const defaultPhone = process.env.USER_PHONE || process.env.DEFAULT_NOTIFY_PHONE || "";

      if (type === "offer_created") {
        const providerUser = userModel.findProfileById(context.providerId);
        const toPhone = providerUser?.phone || defaultPhone;
        const total = Math.round(version.quantityT * version.pricePerT);
        const noteLine = context.initialMessage ? `\n📝 *Buyer's Note:* "${context.initialMessage}"` : '';
        const msg = [
          `🌿 *GreenLoop Offer Alert — Round 1/5*`,
          `----------------------------------------`,
          `📦 *Material:* ${material?.name || material?.type || "Salvaged Asset"}`,
          `⚖️ *Quantity:* ${version.quantityT} ${unit}`,
          `📅 *Delivery Date:* ${version.deliveryDate}`,
          `📍 *Destination:* ${version.destination}`,
          `💰 *Proposed Rate:* ₹${version.pricePerT.toLocaleString("en-IN")}/${unitRate}`,
          `💵 *Total Value:* ₹${total.toLocaleString("en-IN")}${noteLine}`,
          `⏳ *Expires in:* 48 Hours`,
          ``,
          `👉 *To Accept:* Reply *1* or *ACCEPT*`,
          `👉 *To Reject:* Reply *2* or *REJECT*`,
          `👉 *To Counter Rate:* Reply with rate (e.g. *${Math.round(version.pricePerT * 1.05)}*)`,
          `👉 *To Chat / Message:* Reply with your text message`,
          `----------------------------------------`,
          `_Secured by GreenLoop Escrow · Direct contact masked_`,
        ].join("\n");
        await whatsAppService.sendWhatsAppMessage({ toPhone, messageText: msg });

        // Also notify the buyer that their offer was logged
        const buyerUser = userModel.findProfileById(context.buyerId);
        const buyerPhone = context.buyerPhone || buyerUser?.phone;
        if (buyerPhone && buyerPhone !== toPhone) {
          const buyerMsg = [
            `🌿 *GreenLoop Offer Sent — Round 1/5*`,
            `----------------------------------------`,
            `Your offer on *${material?.name || material?.type || "Salvaged Asset"}* was submitted to the provider.`,
            `⚖️ *Quantity:* ${version.quantityT} ${unit}`,
            `💰 *Your Proposed Rate:* ₹${version.pricePerT.toLocaleString("en-IN")}/${unitRate}`,
            `💵 *Total Value:* ₹${total.toLocaleString("en-IN")}`,
            `⏳ *Validity:* 48 Hours`,
            ``,
            `We will notify you here immediately once the provider responds!`,
            `----------------------------------------`,
          ].join("\n");
          await whatsAppService.sendWhatsAppMessage({ toPhone: buyerPhone, messageText: buyerMsg });
        }
      } else if (type === "counter_proposed") {
        const targetUserId = context.role === "provider" ? context.buyerId : context.providerId;
        const targetUser = userModel.findProfileById(targetUserId);
        const toPhone = targetUser?.phone || defaultPhone;
        const total = Math.round(version.quantityT * version.pricePerT);
        const isBestFinal = version.version >= 5;
        const msg = [
          `🤝 *GreenLoop Counter-Offer — Round ${version.version}/5* ${isBestFinal ? "⭐ *BEST & FINAL OFFER*" : ""}`,
          `----------------------------------------`,
          `📦 *Material:* ${material?.name || material?.type || "Salvaged Asset"}`,
          `⚖️ *Quantity:* ${version.quantityT} ${unit} (Fixed)`,
          `💰 *Revised Rate:* ₹${version.pricePerT.toLocaleString("en-IN")}/${unitRate}`,
          `💵 *Total Value:* ₹${total.toLocaleString("en-IN")}`,
          `⏳ *Expires in:* 48 Hours`,
          ``,
          `👉 *To Accept:* Reply *1* or *ACCEPT*`,
          `👉 *To Reject:* Reply *2* or *REJECT*`,
          isBestFinal
            ? `⚠️ *Round 5 is the Best & Final Offer. You can only Accept or Reject.*`
            : `👉 *To Counter:* Reply with your rate (e.g. *${Math.round(version.pricePerT * 0.97)}*)`,
          `----------------------------------------`,
        ].join("\n");
        await whatsAppService.sendWhatsAppMessage({ toPhone, messageText: msg });
      } else if (type === "deal_approved") {
        const providerUser = userModel.findProfileById(context.providerId);
        const buyerUser = userModel.findProfileById(context.buyerId);
        const phones = [providerUser?.phone || defaultPhone, buyerUser?.phone || defaultPhone];
        const total = Math.round(version.quantityT * version.pricePerT);
        const msg = [
          `🎉 *DEAL ACCEPTED & CONFIRMED!*`,
          `----------------------------------------`,
          `🤝 *Agreed Price:* ₹${version.pricePerT.toLocaleString("en-IN")}/${unitRate}`,
          `📦 *Quantity:* ${version.quantityT} ${unit}`,
          `💵 *Total Amount:* ₹${total.toLocaleString("en-IN")}`,
          `🛡️ *Escrow Status:* Awaiting Escrow Funding`,
          `📋 *Booking Ref:* #${deal?.bookingId || "BK-NEW"}`,
          ``,
          `View Order & Complete Escrow:`,
          `http://localhost:5173/app/orders`,
          `----------------------------------------`,
        ].join("\n");
        for (const phone of phones) {
          await whatsAppService.sendWhatsAppMessage({ toPhone: phone, messageText: msg });
        }
      }
    } catch {
      // WhatsApp notification is best-effort
    }
  }

  return {
    create: (input) => postgres ? createPostgres(input) : createSqlite(input),
    createReceiverOffer: (input) => postgres ? createReceiverPostgres(input) : createReceiverSqlite(input),
    get: (input) => postgres ? getPostgres(input) : getSync(input),
    update: (input) => postgres ? modifyPostgres(input) : modifySqlite(input),
    accept: (input) => postgres ? acceptPostgres(input) : acceptSqlite(input),
    reject: (input) => postgres ? rejectPostgres(input) : rejectSqlite(input),
    checkout: (input) => postgres ? checkoutPostgres(input) : checkoutSync(input),
    addMessage: ({ offerId, user, body }) => {
      const context = offerContext(offerId, user);
      const textMsg = text(body, "message", 2000);
      const msg = negotiationModel.addMessage({
        offerId,
        senderUserId: user.id,
        senderRole: context.role,
        senderName: user.name || user.organization || user.email,
        body: textMsg,
        createdAt: currentTime(),
      });
      if (whatsAppService && typeof whatsAppService.sendWhatsAppMessage === "function") {
        try {
          const targetUserId = context.role === "provider" ? context.buyerId : context.providerId;
          const targetUser = userModel?.findProfileById(targetUserId);
          const toPhone = targetUser?.phone || process.env.USER_PHONE || process.env.DEFAULT_NOTIFY_PHONE || "";
          const senderLabel = user.name || (context.role === "provider" ? "Provider" : "Buyer");
          const notif = [
            `💬 *New Negotiation Message* (Offer #${offerId})`,
            `----------------------------------------`,
            `👤 *From:* ${senderLabel}`,
            `"${textMsg}"`,
            `----------------------------------------`,
            `👉 Reply directly on WhatsApp to answer, or reply with a rate to counter!`,
          ].join("\n");
          whatsAppService.sendWhatsAppMessage({ toPhone, messageText: notif }).catch(() => { });
        } catch { }
      }
      return msg;
    },
    expireOffers: () => postgres ? expirePostgres() : expireSqlite(),
    setDealService(service) {
      dealService = service;
    },
    setWhatsAppService(service) {
      whatsAppService = service;
    },
  };
}
