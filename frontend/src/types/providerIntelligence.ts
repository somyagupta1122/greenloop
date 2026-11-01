export type PriceConfidence = "high" | "medium" | "low" | "unavailable";

export interface PriceSource {
  type: "greenloop_listing" | "greenloop_demand" | "external_market";
  title: string;
  url: string | null;
  date: string | null;
  dateBasis: string | null;
  pricePerT: number;
  originalPrice: number;
  originalUnit: string;
  quantityT: number | null;
  grade: string | null;
  condition: string | null;
  location: string | null;
  note: string | null;
}

export interface PriceAdvice {
  input: {
    materialType: string;
    quantityT: number;
    grade: string | null;
    condition: string | null;
    location: string;
    availableFrom: string | null;
    materialId: string | null;
  };
  currency: "INR";
  unit: "tonne";
  range: { low: number; high: number; median: number } | null;
  confidence: PriceConfidence;
  manualOnly: boolean;
  sourceCount: number;
  sources: PriceSource[];
  demand: {
    openDemandCount: number;
    openDemandT: number;
    medianBudgetPerT: number | null;
    locations: Array<{ location: string; quantityT: number; budgetPerT: number }>;
  };
  transport: {
    status: "estimated" | "unavailable";
    distanceKm?: number;
    freightPerT?: number;
    reason?: string;
    note?: string;
  };
  external: {
    status: string;
    reason: string | null;
    query: string;
    retrievedAt: string;
    resultCount: number;
  };
  reasoning: string[];
  limitations: string[];
  generatedAt: string;
}

export interface ProviderAnalytics {
  dataSource: string;
  generatedAt: string;
  listings: {
    total: number;
    active: number;
    completed: number;
    pending: number;
    totalVolumeT: number;
    availableVolumeT: number;
  };
  demand: {
    openDemandCount: number;
    remainingT: number;
    byType: Array<{
      materialType: string;
      demandCount: number;
      requestedT: number;
      remainingT: number;
      medianBudgetPerT: number | null;
      locations: string[];
    }>;
  };
  performance: {
    offers: number;
    acceptedOffers: number;
    confirmedReservations: number;
    heldReservations: number;
    reservedT: number;
    verifiedT: number;
    conversionRate: number | null;
    viewsTracked: boolean;
    viewsNote: string;
    topListings: Array<{
      id: string;
      type: string;
      quantityT: number;
      availableT: number;
      pricePerT: number | null;
      grade: string;
      condition: string;
      listingStatus: string;
      projectName: string | null;
      location: string | null;
      url: string;
      offers: number;
      acceptedOffers: number;
      reservations: number;
      reservedT: number;
      verifiedT: number;
    }>;
  };
  pricing: {
    comparisons: Array<{
      materialId: string;
      materialType: string;
      ownPricePerT: number | null;
      marketMedianPerT: number | null;
      comparableCount: number;
      differencePercent: number | null;
    }>;
    trend: Array<{
      month: string;
      acceptedT: number;
      value: number;
      transactions: number;
      averagePricePerT: number | null;
    }>;
    trendSufficient: boolean;
    trendNote: string;
  };
  transactions: {
    completedCount: number;
    acceptedT: number;
    totalValue: number;
    averagePricePerT: number | null;
    records: Array<{
      verificationId: string;
      bookingId: string;
      materialId: string;
      acceptedT: number;
      rejectedT: number;
      pricePerT: number | null;
      value: number | null;
      verifiedAt: string | null;
    }>;
  };
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  body: string;
  at: string;
}

export interface AssistantPreview {
  kind: "create" | "edit" | "status";
  title: string;
  fields: Array<{ label: string; value: string }>;
  warnings: string[];
  confirmLabel: string;
  note?: string;
  changes?: string[];
  owner?: string;
}

export interface AssistantListing {
  id: string;
  type: string;
  quantityT: number;
  pricePerT: number | null;
  grade: string;
  condition: string;
  listingStatus: string;
  project: string;
  location: string | null;
  url: string;
}

export interface AssistantResponse {
  sessionId: string;
  messages: AssistantMessage[];
  reply: AssistantMessage;
  preview: AssistantPreview | null;
  listings?: AssistantListing[];
  createdListing?: {
    id: string;
    type: string;
    quantityT: number;
    pricePerT?: number;
    listingStatus?: string;
  };
}
