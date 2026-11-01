import { choice, date, number, requireThat, text } from '../validation.mjs';
import { calculateTransportCostPerT } from '../../../shared/domain/landedCost.ts';

const LABELS = {
  concrete: 'concrete',
  brick: 'brick',
  steel: 'steel',
  timber: 'timber',
  plasterboard: 'plasterboard',
  glass: 'glass',
};

const normalize = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;
const roundPrice = value => Math.round(value / 10) * 10;
const median = values => {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
};
const quantile = (values, percentile) => {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const index = (ordered.length - 1) * percentile;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return ordered[lower] + (ordered[upper] - ordered[lower]) * (index - lower);
};
const inr = value => Math.round(value || 0);

function haversineKm(a, b) {
  if (!a || !b) return null;
  const radians = value => value * Math.PI / 180;
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))));
}

function materialType(value) {
  const normalized = normalize(text(value, 'material type', 40));
  requireThat(normalized.length >= 2, 'Enter a material type of at least two characters.');
  return normalized;
}

function listingIsPublic(material) {
  return !material.archivedAt && !['draft', 'paused', 'archived'].includes(material.listingStatus);
}

function coveredFor(dataset, demand) {
  return dataset.bookings
    .filter(booking => booking.demandId === demand.id && booking.status === 'confirmed')
    .reduce((total, booking) => total + Number(booking.tonnesT || 0), 0);
}

function defineProviderGuard(user) {
  requireThat(user?.id && user?.email, 'Please sign in to continue.', 401);
  requireThat(Array.isArray(user.workspaces) && user.workspaces.includes('provider'), 'Enable the Provider workspace to use these tools.', 403);
  requireThat(user.activeWorkspace === 'provider', 'Switch to your Provider workspace to continue.', 403);
}

export function createProviderIntelligenceService({ datasetModel, marketPriceService, run = operation => operation() }) {
  const throttles = new Map();
  const throttle = (userId, key, limit) => {
    const at = Date.now();
    const bucket = throttles.get(`${userId}:${key}`);
    if (!bucket || at - bucket.startedAt >= 60_000) {
      throttles.set(`${userId}:${key}`, { startedAt: at, count: 1 });
      return;
    }
    requireThat(bucket.count < limit, 'Too many requests. Please try again in a minute.', 429);
    bucket.count += 1;
  };

  const owns = (id, user) => datasetModel.ownerId(id) === user.id;

  const listingView = (material, dataset, user) => {
    const project = dataset.projects.find(item => item.id === material.projectId);
    const committedT = dataset.bookings
      .filter(booking => booking.materialId === material.id && booking.status !== 'cancelled')
      .reduce((total, booking) => total + booking.tonnesT, 0);
    return {
      id: material.id,
      name: material.name || null,
      type: material.type,
      quantityT: material.quantityT,
      availableT: round(Math.max(0, material.quantityT - committedT)),
      grade: material.grade,
      condition: material.condition,
      pricePerT: material.pricePerT ?? null,
      availableFrom: material.availableFrom ?? null,
      status: material.status,
      listingStatus: material.listingStatus ?? 'published',
      verificationStatus: material.verificationStatus ?? 'unverified',
      projectId: material.projectId,
      projectName: project?.name ?? null,
      location: project?.location ?? null,
      surveyedAt: material.surveyedAt,
      url: `/app/materials/${encodeURIComponent(material.id)}`,
      ownedByMe: owns(material.id, user),
    };
  };

  const internalPriceEvidence = (dataset, user, input) => {
    const type = normalize(input.materialType);
    const exactGrade = input.grade;
    const exactCondition = input.condition;
    const target = input.materialId ? dataset.materials.find(material => material.id === input.materialId && owns(material.id, user) && !material.archivedAt) : undefined;
    const allComparables = dataset.materials
      .filter(material => material.id !== target?.id && listingIsPublic(material) && normalize(material.type) === type && Number(material.pricePerT) > 0)
      .map(material => {
        const project = dataset.projects.find(item => item.id === material.projectId);
        const ownerId = datasetModel.ownerId(material.id);
        return {
          sourceType: 'greenloop_listing',
          sourceId: material.id,
          sourceTitle: `GreenLoop ${material.type} listing ${material.id}`,
          sourceUrl: ownerId === user.id ? `/app/materials/${encodeURIComponent(material.id)}` : `/app/receiver/providers/${encodeURIComponent(material.id)}`,
          date: material.surveyedAt,
          dateBasis: 'listing survey date',
          pricePerT: Number(material.pricePerT),
          originalUnit: 'tonne',
          quantityT: Number(material.quantityT),
          grade: material.grade,
          condition: material.condition,
          location: project?.location ?? null,
          gradeMatch: exactGrade ? material.grade === exactGrade : null,
          conditionMatch: exactCondition ? material.condition === exactCondition : null,
        };
      });
    const locationText = normalize(input.location);
    const localComparables = allComparables.filter(item => item.location && (normalize(item.location).includes(locationText) || locationText.includes(normalize(item.location))));
    const comparables = localComparables.length >= 2 ? localComparables : allComparables;
    const demands = dataset.demands
      .filter(demand => ['OPEN', 'PARTIALLY_COVERED'].includes(demand.status) && normalize(demand.materialType) === type && Number(demand.budgetPerT) > 0)
      .filter(demand => !demand.targetProviderId || demand.targetProviderId === user.email)
      .map(demand => ({
        sourceType: 'greenloop_demand',
        sourceId: demand.id,
        sourceTitle: `Receiver request ${demand.id} budget`,
        sourceUrl: `/app/market-demand?demand=${encodeURIComponent(demand.id)}`,
        date: demand.createdAt,
        dateBasis: 'request creation date',
        pricePerT: Number(demand.budgetPerT),
        originalUnit: 'tonne',
        quantityT: round(Math.max(0, Number(demand.requiredT) - coveredFor(dataset, demand))),
        location: demand.location,
        coveredT: round(coveredFor(dataset, demand)),
      }));
    const openDemandT = demands.reduce((total, demand) => total + demand.quantityT, 0);
    const demandLocations = [...new Map(demands.map(demand => [demand.location, { location: demand.location, quantityT: demand.quantityT, budgetPerT: demand.pricePerT }])).values()];
    const ownMaterial = target ?? dataset.materials.find(material => normalize(material.type) === type && owns(material.id, user) && !material.archivedAt);
    const project = ownMaterial ? dataset.projects.find(item => item.id === ownMaterial.projectId) : undefined;
    const receiverPoints = dataset.demands
      .filter(demand => normalize(demand.materialType) === type && demand.geo && (!demand.targetProviderId || demand.targetProviderId === user.email))
      .map(demand => demand.geo);
    const distances = receiverPoints.map(point => haversineKm(project?.geo, point)).filter(distance => Number.isFinite(distance));
    const nearestDistanceKm = distances.length ? Math.min(...distances) : null;
    return {
      comparables,
      allComparableCount: allComparables.length,
      localComparableCount: localComparables.length,
      comparableLocation: input.location,
      demands,
      demandLocations,
      openDemandT: round(openDemandT),
      demandMedianBudget: median(demands.map(demand => demand.pricePerT)),
      ownMaterial,
      ownProject: project,
      transport: nearestDistanceKm == null ? {
        status: 'unavailable',
        reason: 'No matching listing origin and receiver coordinates are available, so freight cannot be estimated.',
      } : {
        status: 'estimated',
        distanceKm: nearestDistanceKm,
        freightPerT: Math.round(calculateTransportCostPerT(nearestDistanceKm, type)),
        note: 'Indicative GreenLoop freight model based on straight-line distance; this is not a carrier quote.',
      },
    };
  };

  const buildPriceAdvice = (internal, external, input) => {
    const exact = internal.comparables.filter(item => (!input.grade || item.gradeMatch) && (!input.condition || item.conditionMatch));
    const chosenComparables = exact.length >= 2 ? exact : internal.comparables;
    const quotes = [
      ...chosenComparables.map(item => ({ ...item, sourceGroup: 'internal' })),
      ...(external.quotes ?? []).map(item => ({
        sourceType: 'external_market',
        sourceTitle: item.sourceTitle,
        sourceUrl: item.sourceUrl,
        sourceId: null,
        date: item.publishedAt || external.retrievedAt,
        dateBasis: item.publishedAt ? 'published' : item.dateBasis === 'published' ? 'search age' : 'retrieved',
        pricePerT: item.pricePerT,
        originalPrice: item.originalPrice,
        originalUnit: item.originalUnit,
        excerpt: item.excerpt,
        sourceGroup: 'external',
        grade: null,
        condition: null,
        quantityT: null,
        location: input.location,
        converted: Boolean(item.converted),
      })),
    ];
    const prices = quotes.map(item => item.pricePerT).filter(value => Number.isFinite(value) && value > 0);
    const sorted = [...prices].sort((a, b) => a - b);
    let filtered = sorted;
    if (sorted.length >= 4) {
      const q1 = quantile(sorted, 0.25);
      const q3 = quantile(sorted, 0.75);
      const iqr = q3 - q1;
      filtered = sorted.filter(value => value >= q1 - 1.5 * iqr && value <= q3 + 1.5 * iqr);
    }
    const low = filtered.length ? roundPrice(quantile(filtered, 0.25)) : null;
    const high = filtered.length ? roundPrice(quantile(filtered, 0.75)) : null;
    const midpoint = filtered.length ? roundPrice(median(filtered)) : null;
    const exactCount = exact.length;
    const confidence = prices.length === 0 ? 'unavailable'
      : prices.length >= 5 && exactCount >= 2 ? 'high'
        : prices.length >= 3 ? 'medium' : 'low';
    const externalOk = external.status === 'ok' && external.quotes.length > 0;
    const reasoning = [];
    if (internal.comparables.length) {
      reasoning.push(`${internal.comparables.length} live GreenLoop listing${internal.comparables.length === 1 ? '' : 's'} of ${input.materialType} had an explicit price per tonne.`);
      if (exactCount && exactCount !== internal.comparables.length) reasoning.push(`${exactCount} comparable${exactCount === 1 ? '' : 's'} also matched the requested grade and condition, so those were weighted more closely.`);
    } else {
      reasoning.push(`No other published GreenLoop listing currently has a price per tonne for ${input.materialType}.`);
    }
    if (internal.localComparableCount >= 2 && internal.localComparableCount < internal.allComparableCount) {
      reasoning.push(`${internal.localComparableCount} comparable${internal.localComparableCount === 1 ? '' : 's'} were in or near ${internal.comparableLocation}; local records were preferred over the wider set.`);
    }
    if (internal.demands.length) {
      reasoning.push(`${internal.demands.length} open receiver request${internal.demands.length === 1 ? '' : 's'} provide a real budget signal (${internal.openDemandT.toFixed(1)} t still needed).`);
    }
    if (externalOk) reasoning.push(`${external.quotes.length} external web result${external.quotes.length === 1 ? '' : 's'} contained an explicit currency-and-unit price; pages without both were ignored.`);
    else reasoning.push(external.reason || 'No external market quote was used.');
    if (sorted.length >= 4) reasoning.push('The range uses the interquartile spread after excluding extreme outliers; it is a comparative range, not a guaranteed sale price.');
    else if (prices.length) reasoning.push('With fewer than four quotes, no outlier trimming was applied.');
    reasoning.push('Prices are ex-works material prices in INR per tonne. Freight is shown separately and is not added to this range.');
    return {
      input: {
        materialType: input.materialType,
        quantityT: input.quantityT,
        grade: input.grade ?? null,
        condition: input.condition ?? null,
        location: input.location,
        availableFrom: input.availableFrom ?? null,
        materialId: input.materialId ?? null,
      },
      currency: 'INR',
      unit: 'tonne',
      range: low == null ? null : { low: inr(low), high: inr(high), median: inr(midpoint) },
      confidence,
      manualOnly: prices.length === 0,
      sourceCount: quotes.length,
      sources: quotes.map(item => ({
        type: item.sourceType,
        title: item.sourceTitle,
        url: item.sourceUrl ?? null,
        date: item.date ?? null,
        dateBasis: item.dateBasis ?? null,
        pricePerT: inr(item.pricePerT),
        originalPrice: item.originalPrice ?? item.pricePerT,
        originalUnit: item.originalUnit ?? 'tonne',
        quantityT: item.quantityT ?? null,
        grade: item.grade ?? null,
        condition: item.condition ?? null,
        location: item.location ?? null,
        note: item.converted ? "Converted from the source's per-kg price to per-tonne." : null,
      })),
      demand: {
        openDemandCount: internal.demands.length,
        openDemandT: internal.openDemandT,
        medianBudgetPerT: internal.demandMedianBudget == null ? null : inr(internal.demandMedianBudget),
        locations: internal.demandLocations.slice(0, 6),
      },
      transport: internal.transport,
      external: {
        status: external.status,
        reason: external.reason ?? null,
        query: external.query,
        retrievedAt: external.retrievedAt,
        resultCount: external.resultCount ?? 0,
      },
      reasoning,
      limitations: [
        'A recommendation is a market comparison, not a guarantee of sale or a formal valuation.',
        ...(prices.length === 0 ? ['No reliable price source was available for these filters. Enter your own price after checking the demand and comparable records.'] : []),
        ...(external.status === 'not_configured' ? ['External market search is not configured. Only GreenLoop listing and demand records were used.'] : []),
      ],
      generatedAt: new Date().toISOString(),
    };
  };

  return {
    async analytics(user) {
      defineProviderGuard(user);
      throttle(user.id, 'analytics', 60);
      const outcome = await run(() => {
        const dataset = datasetModel.load();
        const ownMaterials = dataset.materials.filter(material => owns(material.id, user) && !material.archivedAt);
        const ownIds = new Set(ownMaterials.map(material => material.id));
        const bookings = dataset.bookings.filter(booking => ownIds.has(booking.materialId));
        const offers = (dataset.offers ?? []).filter(offer => ownIds.has(offer.passportId));
        const verifications = dataset.verifications.filter(record => ownIds.has(record.materialId));
        const completedIds = new Set(verifications.filter(record => record.status === 'verified').map(record => record.materialId));
        const availableFor = material => {
          const committed = bookings.filter(booking => booking.materialId === material.id && booking.status !== 'cancelled').reduce((total, booking) => total + booking.tonnesT, 0);
          return Math.max(0, material.quantityT - committed);
        };
        const active = ownMaterials.filter(material => material.listingStatus !== 'draft' && material.listingStatus !== 'paused' && material.listingStatus !== 'archived' && material.status !== 'cancelled' && availableFor(material) > 0);
        const pending = ownMaterials.filter(material => material.listingStatus === 'draft' || material.listingStatus === 'paused' || ['evidence-submitted', 'under-review'].includes(material.verificationStatus));
        const marketPrice = material => {
          const comparables = dataset.materials
            .filter(item => item.id !== material.id && listingIsPublic(item) && normalize(item.type) === normalize(material.type) && Number(item.pricePerT) > 0)
            .map(item => Number(item.pricePerT));
          const marketMedian = median(comparables);
          return {
            materialId: material.id,
            materialType: material.type,
            ownPricePerT: material.pricePerT ?? null,
            marketMedianPerT: marketMedian == null ? null : inr(marketMedian),
            comparableCount: comparables.length,
            differencePercent: marketMedian && material.pricePerT ? round(((material.pricePerT - marketMedian) / marketMedian) * 100) : null,
          };
        };
        const transactions = verifications
          .filter(record => record.status === 'verified')
          .map(record => {
            const booking = dataset.bookings.find(item => item.id === record.bookingId);
            const material = dataset.materials.find(item => item.id === record.materialId);
            const price = Number(booking?.agreedPricePerT ?? material?.pricePerT ?? 0);
            return {
              verificationId: record.id,
              bookingId: record.bookingId,
              materialId: record.materialId,
              acceptedT: Number(record.acceptedT),
              rejectedT: Number(record.rejectedT),
              pricePerT: price || null,
              value: price ? inr(price * Number(record.acceptedT)) : null,
              verifiedAt: record.verifiedAt ?? null,
            };
          });
        const months = new Map();
        for (const transaction of transactions) {
          if (!transaction.verifiedAt) continue;
          const month = transaction.verifiedAt.slice(0, 7);
          const current = months.get(month) ?? { month, acceptedT: 0, value: 0, transactions: 0 };
          current.acceptedT += transaction.acceptedT;
          current.value += transaction.value ?? 0;
          current.transactions += 1;
          months.set(month, current);
        }
        const trend = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map(item => ({ ...item, acceptedT: round(item.acceptedT), averagePricePerT: item.acceptedT ? Math.round(item.value / item.acceptedT) : null }));
        const demandMap = new Map();
        for (const demand of dataset.demands) {
          if (!['OPEN', 'PARTIALLY_COVERED'].includes(demand.status)) continue;
          if (demand.targetProviderId && demand.targetProviderId !== user.email) continue;
          const key = normalize(demand.materialType);
          const current = demandMap.get(key) ?? { materialType: demand.materialType, demandCount: 0, requestedT: 0, coveredT: 0, budgets: [], locations: [] };
          current.demandCount += 1;
          current.requestedT += Number(demand.requiredT);
          current.coveredT += coveredFor(dataset, demand);
          if (Number(demand.budgetPerT) > 0) current.budgets.push(Number(demand.budgetPerT));
          if (demand.location) current.locations.push(demand.location);
          demandMap.set(key, current);
        }
        const demandByType = [...demandMap.values()].map(item => ({
          materialType: item.materialType,
          demandCount: item.demandCount,
          requestedT: round(item.requestedT),
          remainingT: round(Math.max(0, item.requestedT - item.coveredT)),
          medianBudgetPerT: median(item.budgets) == null ? null : inr(median(item.budgets)),
          locations: [...new Set(item.locations)].slice(0, 5),
        })).sort((a, b) => b.remainingT - a.remainingT);
        const listingPerformance = ownMaterials.map(material => {
          const materialOffers = offers.filter(offer => offer.passportId === material.id);
          const materialBookings = bookings.filter(booking => booking.materialId === material.id);
          const materialVerifications = verifications.filter(record => record.materialId === material.id && record.status === 'verified');
          return {
            ...listingView(material, dataset, user),
            offers: materialOffers.length,
            acceptedOffers: materialOffers.filter(offer => offer.status === 'accepted').length,
            reservations: materialBookings.filter(booking => booking.status === 'confirmed' || booking.status === 'hold').length,
            reservedT: round(materialBookings.filter(booking => booking.status === 'confirmed').reduce((total, booking) => total + booking.tonnesT, 0)),
            verifiedT: round(materialVerifications.reduce((total, record) => total + record.acceptedT, 0)),
          };
        }).sort((a, b) => (b.verifiedT + b.reservedT) - (a.verifiedT + a.reservedT));
        const completedTransactions = transactions.length;
        const totalAcceptedT = round(transactions.reduce((total, transaction) => total + transaction.acceptedT, 0));
        const totalTransactionValue = transactions.reduce((total, transaction) => total + (transaction.value ?? 0), 0);
        const pricedTransactions = transactions.filter(transaction => transaction.pricePerT != null && transaction.acceptedT > 0);
        return {
          dataSource: 'authenticated GreenLoop database records',
          generatedAt: new Date().toISOString(),
          listings: {
            total: ownMaterials.length,
            active: active.length,
            completed: completedIds.size,
            pending: pending.length,
            totalVolumeT: round(ownMaterials.reduce((total, material) => total + material.quantityT, 0)),
            availableVolumeT: round(ownMaterials.reduce((total, material) => total + availableFor(material), 0)),
          },
          demand: {
            openDemandCount: demandByType.reduce((total, item) => total + item.demandCount, 0),
            remainingT: round(demandByType.reduce((total, item) => total + item.remainingT, 0)),
            byType: demandByType,
          },
          performance: {
            offers: offers.length,
            acceptedOffers: offers.filter(offer => offer.status === 'accepted').length,
            confirmedReservations: bookings.filter(booking => booking.status === 'confirmed').length,
            heldReservations: bookings.filter(booking => booking.status === 'hold').length,
            reservedT: round(bookings.filter(booking => booking.status === 'confirmed').reduce((total, booking) => total + booking.tonnesT, 0)),
            verifiedT: totalAcceptedT,
            conversionRate: offers.length ? round((offers.filter(offer => offer.status === 'accepted').length / offers.length) * 100) : null,
            topListings: listingPerformance.slice(0, 5),
            viewsTracked: false,
            viewsNote: 'Listing views are not tracked. Performance uses offers, reservations, and verified transactions only.',
          },
          pricing: {
            comparisons: listingPerformance.map(item => marketPrice(dataset.materials.find(material => material.id === item.id))).filter(item => item?.comparableCount > 0 || item?.ownPricePerT != null),
            trend,
            trendSufficient: trend.length >= 2,
            trendNote: trend.length >= 2 ? 'Monthly values are based on verified accepted quantities and agreed/listed prices.' : 'Not enough verified months exist to show a historical price trend.',
          },
          transactions: {
            completedCount: completedTransactions,
            acceptedT: totalAcceptedT,
            totalValue: inr(totalTransactionValue),
            averagePricePerT: pricedTransactions.length ? Math.round(pricedTransactions.reduce((total, transaction) => total + transaction.pricePerT * transaction.acceptedT, 0) / Math.max(1, pricedTransactions.reduce((total, transaction) => total + transaction.acceptedT, 0))) : null,
            records: transactions.slice(-10).reverse(),
          },
        };
      });
      return outcome;
    },

    async priceAdvice(user, input) {
      defineProviderGuard(user);
      throttle(user.id, 'price', 20);
      requireThat(input && typeof input === 'object' && !Array.isArray(input), 'Invalid price request.', 400);
      const type = materialType(input.materialType);
      const quantityT = number(input.quantityT, 'quantity');
      const grade = input.grade ? choice(input.grade, ['A', 'B', 'C'], 'grade') : undefined;
      const condition = input.condition ? choice(input.condition, ['good', 'fair', 'poor'], 'condition') : undefined;
      const location = text(input.location, 'location', 250);
      const availableFrom = input.availableFrom ? date(input.availableFrom) : undefined;
      let materialId;
      if (input.materialId) {
        materialId = text(input.materialId, 'material ID', 100);
        requireThat(owns(materialId, user), 'You do not have permission to price this listing.', 403);
      }
      const normalized = { materialType: type, quantityT, grade, condition, location, availableFrom, materialId };
      const internal = await run(() => internalPriceEvidence(datasetModel.load(), user, normalized));
      const external = await marketPriceService.search({ materialType: type, location });
      return buildPriceAdvice(internal, external, normalized);
    },

    async listOwnListings(user) {
      defineProviderGuard(user);
      return run(() => {
        const dataset = datasetModel.load();
        return dataset.materials
          .filter(material => owns(material.id, user) && !material.archivedAt)
          .map(material => listingView(material, dataset, user));
      });
    },
  };
}
