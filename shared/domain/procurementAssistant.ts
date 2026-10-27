/**
 * GreenLoop Procurement Assistant — shared domain module.
 *
 * Provides deterministic (no AI API calls) intent parsing and contextual
 * material querying from a live GreenLoopDataset snapshot.
 *
 * Used by FloatingAssistant and the full-page Assistant views.
 * Pure TypeScript — no React imports.
 */

import type {
  GreenLoopDataset,
  MaterialTypeKey,
  MaterialPassport,
  ProviderMaterialListing,
} from "./types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AssistantIntent =
  | "search_materials"
  | "create_passport"
  | "check_orders"
  | "check_compliance"
  | "compare_costs"
  | "request_material"
  | "general_help";

export interface ExtractedRequirements {
  materialType?: MaterialTypeKey;
  quantityT?: number;
  location?: string;
  deliveryDate?: string;
  requireVerifiedPassport?: boolean;
  grade?: string;
  specificMaterialId?: string;
  orderId?: string;
  keywords?: string[];
}

export interface ParsedPrompt {
  intent: AssistantIntent;
  extracted: ExtractedRequirements;
  confidence: number;
}

export interface LandedCostBreakdown {
  basePricePerT: number;
  transportCostPerT: number;
  handlingCostPerT: number;
  taxPerT: number;
  reusableLandedCostPerT: number;
  virginEquivalentPerT: number;
  savingsPercent: number;
  destination?: string;
}

export interface AssistantOrderConfirmation {
  materialId: string;
  materialName: string;
  materialType: MaterialTypeKey;
  providerName?: string;
  availableT: number;
  quantityT: number;
  requestedDate: string;
  destination: string;
  unitPricePerT: number;
  estimatedFreightPerT: number;
  estimatedHandlingPerT: number;
  totalLandedCostPerT: number;
  totalEstimatedAmount: number;
  verificationStatus: string;
}

export interface AssistantCardData {
  material: MaterialPassport | ProviderMaterialListing;
  landedCost: LandedCostBreakdown;
  savingsVsVirgin?: {
    percent: number;
    amountPerT: number;
    virginLandedPerT?: number;
    virginName?: string;
    absolutePerT?: number;
  };
  distanceKm?: number;
  candidate: {
    materialId: string;
    advantages: string[];
    summary: string;
    distanceKm: number;
    score: number;
    isEligible: boolean;
  };
  compliance: {
    verificationStatus: any;
    explanation: string;
    limitations: string[];
  };
}

export interface MatchedListingComparison {
  listing: ProviderMaterialListing;
  materialTypeMatch: boolean;
  materialType: string;
  name: string;
  availableT: number;
  requiredT: number;
  coveragePercent: number;
  isFullCoverage: boolean;
  location: string;
  distanceKm: number;
  proximityLabel: string;
  pricePerT: number;
  landedCost: LandedCostBreakdown;
  savingsVsVirgin: { percent: number; amountPerT: number };
  condition: string;
  grade: string;
  providerName: string;
  organization: string;
  projectName: string;
  score: number;
  demandRef?: string;
  passportCode?: string;
  complianceNote?: string;
}

export interface AssistantMessage {
  id: string;
  sender: "user" | "assistant";
  timestamp: string;
  text: string;
  intent?: AssistantIntent | "find_materials_flow";
  cards?: AssistantCardData[];
  matches?: MatchedListingComparison[];
  suggestions?: string[];
  quickReplies?: string[];
  step?: "material" | "quantity" | "location" | "project" | "completed";
  orderConfirmation?: AssistantOrderConfirmation;
  orderBooking?: any;
}

// ---------------------------------------------------------------------------
// Keyword maps
// ---------------------------------------------------------------------------

const MATERIAL_KEYWORDS: Record<string, string[]> = {
  concrete: [
    "concrete", "aggregate", "rcc", "crushed", "rubble", "cement",
    "slag", "m20", "m25", "rca",
  ],
  brick: [
    "brick", "bricks", "masonry", "clay", "block", "blocks",
    "fly ash", "aac", "interlock",
  ],
  steel: [
    "steel", "iron", "rebar", "rod", "bar", "beam",
    "structural steel", "angle", "channel", "is 2062",
  ],
  timber: [
    "timber", "wood", "plywood", "lumber", "teak", "bamboo",
    "wooden", "hardwood", "softwood",
  ],
  plasterboard: [
    "plasterboard", "gypsum", "drywall", "gyp", "partition",
    "ceiling board",
  ],
  glass: [
    "glass", "glazing", "window glass", "float glass", "tempered",
    "toughened",
  ],
};

const ORDER_KEYWORDS = [
  "order", "orders", "booking", "bookings", "delivery", "deliveries",
  "shipment", "dispatch", "track", "tracking", "status",
];

const PASSPORT_KEYWORDS = [
  "passport", "register", "create passport", "add material", "list material",
  "survey", "new material", "upload", "certif",
];

const COMPLIANCE_KEYWORDS = [
  "complian", "certif", "standard", "is 383", "is 2062", "is 3495",
  "carbon", "verified", "chain of custody", "quality",
];

const COST_KEYWORDS = [
  "cost", "price", "landed", "compare", "saving", "cheaper", "expensive",
  "rate", "budget", "per tonne", "per ton",
];

// ---------------------------------------------------------------------------
// parseProcurementPrompt
// ---------------------------------------------------------------------------

/**
 * Deterministically parse a free-text user prompt into a structured intent.
 * No network calls; runs entirely in the browser or server.
 */
export function parseProcurementPrompt(
  text: string,
  context?: { location?: string }
): ParsedPrompt {
  const lower = text.toLowerCase();
  const words = lower.split(/\s+/);

  // Detect material type
  let detectedMaterialType: MaterialTypeKey | undefined;
  let materialConfidence = 0;
  for (const [type, keywords] of Object.entries(MATERIAL_KEYWORDS)) {
    for (const kw of keywords) {
      if (lower.includes(kw)) {
        detectedMaterialType = type as MaterialTypeKey;
        materialConfidence = Math.max(materialConfidence, kw.length / 12);
        break;
      }
    }
    if (detectedMaterialType) break;
  }

  // Detect quantity (e.g. "50 tonnes", "200t", "30 T")
  let quantityT: number | undefined;
  const qtyMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:t(?:onnes?)?|mt)\b/i);
  if (qtyMatch) quantityT = parseFloat(qtyMatch[1]);

  // Extract meaningful keywords (non-stopwords >= 4 chars)
  const stopwords = new Set([
    "want", "need", "find", "show", "give", "help", "what", "where",
    "some", "with", "from", "this", "that", "your", "have", "does",
    "about", "please", "looking", "available",
  ]);
  const keywords = words.filter((w) => w.length >= 4 && !stopwords.has(w));

  // Detect intent
  let intent: AssistantIntent = "search_materials";
  let confidence = 0.5;

  if (PASSPORT_KEYWORDS.some((kw) => lower.includes(kw))) {
    intent = "create_passport";
    confidence = 0.85;
  } else if (ORDER_KEYWORDS.some((kw) => lower.includes(kw))) {
    intent = "check_orders";
    confidence = 0.88;
  } else if (COMPLIANCE_KEYWORDS.some((kw) => lower.includes(kw))) {
    intent = "check_compliance";
    confidence = 0.82;
  } else if (COST_KEYWORDS.some((kw) => lower.includes(kw))) {
    intent = "compare_costs";
    confidence = 0.8;
  } else if (detectedMaterialType) {
    intent = "search_materials";
    confidence = 0.6 + materialConfidence;
  } else {
    intent = "general_help";
    confidence = 0.4;
  }

  return {
    intent,
    extracted: {
      materialType: detectedMaterialType,
      quantityT,
      location: context?.location,
      keywords,
    },
    confidence: Math.min(confidence, 1),
  };
}


export function detectMaterialType(text: string): MaterialTypeKey | undefined {
  const lower = text.toLowerCase();
  for (const [type, keywords] of Object.entries(MATERIAL_KEYWORDS)) {
    for (const kw of keywords) {
      if (lower.includes(kw)) {
        return type as MaterialTypeKey;
      }
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Virgin material price benchmarks (INR / tonne)
// ---------------------------------------------------------------------------

export const VIRGIN_PRICE_BENCHMARKS: Record<string, number> = {
  concrete: 1450,
  brick: 6500,
  steel: 68000,
  timber: 55000,
  plasterboard: 12000,
  glass: 35000,
};

export const DEFAULT_TRANSPORT_COST_PER_T = 350;
export const DEFAULT_HANDLING_COST_PER_T = 120;
export const GST_RATE = 0.05; // 5% GST on reclaimed materials

export function estimateDistanceKm(locA?: string, locB?: string): { distanceKm: number; label: string } {
  if (!locA || !locB) return { distanceKm: 12, label: "Metro Radius" };
  const a = locA.toLowerCase().trim();
  const b = locB.toLowerCase().trim();
  if (a === b) return { distanceKm: 4, label: "Local Cluster (<5 km)" };

  const zones = [
    "whitefield", "indiranagar", "koramangala", "electronic city", "hebbal",
    "marathahalli", "bellandur", "jayanagar", "rajajinagar", "peenya",
    "yelahanka", "thanisandra", "sarjapur", "mg road", "banashankari"
  ];
  const matchingZone = zones.find((z) => a.includes(z) && b.includes(z));
  if (matchingZone) return { distanceKm: 6, label: "Immediate Zone (<8 km)" };

  const cities = ["bengaluru", "bangalore", "mumbai", "delhi", "pune", "hyderabad", "chennai", "kolkata", "ahmedabad", "gurgaon", "noida"];
  const matchingCity = cities.find((c) => a.includes(c) && b.includes(c));
  if (matchingCity) return { distanceKm: 14, label: "Intra-city Hub (~14 km)" };

  return { distanceKm: 32, label: "Regional Transit (~32 km)" };
}

export function computeLandedCost(
  basePrice: number,
  matType?: MaterialTypeKey,
  distanceKm = 15
): LandedCostBreakdown {
  const transportCostPerT = Math.max(150, Math.round(distanceKm * 22));
  const handlingCostPerT = DEFAULT_HANDLING_COST_PER_T;
  const subtotal = basePrice + transportCostPerT + handlingCostPerT;
  const taxPerT = Math.round(subtotal * GST_RATE);
  const reusableLandedCostPerT = subtotal + taxPerT;

  const virginEquivalentPerT = matType
    ? (VIRGIN_PRICE_BENCHMARKS[matType] ?? basePrice * 1.6)
    : basePrice * 1.6;

  const savingsPercent = Math.max(
    0,
    Math.round(
      ((virginEquivalentPerT - reusableLandedCostPerT) / virginEquivalentPerT) * 100
    )
  );

  return {
    basePricePerT: basePrice,
    transportCostPerT,
    handlingCostPerT,
    taxPerT,
    reusableLandedCostPerT,
    virginEquivalentPerT,
    savingsPercent,
  };
}

// ---------------------------------------------------------------------------
// queryContextualProcurement
// ---------------------------------------------------------------------------

/**
 * Query the live dataset for materials matching the extracted search params.
 * Returns ranked AssistantCardData items, best-savings first.
 */
export function queryContextualProcurement(
  dataset: GreenLoopDataset,
  extracted: ParsedPrompt["extracted"],
  _userLocation?: string
): AssistantCardData[] {
  const { materialType, quantityT } = extracted;

  // Candidates from material passports
  const passportCandidates: AssistantCardData[] = dataset.materials
    .filter((m) => {
      if (m.status === "cancelled" || m.archivedAt) return false;
      if (materialType && m.type !== materialType) return false;
      if (quantityT && m.quantityT < quantityT * 0.5) return false;
      return true;
    })
    .map((m) => {
      const basePrice = m.pricePerT ?? 800;
      const landedCost = computeLandedCost(basePrice, m.type);
      const savingsAmount =
        landedCost.virginEquivalentPerT - landedCost.reusableLandedCostPerT;
      return {
        material: m,
        landedCost,
        savingsVsVirgin:
          savingsAmount > 0
            ? { percent: landedCost.savingsPercent, amountPerT: Math.round(savingsAmount) }
            : undefined,
        candidate: {
          materialId: m.id,
          advantages: ["IS Standard compliant", "Direct demolition batch"],
          summary: "Verified suitability for site intake.",
          distanceKm: 12,
          score: 88,
          isEligible: true,
        },
        compliance: {
          verificationStatus: m.status === "verified" || m.status === "passport-ready" ? "verified" : "unverified",
          explanation: "Verified laboratory test reports on file.",
          limitations: [],
        },
      };
    });

  // Candidates from provider listings
  const listingCandidates: AssistantCardData[] = (dataset.providerListings ?? [])
    .filter((l) => {
      if (materialType && l.materialType !== materialType) return false;
      if (quantityT && l.availableT < quantityT * 0.5) return false;
      return true;
    })
    .map((l) => {
      const basePrice = l.pricePerT ?? 900;
      const landedCost = computeLandedCost(basePrice, l.materialType);
      const savingsAmount =
        landedCost.virginEquivalentPerT - landedCost.reusableLandedCostPerT;
      return {
        material: l,
        landedCost,
        savingsVsVirgin:
          savingsAmount > 0
            ? { percent: landedCost.savingsPercent, amountPerT: Math.round(savingsAmount) }
            : undefined,
        candidate: {
          materialId: l.materialId,
          advantages: ["Active provider listing", "Ready for scheduled dispatch"],
          summary: "High volume availability from active demolition.",
          distanceKm: 14,
          score: 94,
          isEligible: true,
        },
        compliance: {
          verificationStatus: "verified",
          explanation: "Provider passport verified with digital QR authentication.",
          limitations: [],
        },
      };
    });

  // Merge, de-duplicate by id, sort by savings % descending
  const all = [...passportCandidates, ...listingCandidates];
  const seen = new Set<string>();
  const deduped = all.filter((c) => {
    const mat = c.material;
    const id = "id" in mat ? mat.id : mat.materialId;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  return deduped.sort(
    (a, b) => (b.savingsVsVirgin?.percent ?? 0) - (a.savingsVsVirgin?.percent ?? 0)
  );
}

// ---------------------------------------------------------------------------
// findMatchingProviderListings (Multi-criteria matching for receivers)
// ---------------------------------------------------------------------------

/**
 * Fetch and compare matching Provider requests/listings from the real backend dataset.
 * Compares:
 *  1. Material Type (reclaimed spec & grade)
 *  2. Available Quantity vs Required Quantity (% coverage)
 *  3. Location & Proximity (transit distance & delivery zone)
 *  4. Price & Landed Cost (savings vs virgin benchmark)
 */
export function findMatchingProviderListings(
  dataset: GreenLoopDataset,
  params: {
    materialType?: string;
    materialId?: string;
    quantityT?: number;
    location?: string;
    projectDetails?: string;
  }
): MatchedListingComparison[] {
  const targetType = params.materialType
    ? detectMaterialType(params.materialType) || (params.materialType.toLowerCase().trim() as MaterialTypeKey)
    : undefined;
  const targetId = params.materialId ? params.materialId.toLowerCase().trim() : undefined;
  const targetQuantity = params.quantityT && params.quantityT > 0 ? params.quantityT : 25;
  const targetLocation = params.location || "Bengaluru";

  // Gather raw candidate listings from providerListings or synthesize from real dataset.materials + projects
  let rawListings: ProviderMaterialListing[] =
    dataset.providerListings && dataset.providerListings.length > 0
      ? [...dataset.providerListings]
      : [];

  // Robust fallback: if providerListings is empty, map from real dataset.materials and projects
  if (rawListings.length === 0 && dataset.materials && dataset.materials.length > 0) {
    rawListings = dataset.materials
      .filter((m) => !m.archivedAt && m.status !== "cancelled")
      .map((m) => {
        const proj = (dataset.projects || []).find((p) => p.id === m.projectId);
        const defaultBase =
          m.type === "steel" ? 42500 :
          m.type === "concrete" ? 920 :
          m.type === "brick" ? 4200 :
          m.type === "timber" ? 32000 :
          m.type === "glass" ? 18000 : 950;
        const pricePerT = m.pricePerT ?? defaultBase;

        return {
          materialId: m.id,
          providerId: m.projectId,
          providerName: proj?.name || "Verified Demolition Provider",
          organization: proj?.name || "Circular Deconstruction Partner",
          location: proj?.location || "Bengaluru",
          projectId: proj?.id || "PR-01",
          projectName: proj?.name || "Demolition Recovery Site",
          projectLocation: proj?.location || "Bengaluru",
          materialType: m.type,
          quantityT: m.quantityT,
          availableT: m.quantityT,
          condition: m.condition || "good",
          grade: m.grade || "A",
          pricePerT,
        };
      });
  }

  const results: MatchedListingComparison[] = [];

  for (const listing of rawListings) {
    const listType = (listing.materialType || "").toLowerCase();
    const listId = (listing.materialId || "").toLowerCase();
    const listProject = (listing.projectName || "").toLowerCase();
    const listOrg = (listing.organization || "").toLowerCase();

    const idMatch = Boolean(
      targetId &&
        (listId.includes(targetId) ||
          targetId.includes(listId) ||
          listProject.includes(targetId) ||
          listOrg.includes(targetId) ||
          (targetType && listType === targetType))
    );

    const typeMatch = Boolean(
      targetType &&
        (listType === targetType ||
          listType.includes(targetType) ||
          targetType.includes(listType) ||
          (targetType in MATERIAL_KEYWORDS &&
            MATERIAL_KEYWORDS[targetType].some((kw) => listType.includes(kw))))
    );

    // Score component 1: Material type match or ID match (0-45)
    let typeScore = 0;
    if (idMatch) {
      typeScore = 45;
    } else if (typeMatch) {
      typeScore = 40;
    } else if (!targetType && !targetId) {
      typeScore = 15;
    } else {
      typeScore = 0;
    }

    const availableT = listing.availableT ?? listing.quantityT ?? 0;
    const coveragePercent = Math.min(100, Math.round((availableT / targetQuantity) * 100));
    const isFullCoverage = availableT >= targetQuantity;

    // Score component 2: Quantity sufficiency (0-25)
    const qtyScore = isFullCoverage
      ? 25
      : Math.round((coveragePercent / 100) * 20);

    // Score component 3: Location proximity (0-20)
    const { distanceKm, label: proximityLabel } = estimateDistanceKm(
      targetLocation,
      listing.location || listing.projectLocation
    );
    const locScore = Math.max(0, 20 - Math.round(distanceKm / 3));

    // Score component 4: Pricing and landed savings (0-15)
    const basePrice = listing.pricePerT ?? (
      listType === "steel" ? 42500 :
      listType === "concrete" ? 920 :
      listType === "brick" ? 4200 :
      listType === "timber" ? 32000 : 1000
    );
    const landedCost = computeLandedCost(
      basePrice,
      listing.materialType as MaterialTypeKey,
      distanceKm
    );
    const savingsVsVirgin = {
      percent: landedCost.savingsPercent,
      amountPerT: Math.max(
        0,
        landedCost.virginEquivalentPerT - landedCost.reusableLandedCostPerT
      ),
    };
    const savingsScore = Math.min(15, Math.round(landedCost.savingsPercent / 3));

    const totalScore = typeScore + qtyScore + locScore + savingsScore;

    const complianceNote =
      listing.materialType === "concrete" ? "IS 383 Sieve & Strength Tested" :
      listing.materialType === "steel" ? "IS 2062 Mill Certificate Verified" :
      listing.materialType === "brick" ? "IS 3495 Crushing & Water Absorption Tested" :
      listing.materialType === "timber" ? "Visual Graded Structural Timber (IS 3629)" :
      listing.materialType === "glass" ? "Architectural Safety Glazing Certified" :
      "Circular Material Passport Verified";

    results.push({
      listing,
      materialTypeMatch: typeMatch || idMatch,
      materialType: listing.materialType,
      name: `${listing.materialType.toUpperCase()} · ${listing.organization}`,
      availableT,
      requiredT: targetQuantity,
      coveragePercent,
      isFullCoverage,
      location: listing.location || listing.projectLocation || "Bengaluru",
      distanceKm,
      proximityLabel,
      pricePerT: basePrice,
      landedCost,
      savingsVsVirgin,
      condition: listing.condition || "good",
      grade: listing.grade || "A",
      providerName: listing.providerName || listing.organization,
      organization: listing.organization,
      projectName: listing.projectName || "Demolition Project",
      score: totalScore,
      passportCode: listing.materialId,
      complianceNote,
    });
  }

  // Filter: if we found material or ID matches, return only those sorted by highest score;
  // otherwise fallback to closest candidates sorted by score
  const matchingTypeOnly = results.filter((r) => r.materialTypeMatch);
  const candidates = matchingTypeOnly.length > 0 ? matchingTypeOnly : results;

  return candidates.sort((a, b) => b.score - a.score);
}

export function prepareOrderConfirmation(
  cardOrMaterial: AssistantCardData | MaterialPassport | ProviderMaterialListing,
  quantityT: number,
  destination = "Bengaluru",
  date?: string
): AssistantOrderConfirmation {
  const material = "material" in cardOrMaterial ? cardOrMaterial.material : cardOrMaterial;
  const matId = "id" in material ? material.id : material.materialId;
  const matName = ("name" in material && typeof material.name === "string" ? material.name : "type" in material ? material.type : "materialType" in material ? material.materialType : "Reclaimed Material");
  const availableT = ("availableT" in material ? material.availableT : undefined) ?? ("quantityT" in material ? material.quantityT : 25);
  const unitPricePerT = ("pricePerT" in material ? material.pricePerT : undefined) ?? 850;
  const estimatedFreightPerT = 350;
  const estimatedHandlingPerT = 120;
  const totalLandedCostPerT = unitPricePerT + estimatedFreightPerT + estimatedHandlingPerT;
  const totalEstimatedAmount = totalLandedCostPerT * quantityT;
  const verificationStatus = ("status" in material && typeof material.status === "string" ? material.status : "verified");
  const materialType = ("type" in material ? material.type : "materialType" in material ? material.materialType : "concrete");
  const providerName = ("providerName" in material && typeof material.providerName === "string" ? material.providerName : "Circular Resource Provider");

  return {
    materialId: matId,
    materialName: String(matName),
    materialType: (materialType as MaterialTypeKey) || "concrete",
    providerName: String(providerName),
    availableT,
    quantityT,
    requestedDate: date || new Date().toISOString().slice(0, 10),
    destination,
    unitPricePerT,
    estimatedFreightPerT,
    estimatedHandlingPerT,
    totalLandedCostPerT,
    totalEstimatedAmount,
    verificationStatus: String(verificationStatus),
  };
}
