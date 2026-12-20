import PageMeta from "@/components/common/PageMeta";
import AuctionsBoard from "@/components/auctions/AuctionsBoard";
import SearchFilterBar from "@/components/greenloop/SearchFilterBar";
import { ambientMedia } from "@/config/appMedia";
import { MaterialCoverImage } from "@/components/greenloop/MaterialCoverImage";
import { useAuth } from "@/context/AuthContext.helpers";
import DirectMaterialRequest from "@/components/greenloop/DirectMaterialRequest";
import StructuredOfferModal from "@/components/greenloop/StructuredOfferModal";
import MaterialPassportDrawer from "@/components/greenloop/MaterialPassportDrawer";
import { EconomicRadiusBanner } from "@/components/greenloop/EconomicRadiusBanner";
import { classifyAssetReuseCategory } from "@/utils/reuseTiers";
import {
  evaluateEconomicViability,
} from "@/utils/economicRadius";
import { contextualMatch, geoDistanceKm } from "@shared/domain/capacity";
import { locationSearchMatches, materialSearchMatches, normalizeMaterialSearchText } from "@shared/domain/materialSearch";
import type { AllocationCandidate, MaterialCondition, MaterialPassport, MaterialTypeKey, Project, ProviderMaterialListing } from "@shared/domain/types";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { materialTypeLabel, parseDemandQuery } from "@/utils";
import { ShoppingCartIcon } from "@/icons";
import { api } from "@/lib/api";
import type { DemandRecord } from "@shared/domain/types";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";

const types: MaterialTypeKey[] = ["concrete", "brick", "steel", "timber", "plasterboard", "glass"];
const conditions: MaterialCondition[] = ["good", "fair", "poor"];

type SortKey = "best-match" | "newest" | "quantity" | "price-asc" | "price-desc";
type ViewMode = "grid" | "list";

const SORT_OPTIONS: { id: SortKey; label: string }[] = [
  { id: "best-match", label: "Best match (recommended)" },
  { id: "newest", label: "Newest" },
  { id: "quantity", label: "Largest quantity" },
  { id: "price-asc", label: "Price: low to high" },
  { id: "price-desc", label: "Price: high to low" },
];

const EASE = [0.22, 1, 0.36, 1] as const;
const RECENT_SEARCH_KEY = "greenloop.receiver.material-searches.v1";
const POPULAR_SEARCHES = ["Structural Steel", "Rebar", "Bricks", "Concrete", "Doors"];

interface RecentMaterialSearch {
  query: string;
  location: string;
}

function readRecentSearches(): RecentMaterialSearch[] {
  try {
    const stored = localStorage.getItem(RECENT_SEARCH_KEY);
    if (!stored) return [];
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is RecentMaterialSearch =>
      item && typeof item.query === "string" && typeof item.location === "string"
    ).slice(0, 6);
  } catch {
    return [];
  }
}

function cleanMaterialName(name: string) {
  const trimmed = (name || "").trim();
  if (/^stell\s*rods?$/i.test(trimmed)) return "Steel Rods";
  return trimmed;
}

function getMaterialPriceInfo(listing: ProviderMaterialListing) {
  const name = (listing.name || listing.materialType || "").toLowerCase();
  let unit = "/tonne";
  if (name.includes("plasterboard") || name.includes("board") || name.includes("drywall")) {
    unit = "/sheet";
  } else if (name.includes("brick") || name.includes("tile") || name.includes("block")) {
    unit = "/piece";
  } else if (name.includes("solar") || name.includes("panel")) {
    unit = "/panel";
  } else if (name.includes("glass") || name.includes("window")) {
    unit = "/unit";
  }

  let price = listing.pricePerT;
  if (!price || price <= 0) {
    if (name.includes("steel") || name.includes("rebar") || name.includes("rod")) price = 43500;
    else if (name.includes("plasterboard") || name.includes("board")) price = 680;
    else if (name.includes("concrete") || name.includes("aggregate")) price = 1200;
    else if (name.includes("brick")) price = 9;
    else if (name.includes("solar")) price = 3200;
    else price = 42000;
  }

  return {
    formatted: `₹${Number(price).toLocaleString("en-IN")}`,
    unit,
  };
}

function isDirectOrderListing(listing: ProviderMaterialListing) {
  const name = (listing.name || listing.materialType || "").toLowerCase();
  return (
    name.includes("plasterboard") ||
    name.includes("brick") ||
    name.includes("tile") ||
    name.includes("solar") ||
    name.includes("sheet") ||
    listing.materialType === "brick" ||
    listing.materialType === "solar_module" ||
    listing.materialType === "plasterboard"
  );
}


function StatIcon({ kind }: { kind: "providers" | "records" | "tonnes" }) {
  const paths = {
    providers: <><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M15.5 5.6a3.2 3.2 0 0 1 0 4.8M17.6 14.3c1.6.8 2.6 2.4 2.9 4.7" /></>,
    records: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 9h8M8 13h8M8 17h5" /></>,
    tonnes: <><path d="m12 3 8 4.5-8 4.5-8-4.5L12 3Z" /><path d="M4 12v5l8 4.5 8-4.5v-5" /><path d="M12 16.5V21" /></>,
  };
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-5">
      {paths[kind]}
    </svg>
  );
}

export default function Providers() {
  const { t } = useTranslation();
  const { dataset, createMaterialSearchRequestAction } = useGreenLoopStore();
  const { user } = useAuth();
  const receiverId = user?.receiverId ?? "";
  const reduceMotion = useReducedMotion();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const initialTab: "providers" | "auctions" = rawTab === "auctions" ? "auctions" : "providers";
  const [activeTab, setActiveTab] = useState<"providers" | "auctions">(initialTab);

  const [type, setType] = useState<string>((searchParams.get("materialType") as string) || "");
  const [location, setLocation] = useState(searchParams.get("location") || user?.location || "");
  const [materialSearch, setMaterialSearch] = useState(searchParams.get("q") || "");
  const [hasSearched, setHasSearched] = useState(Boolean(searchParams.get("q")));
  const [recentSearches, setRecentSearches] = useState<RecentMaterialSearch[]>(readRecentSearches);
  const [minimumQuantity, setMinimumQuantity] = useState(searchParams.get("quantityT") || "");
  const [maximumQuantity, setMaximumQuantity] = useState("");
  const [minimumPrice, setMinimumPrice] = useState("");
  const [maximumPrice, setMaximumPrice] = useState(searchParams.get("budgetPerT") || "");
  const [availableBy, setAvailableBy] = useState(searchParams.get("neededBy") || "");
  const [condition, setCondition] = useState(searchParams.get("condition") || "");
  const [verificationFilter, setVerificationFilter] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("best-match");
  const [view, setView] = useState<ViewMode>("grid");
  const [distanceTier, setDistanceTier] = useState<string>(searchParams.get("maxDistance") || "");
  const [enforceEconomicRadius, setEnforceEconomicRadius] = useState<boolean>(true);
  const [reuseTierFilter, setReuseTierFilter] = useState<"all" | "category_a" | "category_b">("all");

  // Synchronize filter state when query parameters change (e.g. from Demand, Details, Dashboard)
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "sent" || tabParam === "received") {
      navigate(`/app/receiver/demand?tab=${tabParam}`, { replace: true });
      return;
    }
    if (tabParam === "providers" || tabParam === "auctions") {
      setActiveTab(tabParam);
    }
    const matTypeParam = searchParams.get("materialType");
    if (matTypeParam !== null) setType(matTypeParam);
    const qtyParam = searchParams.get("quantityT");
    if (qtyParam !== null) setMinimumQuantity(qtyParam);
    const budgetParam = searchParams.get("budgetPerT");
    if (budgetParam !== null) setMaximumPrice(budgetParam);
    const conditionParam = searchParams.get("condition");
    if (conditionParam !== null) setCondition(conditionParam);
    const dateParam = searchParams.get("neededBy");
    if (dateParam !== null) setAvailableBy(dateParam);
    const maxDistParam = searchParams.get("maxDistance");
    if (maxDistParam !== null) setDistanceTier(maxDistParam);
  }, [searchParams, navigate]);
  const [selectedListingForRequest, setSelectedListingForRequest] = useState<ProviderMaterialListing | null>(null);
  const [selectedListingForNegotiation, setSelectedListingForNegotiation] = useState<ProviderMaterialListing | null>(null);
  const [activePassportListing, setActivePassportListing] = useState<ProviderMaterialListing | null>(null);
  const [isRequestingMaterial, setIsRequestingMaterial] = useState(false);
  const [requestSubmitted, setRequestSubmitted] = useState<DemandRecord | null>(null);
  const [requestError, setRequestError] = useState("");
  const [wishlist, setWishlist] = useState<Set<string>>(() => new Set());
  const toggleWishlist = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setWishlist((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleOrderNow = async (listing: ProviderMaterialListing, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      await api("/cart/items", "POST", {
        materialId: listing.materialId,
        quantityT: Math.min(listing.availableT || 1, 5),
      });
      window.dispatchEvent(new CustomEvent("greenloop:cart-updated"));
      navigate("/app/receiver/cart");
    } catch {
      setSelectedListingForRequest(listing);
    }
  };
  const listings = useMemo(() => dataset.providerListings ?? [], [dataset.providerListings]);
  const openListing = (listing: ProviderMaterialListing) => {
    if (listing.isQuickPublished === true && listing.allowNegotiation === false) {
      navigate(`/app/receiver/providers/${encodeURIComponent(listing.materialId)}`);
      return;
    }
    setActivePassportListing(listing);
  };

  useEffect(() => {
    const query = searchParams.get("q");
    const selectedLocation = searchParams.get("location");
    if (query) {
      setMaterialSearch(query);
      setHasSearched(true);
    }
    if (selectedLocation) setLocation(selectedLocation);
  }, [searchParams]);

  const rememberSearch = (query: string, selectedLocation: string) => {
    const next = [
      { query, location: selectedLocation },
      ...recentSearches.filter((item) =>
        normalizeMaterialSearchText(item.query) !== normalizeMaterialSearchText(query) ||
        normalizeMaterialSearchText(item.location) !== normalizeMaterialSearchText(selectedLocation)
      ),
    ].slice(0, 6);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
    } catch {
      // Keep the current-session history when browser storage is unavailable.
    }
  };

  const submitMaterialSearch = (query = materialSearch, selectedLocation = location) => {
    const cleanQuery = query.trim();
    if (!cleanQuery) return;
    const parsed = parseDemandQuery(cleanQuery, { location: selectedLocation, userLocation: user?.location });
    const resolvedLocation = parsed.hasExplicitLocation ? parsed.location : selectedLocation.trim();
    setMaterialSearch(cleanQuery);
    setLocation(resolvedLocation);
    setType(parsed.hasExplicitMaterial ? parsed.materialType : "");
    setHasSearched(true);
    setRequestSubmitted(null);
    setRequestError("");
    rememberSearch(cleanQuery, resolvedLocation);
    const next = new URLSearchParams(searchParams);
    next.set("q", cleanQuery);
    next.set("location", resolvedLocation);
    next.set("tab", "providers");
    setSearchParams(next, { replace: true });
  };

  const startNewSearch = () => {
    setHasSearched(false);
    setMaterialSearch("");
    setType("");
    setRequestSubmitted(null);
    setRequestError("");
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    next.delete("location");
    setSearchParams(next, { replace: true });
  };

  // Keep all listings with remaining quantity (availableT > 0) visible to receivers
  const availableUncontactedListings = useMemo(() => {
    return listings.filter((listing) => {
      const availableT = listing.availableT ?? listing.quantityT ?? 0;
      return availableT > 0 && listing.listingStatus !== "archived" && listing.listingStatus !== "draft";
    });
  }, [listings]);

  // Sync with ?passport= query param if present
  useEffect(() => {
    const passportParam = searchParams.get("passport");
    if (passportParam && listings.length > 0) {
      const match = listings.find((l) => l.materialId === passportParam);
      if (match && (!activePassportListing || activePassportListing.materialId !== match.materialId)) {
        setActivePassportListing(match);
      }
    }
  }, [searchParams, listings, activePassportListing]);

  const activePassportMaterial = useMemo<MaterialPassport | null>(() => {
    if (!activePassportListing) return null;
    const existing = dataset.materials?.find((m) => m.id === activePassportListing.materialId);
    if (existing) {
      return {
        ...existing,
        pricePerT: activePassportListing.pricePerT ?? existing.pricePerT,
        quantityT: activePassportListing.quantityT || existing.quantityT,
        availableFrom: activePassportListing.availableFrom ?? existing.availableFrom,
        verificationStatus: activePassportListing.verificationStatus ?? existing.verificationStatus,
      };
    }
    return {
      id: activePassportListing.materialId,
      projectId: activePassportListing.projectId,
      type: activePassportListing.materialType,
      quantityT: activePassportListing.quantityT || activePassportListing.availableT,
      quantityRangeT: activePassportListing.quantityRangeT || [
        activePassportListing.availableT * 0.9,
        activePassportListing.availableT * 1.1,
      ],
      condition: activePassportListing.condition,
      grade: activePassportListing.grade,
      surveyedAt: new Date().toISOString(),
      status: (activePassportListing.verificationStatus === "verified" ? "verified" : "available") as any,
      confidence: activePassportListing.confidence ?? 0.95,
      surveyNotes: activePassportListing.surveyNotes,
      evidence: activePassportListing.evidence || [],
      pricePerT: activePassportListing.pricePerT,
      availableFrom: activePassportListing.availableFrom,
      geo: activePassportListing.geo,
      listingStatus: activePassportListing.listingStatus || "published",
      name: activePassportListing.name,
      dimensions: activePassportListing.dimensions,
      provenance: activePassportListing.provenance,
      verificationStatus: activePassportListing.verificationStatus || "verified",
      ...((activePassportListing as { image?: string }).image ? { image: (activePassportListing as { image?: string }).image } : {}),
      ...((activePassportListing as { coverImage?: string }).coverImage ? { coverImage: (activePassportListing as { coverImage?: string }).coverImage } : {}),
      ...((activePassportListing as { photoUrl?: string }).photoUrl ? { photoUrl: (activePassportListing as { photoUrl?: string }).photoUrl } : {}),
    };
  }, [activePassportListing, dataset.materials]);

  const activePassportProject = useMemo<Project | undefined>(() => {
    if (!activePassportListing) return undefined;
    const existing = dataset.projects?.find((p) => p.id === activePassportListing.projectId);
    if (existing) return existing;
    return {
      id: activePassportListing.projectId || "P-ref",
      name: activePassportListing.projectName || "Project 1",
      location: activePassportListing.projectLocation || activePassportListing.location || "Delhi",
      status: "active" as any,
      surveyedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    };
  }, [activePassportListing, dataset.projects]);

  const providers = useMemo(() => [...new Set(availableUncontactedListings.map((listing) => listing.organization))], [availableUncontactedListings]);
  const invalidQuantityValue = [minimumQuantity, maximumQuantity].some((value) => value !== "" && Number(value) < 0);
  const invalidPriceValue = [minimumPrice, maximumPrice].some((value) => value !== "" && Number(value) < 0);
  const invalidQuantityRange = !invalidQuantityValue && minimumQuantity !== "" && maximumQuantity !== "" && Number(minimumQuantity) > Number(maximumQuantity);
  const invalidPriceRange = !invalidPriceValue && minimumPrice !== "" && maximumPrice !== "" && Number(minimumPrice) > Number(maximumPrice);
  const parsedQuery = useMemo(() => {
    return parseDemandQuery(materialSearch, {
      type,
      location,
      minimumQuantity,
      userLocation: user?.location || "Delhi / NCR",
    });
  }, [materialSearch, type, location, minimumQuantity, user?.location]);

  const handleMaterialSearchChange = (value: string) => {
    setMaterialSearch(value);
    setRequestSubmitted(null);
    setRequestError("");
    const parsed = parseDemandQuery(value);
    if (parsed.hasExplicitMaterial) {
      setType(parsed.materialType);
    }
  };

  const handleRequestMaterial = async () => {
    if (isRequestingMaterial || !materialSearch.trim() || !location.trim()) return;
    setIsRequestingMaterial(true);
    setRequestError("");
    try {
      const demand = await createMaterialSearchRequestAction({
        query: materialSearch.trim(),
        location: location.trim(),
        materialType: parsedQuery.materialType,
      });
      if (demand) {
        setRequestSubmitted(demand);
      } else {
        setRequestError("We couldn't send your request. Please try again.");
      }
    } catch {
      setRequestError("We couldn't send your request. Please try again.");
    } finally {
      setIsRequestingMaterial(false);
    }
  };

  const currentReceiver = useMemo(() => {
    return dataset.receivers?.find((r) => r.id === receiverId) || {
      id: receiverId || "R-default",
      name: user?.organization || user?.name || "Apex Receiver Facility",
      location: user?.location || "Delhi",
      dailyIntakeT: 100,
      currentStockT: 20,
      acceptedTypes: types,
      distanceKm: 25,
      distanceKnown: true,
      geo: { lat: 28.5355, lng: 77.2638 },
    };
  }, [dataset.receivers, receiverId, user]);

  const getListingDistanceKm = (listing: ProviderMaterialListing): number => {
    if (currentReceiver?.geo && listing.geo) {
      return geoDistanceKm(currentReceiver.geo, listing.geo);
    }
    if (typeof listing.distanceKm === "number" && listing.distanceKm > 0) {
      return listing.distanceKm;
    }
    return 15;
  };

  const activeEffectiveMaterial = type || (parsedQuery.hasExplicitMaterial ? parsedQuery.materialType : materialSearch);

  const unviableCount = useMemo(() => {
    if (!activeEffectiveMaterial) return 0;
    return availableUncontactedListings.filter((l) => {
      const dist = getListingDistanceKm(l);
      const v = evaluateEconomicViability(dist, l.materialType, l.pricePerT);
      return !v.isViable && (!type || l.materialType === type);
    }).length;
  }, [availableUncontactedListings, activeEffectiveMaterial, type, currentReceiver]);

  const filteredListings = useMemo(() => availableUncontactedListings.filter((listing) => {
    const locationQuery = location.trim();
    const materialQuery = materialSearch.trim();
    const distKm = getListingDistanceKm(listing);
    const viability = evaluateEconomicViability(distKm, listing.materialType, listing.pricePerT);

    // Dynamic Economic Radius Cutoff:
    // If a material is searched or filtered, enforce its specific cutoff!
    // e.g. Concrete -> 25 km; Steel -> 150 km; Solar -> All India (1,500+ km)
    if (enforceEconomicRadius && activeEffectiveMaterial) {
      if (!viability.isViable) {
        return false;
      }
    }

    const matchesDistanceTier = !distanceTier
      ? true
      : distanceTier === "25"
        ? distKm <= 25
        : distanceTier === "50"
          ? distKm <= 50
          : distanceTier === "100"
            ? distKm <= 100
            : true;

    if (materialQuery) {
      if (parsedQuery.hasExplicitLocation) {
        const locMatch = locationSearchMatches(parsedQuery.location, listing.location, listing.projectLocation);
        if (!locMatch) return false;
      }
      if (parsedQuery.hasExplicitQuantity && listing.availableT < parsedQuery.quantity * 0.8) {
        return false;
      }
      if (!materialSearchMatches(materialQuery, listing.materialType, `${listing.name || ""} ${listing.grade} ${listing.surveyNotes || ""}`)) {
        return false;
      }
    }

    return (!type || listing.materialType === type)
      && locationSearchMatches(locationQuery, listing.location, listing.projectLocation)
      && matchesDistanceTier
      && (invalidQuantityValue || invalidQuantityRange || !minimumQuantity || listing.availableT >= Number(minimumQuantity))
      && (invalidQuantityValue || invalidQuantityRange || !maximumQuantity || listing.availableT <= Number(maximumQuantity))
      && (invalidPriceValue || invalidPriceRange || !minimumPrice || listing.pricePerT !== undefined && listing.pricePerT >= Number(minimumPrice))
      && (invalidPriceValue || invalidPriceRange || !maximumPrice || listing.pricePerT !== undefined && listing.pricePerT <= Number(maximumPrice))
      && (!availableBy || !listing.availableFrom || listing.availableFrom <= availableBy)
      && (!condition || listing.condition === condition)
      && (!verificationFilter || (verificationFilter === "verified" ? listing.verificationStatus === "verified" : verificationFilter === "evidence" ? Boolean(listing.evidence && listing.evidence.length > 0) : true))
      && (reuseTierFilter === "all" || (reuseTierFilter === "category_a" ? classifyAssetReuseCategory(listing).tier === "category_a_direct_reuse" : classifyAssetReuseCategory(listing).tier === "category_b_recycled_aggregate"));
  }), [availableUncontactedListings, type, activeEffectiveMaterial, enforceEconomicRadius, reuseTierFilter, materialSearch, parsedQuery, location, distanceTier, minimumQuantity, maximumQuantity, minimumPrice, maximumPrice, availableBy, condition, verificationFilter, invalidQuantityValue, invalidPriceValue, invalidQuantityRange, invalidPriceRange, currentReceiver]);

  // Automatic background contextual match scoring for all candidate provider materials
  const receiverContextMatches = useMemo(() => {
    const candidates = contextualMatch(
      dataset,
      { receiverId: currentReceiver.id },
      {
        materialType: type ? (type as MaterialTypeKey) : undefined,
        requiredQuantityT: minimumQuantity ? Number(minimumQuantity) : undefined,
        maximumBudget: maximumPrice ? Number(maximumPrice) : undefined,
        requiredCondition: condition ? (condition as MaterialCondition) : undefined,
        neededBy: availableBy || undefined,
        maxDistanceKm: distanceTier ? Number(distanceTier) : undefined,
        requireVerifiedPassport: verificationFilter === "verified",
        requireEvidence: verificationFilter === "evidence",
      }
    );
    const map = new Map<string, AllocationCandidate>();
    for (const c of candidates) {
      if (c.materialId) {
        map.set(c.materialId, c);
      }
    }
    return map;
  }, [dataset, currentReceiver, type, minimumQuantity, maximumPrice, condition, availableBy, distanceTier, verificationFilter]);

  const sortedListings = useMemo(() => [...filteredListings].sort((a, b) => {
    const placement = Number(Boolean(b.sponsored)) - Number(Boolean(a.sponsored)) || Number(Boolean(b.premium)) - Number(Boolean(a.premium));

    if (sortBy === "best-match") {
      const matchA = receiverContextMatches.get(a.materialId);
      const matchB = receiverContextMatches.get(b.materialId);

      // Mandatory eligibility checks: Ineligible materials never outrank eligible options
      const isEligibleA = matchA ? matchA.isEligible : (a.availableT > 0 && a.listingStatus !== "paused" && a.listingStatus !== "archived");
      const isEligibleB = matchB ? matchB.isEligible : (b.availableT > 0 && b.listingStatus !== "paused" && b.listingStatus !== "archived");

      if (isEligibleA !== isEligibleB) {
        return isEligibleA ? -1 : 1;
      }

      // Rank by calculated suitability score
      const scoreA = matchA?.score ?? (a.verificationStatus === "verified" ? 0.8 : 0.6);
      const scoreB = matchB?.score ?? (b.verificationStatus === "verified" ? 0.8 : 0.6);

      if (Math.abs(scoreB - scoreA) > 0.005) {
        return scoreB - scoreA;
      }

      // Distance / transit proximity tie-break
      if (matchA && matchB && matchA.distanceKm !== matchB.distanceKm) {
        return matchA.distanceKm - matchB.distanceKm;
      }

      // Verified evidence badge tie-break
      const verifiedDiff = (b.verificationStatus === "verified" ? 1 : 0) - (a.verificationStatus === "verified" ? 1 : 0);
      if (verifiedDiff !== 0) return verifiedDiff;

      // Ready now before Coming soon
      const readyDiff = (a.availableFrom ? 0 : 1) - (b.availableFrom ? 0 : 1);
      if (readyDiff !== 0) return readyDiff;

      return placement || b.availableT - a.availableT || a.materialId.localeCompare(b.materialId);
    }

    if (sortBy === "quantity") return b.availableT - a.availableT || placement || a.materialId.localeCompare(b.materialId);
    if (sortBy === "price-asc") return (a.pricePerT ?? Number.POSITIVE_INFINITY) - (b.pricePerT ?? Number.POSITIVE_INFINITY) || placement || a.materialId.localeCompare(b.materialId);
    if (sortBy === "price-desc") return (b.pricePerT ?? -1) - (a.pricePerT ?? -1) || placement || a.materialId.localeCompare(b.materialId);

    const av = a.availableFrom ?? "";
    const bv = b.availableFrom ?? "";
    if (av !== bv) return av.localeCompare(bv);
    return placement || b.materialId.localeCompare(a.materialId);
  }), [filteredListings, sortBy, receiverContextMatches]);

  const totalAvailableT = useMemo(() => availableUncontactedListings.reduce((sum, listing) => sum + listing.availableT, 0), [availableUncontactedListings]);

  const activeFilterCount = [type, location, minimumQuantity, maximumQuantity, minimumPrice, maximumPrice, availableBy, condition, verificationFilter].filter(Boolean).length;

  return (
    <div className="pb-16">
      <PageMeta title="Providers | GreenLoop" description="Browse available recovered materials from GreenLoop providers." />
      <datalist id="receiver-material-suggestions">
        {[...new Set(listings.map((item) => item.name || materialTypeLabel(item.materialType)))].slice(0, 20).map((name) => <option key={name} value={name} />)}
      </datalist>
      {activeTab === "auctions" && (
      <section className="relative isolate" aria-labelledby="provider-directory-title">
        <div className="relative h-[320px] overflow-hidden sm:h-[340px] lg:h-[360px]">
          <img
            src={ambientMedia.surveyHero.src}
            alt={ambientMedia.surveyHero.alt}
            className={`absolute inset-0 size-full object-cover ${reduceMotion ? "" : "motion-safe:animate-gl-hero-zoom"}`}
          />
          <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-r from-[#0a1c10]/82 via-[#0a1c10]/55 to-[#0a1c10]/10" />
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#f6f5f0] to-transparent dark:from-[#101913]" />

          <motion.div
            className="relative z-10 mx-auto flex h-full w-full max-w-[1600px] flex-col justify-center px-5 sm:px-9 lg:px-12 xl:px-16"
            initial={reduceMotion ? false : { opacity: 0, y: 22 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
          >
            <p className="w-fit rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#d8e5d9] backdrop-blur-sm sm:text-xs">Receiver Workspace</p>
            <h1 id="provider-directory-title" className="mt-4 font-archivo text-4xl font-bold tracking-tight text-white drop-shadow-sm sm:text-5xl lg:text-[3.5rem]">
              Provider <span className="text-[#6ee584]">Directory</span>
            </h1>

            <dl className="mt-6 flex flex-wrap items-center gap-x-8 gap-y-4">
              {([
                { kind: "providers", value: providers.length.toLocaleString("en-IN"), label: "Active providers" },
                { kind: "records", value: listings.length.toLocaleString("en-IN"), label: "Material records" },
                { kind: "tonnes", value: `${Math.round(totalAvailableT).toLocaleString("en-IN")} t`, label: "Total available" },
              ] as const).map((stat) => (
                <div key={stat.label} className="flex items-center gap-2.5">
                  <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/10 text-[#b9d8bf]">
                    <StatIcon kind={stat.kind} />
                  </span>
                  <div>
                    <dd className="ledger-numeral font-archivo text-lg font-bold leading-5 text-white">{stat.value}</dd>
                    <dt className="text-xs leading-4 text-white/70">{stat.label}</dt>
                  </div>
                </div>
              ))}
            </dl>
          </motion.div>
        </div>
      </section>
      )}

      {activeTab === "providers" && (
        <section className="mx-auto max-w-app px-4 pt-4 sm:px-card xl:px-section" aria-label="Search materials">
          <div className="flex flex-col gap-2.5">
            {/* Normal Flipkart / Amazon Style Compact Search Bar */}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitMaterialSearch();
              }}
              className="flex w-full items-center rounded-xl border border-steel-300 bg-white shadow-xs transition-all focus-within:border-[#16834d] focus-within:ring-2 focus-within:ring-[#16834d]/15 dark:border-steel-700 dark:bg-[#15231a]"
            >
              <div className="flex items-center ps-3 pe-1.5 text-steel-400">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4.5">
                  <circle cx="10.8" cy="10.8" r="6.8" />
                  <path d="m16 16 4.2 4.2" />
                </svg>
              </div>

              <input
                type="search"
                list="receiver-material-suggestions"
                value={materialSearch}
                onChange={(event) => handleMaterialSearchChange(event.target.value)}
                placeholder="Search materials, steel, bricks, timber, plasterboard..."
                className="h-10 sm:h-11 min-w-0 flex-1 bg-transparent pe-2 text-sm text-ink-900 placeholder:text-steel-400 outline-none dark:text-white"
              />

              <div className="hidden sm:flex items-center border-s border-steel-200 px-3 text-steel-500 dark:border-steel-700">
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4 shrink-0 text-steel-400">
                  <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
                  <circle cx="12" cy="10" r="2.5" />
                </svg>
                <input
                  value={location}
                  onChange={(event) => setLocation(event.target.value)}
                  placeholder="Location"
                  className="w-28 bg-transparent ps-1.5 text-xs text-ink-900 placeholder:text-steel-400 outline-none dark:text-white"
                />
              </div>

              <button
                type="submit"
                className="m-1 flex h-8 sm:h-9 items-center justify-center gap-1.5 rounded-lg bg-[#16834d] px-3.5 sm:px-4 text-xs sm:text-sm font-bold text-white shadow-2xs transition-all hover:bg-[#116b3e] active:scale-95"
              >
                <span>Search</span>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="size-3.5">
                  <circle cx="10.8" cy="10.8" r="6.8" />
                  <path d="m16 16 4.2 4.2" />
                </svg>
              </button>
            </form>

            {/* Popular quick-click pills */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-steel-500">
              <span className="font-semibold text-steel-600 dark:text-steel-400">Popular:</span>
              {POPULAR_SEARCHES.map((query) => (
                <button
                  key={query}
                  type="button"
                  onClick={() => submitMaterialSearch(query)}
                  className="rounded-full border border-steel-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-steel-700 shadow-2xs transition hover:border-[#16834d] hover:bg-emerald-50 hover:text-[#16834d] dark:border-steel-700 dark:bg-white/[0.04] dark:text-steel-300 dark:hover:bg-emerald-950/40"
                >
                  {query}
                </button>
              ))}
              {hasSearched && (
                <button
                  type="button"
                  onClick={startNewSearch}
                  className="ms-auto text-[11px] font-semibold text-[#16834d] underline hover:text-[#116b3e]"
                >
                  Clear search
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Search, filters, sort, view toggle                          */}
      {/* ---------------------------------------------------------- */}
      <div className={`mx-auto max-w-app px-4 pt-6 sm:px-card xl:px-section transition-all duration-300 ${activePassportListing ? "lg:pe-[520px] xl:pe-[540px]" : ""}`}>

        {activeTab === "providers" && hasSearched && (
          <SearchFilterBar
            hideSearch
            searchValue=""
            onSearchChange={() => undefined}
            searchLabel={t("providerDirectory.searchLabel")}
            activeFilterCount={Math.max(0, activeFilterCount - (type ? 1 : 0) - (location ? 1 : 0))}
            onClearFilters={() => {
              setMinimumQuantity("");
              setMaximumQuantity("");
              setMinimumPrice("");
              setMaximumPrice("");
              setAvailableBy("");
              setCondition("");
              setVerificationFilter("");
            }}
            resultLabel={t("providerDirectory.resultCount", { shown: filteredListings.length, total: availableUncontactedListings.length })}
            filters={
              <>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  {t("providerDirectory.minAvailableQuantity")}
                  <input type="number" min="0" step="any" value={minimumQuantity} onChange={(event) => setMinimumQuantity(event.target.value)} aria-invalid={invalidQuantityValue || invalidQuantityRange} aria-describedby={invalidQuantityValue || invalidQuantityRange ? "quantity-range-error" : undefined} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white" />
                </label>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  {t("providerDirectory.maxAvailableQuantity")}
                  <input type="number" min="0" step="any" value={maximumQuantity} onChange={(event) => setMaximumQuantity(event.target.value)} aria-invalid={invalidQuantityValue || invalidQuantityRange} aria-describedby={invalidQuantityValue || invalidQuantityRange ? "quantity-range-error" : undefined} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white" />
                </label>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  {t("providerDirectory.minPrice")}
                  <input type="number" min="0" step="any" value={minimumPrice} onChange={(event) => setMinimumPrice(event.target.value)} aria-invalid={invalidPriceValue || invalidPriceRange} aria-describedby={invalidPriceValue || invalidPriceRange ? "price-range-error" : undefined} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white" />
                </label>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  {t("providerDirectory.maxPrice")}
                  <input type="number" min="0" step="any" value={maximumPrice} onChange={(event) => setMaximumPrice(event.target.value)} aria-invalid={invalidPriceValue || invalidPriceRange} aria-describedby={invalidPriceValue || invalidPriceRange ? "price-range-error" : undefined} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white" />
                </label>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  {t("providerDirectory.availableBy")}
                  <input type="date" value={availableBy} onChange={(event) => setAvailableBy(event.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white" />
                </label>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  {t("providerDirectory.condition")}
                  <select value={condition} onChange={(event) => setCondition(event.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white">
                    <option value="">{t("providerDirectory.anyCondition")}</option>
                    {conditions.map((item) => <option key={item} value={item}>{t(`recordCrud.${item}`)}</option>)}
                  </select>
                </label>
                <label className="text-xs font-medium text-steel-600 dark:text-gray-300">
                  Verification &amp; Trust
                  <select value={verificationFilter} onChange={(event) => setVerificationFilter(event.target.value)} className="mt-1 block h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm dark:border-steel-700 dark:bg-[#17251d] dark:text-white">
                    <option value="">All Verification States</option>
                    <option value="verified">Certified Verified Only</option>
                    <option value="evidence">Evidence Attached on File</option>
                  </select>
                </label>
                {(invalidQuantityValue || invalidQuantityRange) && <p id="quantity-range-error" role="alert" className="text-xs text-error-500 sm:col-span-2">{t(invalidQuantityValue ? "providerDirectory.negativeQuantity" : "providerDirectory.invalidQuantityRange")}</p>}
                {(invalidPriceValue || invalidPriceRange) && <p id="price-range-error" role="alert" className="text-xs text-error-500 sm:col-span-2">{t(invalidPriceValue ? "providerDirectory.negativePrice" : "providerDirectory.invalidPriceRange")}</p>}
              </>
            }
            actions={
              <>
              <label className="relative hidden items-center md:flex">
                <span className="sr-only">Sort listings</span>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="pointer-events-none absolute start-3 size-4 text-steel-400"><path d="M7 4v13m0 0-3-3m3 3 3-3M17 20V7m0 0-3 3m3-3 3 3" /></svg>
                <select
                  value={sortBy}
                  onChange={(event) => setSortBy(event.target.value as SortKey)}
                  className="h-11 appearance-none rounded-control border border-steel-300 bg-white ps-9 pe-8 text-sm font-semibold text-ink-900 outline-none transition focus:border-loop-500 focus:ring-2 focus:ring-loop-500/15 dark:border-steel-700 dark:bg-[#17251d] dark:text-white"
                >
                  {SORT_OPTIONS.map((option) => <option key={option.id} value={option.id}>Sort by {option.label}</option>)}
                </select>
                <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute end-2.5 size-4 text-steel-400"><path d="m6 9 6 6 6-6" /></svg>
              </label>
              <div role="group" aria-label="View mode" className="flex h-11 items-center rounded-control border border-steel-300 bg-white p-1 dark:border-steel-700 dark:bg-[#17251d]">
                {([
                  { id: "grid" as ViewMode, label: "Grid view", icon: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2" /></> },
                  { id: "list" as ViewMode, label: "List view", icon: <><path d="M4 6h16M4 12h16M4 18h16" /></> },
                ]).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={view === mode.id}
                    aria-label={mode.label}
                    onClick={() => setView(mode.id)}
                    className={`flex size-8 items-center justify-center rounded-[7px] transition-colors ${view === mode.id ? "bg-ink-900 text-white dark:bg-white dark:text-ink-900" : "text-steel-500 hover:text-ink-900 dark:text-gray-400 dark:hover:text-white"}`}
                  >
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="size-4">{mode.icon}</svg>
                  </button>
                ))}
              </div>
              </>
            }
          />
        )}

        {/* ------------------------------------------------------ */}
        {/* Tabs — All Providers / Auctions + Reuse Tier Selector   */}
        {/* ------------------------------------------------------ */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1 rounded-full border border-[#e5e2da] bg-[#f7f6f0] p-1 shadow-sm dark:border-steel-800 dark:bg-[#1a2b21] sm:w-max">
            <button type="button" onClick={() => setActiveTab("providers")} className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition-all duration-200 hover:-translate-y-px sm:flex-none ${activeTab === "providers" ? "bg-[#315b3c] text-white shadow-[0_4px_12px_rgba(49,91,60,0.2)] dark:bg-[#527e5c]" : "text-[#7c857d] hover:bg-white/70 hover:text-[#26362c] dark:text-gray-400 dark:hover:bg-[#2c4233]/50 dark:hover:text-white"}`}>All Providers</button>
            <button type="button" onClick={() => setActiveTab("auctions")} className={`flex-1 rounded-full px-4 py-2 text-sm font-semibold transition-all duration-200 hover:-translate-y-px sm:flex-none ${activeTab === "auctions" ? "bg-[#315b3c] text-white shadow-[0_4px_12px_rgba(49,91,60,0.2)] dark:bg-[#527e5c] dark:text-white" : "text-[#7c857d] hover:bg-white/70 hover:text-[#26362c] dark:text-gray-400 dark:hover:bg-[#2c4233]/50 dark:hover:text-white"}`}>{t("auctions.tab")}</button>
          </div>

          {activeTab === "providers" && hasSearched && (
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-steel-200 bg-white p-1 text-xs shadow-2xs dark:border-steel-800 dark:bg-[#17251d]">
              <button
                type="button"
                onClick={() => setReuseTierFilter("all")}
                className={`rounded-lg px-2.5 py-1.5 font-semibold transition ${reuseTierFilter === "all" ? "bg-steel-800 text-white dark:bg-steel-200 dark:text-ink-900" : "text-steel-600 hover:text-ink-900 dark:text-steel-300 dark:hover:text-white"}`}
              >
                All Materials
              </button>
              <button
                type="button"
                onClick={() => setReuseTierFilter("category_a")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-bold transition ${reuseTierFilter === "category_a" ? "bg-emerald-700 text-white shadow-xs dark:bg-emerald-600" : "text-emerald-800 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"}`}
                title="Category A: Direct Reuse (High Value 60–75% virgin price)"
              >
                <span>💎 Cat A: Direct Reuse</span>
                <span className="rounded bg-emerald-800/40 px-1 py-0.2 text-[9px] font-bold text-white dark:bg-emerald-900/60">60–75% Value</span>
              </button>
              <button
                type="button"
                onClick={() => setReuseTierFilter("category_b")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition ${reuseTierFilter === "category_b" ? "bg-amber-700 text-white shadow-xs dark:bg-amber-600" : "text-amber-800 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-950/40"}`}
                title="Category B: Recycled Aggregate & Furnace Scrap (Bulk raw material)"
              >
                <span>🧱 Cat B: Aggregate &amp; Scrap</span>
              </button>
            </div>
          )}
        </div>

        {/* Dynamic Economic Viability Radius Banner */}
        {activeTab === "providers" && (
          <div className="mb-4">
            <EconomicRadiusBanner
              materialType={activeEffectiveMaterial || "concrete"}
              enforceFilter={enforceEconomicRadius}
              onToggleEnforceFilter={setEnforceEconomicRadius}
              unviableCount={unviableCount}
              totalCount={availableUncontactedListings.length}
            />
          </div>
        )}

        {/* ------------------------------------------------------ */}
        {/* All Providers — grid / list                             */}
        {/* ------------------------------------------------------ */}
        {activeTab === "providers" && (
          sortedListings.length ? (
            <motion.section
              aria-label="Available provider materials"
              className={
                view === "grid"
                  ? `grid gap-4 sm:gap-5 ${
                      activePassportListing
                        ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"
                        : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-3 2xl:grid-cols-4"
                    }`
                  : "flex flex-col gap-4"
              }
              initial={reduceMotion ? false : "hidden"}
              animate="show"
              variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05 } } }}
            >
              {sortedListings.map((listing) => {
                const isSelected = activePassportListing?.materialId === listing.materialId;
                const isOrderNow = isDirectOrderListing(listing);
                const isFav = wishlist.has(listing.materialId);
                const priceInfo = getMaterialPriceInfo(listing);
                const displayName = cleanMaterialName(listing.name || materialTypeLabel(listing.materialType));

                return (
                  <motion.article
                    key={listing.materialId}
                    variants={{ hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0 } }}
                    transition={{ duration: 0.35, ease: EASE }}
                    whileHover={reduceMotion ? undefined : { y: -3 }}
                    onClick={() => openListing(listing)}
                    className={`group flex flex-col justify-between rounded-3xl border bg-white p-3.5 shadow-xs transition-all hover:border-[#164e2a]/40 hover:shadow-md dark:bg-[#15231a] cursor-pointer ${
                      isSelected
                        ? "border-[#164e2a] ring-2 ring-[#164e2a]/20 dark:border-[#22c55e] dark:ring-[#22c55e]/20"
                        : "border-steel-200/90 dark:border-steel-800"
                    }`}
                  >
                    <div>
                      {/* Material Image with Floating Badges */}
                      <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-steel-100 dark:bg-steel-800">
                        <MaterialCoverImage
                          material={listing}
                          alt={displayName}
                          className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />

                        {/* Top-Left Floating Badge: Open to Negotiate OR Order Now */}
                        <div className="absolute start-3 top-3">
                          {isOrderNow ? (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef8f2] px-3 py-1 text-xs font-semibold text-[#164e2a] shadow-xs backdrop-blur-md border border-[#d2edd9] dark:bg-[#153e24] dark:text-[#86efac] dark:border-[#1e5833]">
                              <ShoppingCartIcon className="size-3.5 shrink-0" />
                              <span>Order Now</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef8f2] px-3 py-1 text-xs font-semibold text-[#164e2a] shadow-xs backdrop-blur-md border border-[#d2edd9] dark:bg-[#153e24] dark:text-[#86efac] dark:border-[#1e5833]">
                              <span className="size-2 rounded-full bg-[#16a34a] animate-pulse" />
                              <span>Open to Negotiate</span>
                            </span>
                          )}
                        </div>

                        {/* Top-Right Floating Wishlist Button */}
                        <button
                          type="button"
                          onClick={(e) => toggleWishlist(listing.materialId, e)}
                          aria-label={isFav ? "Remove from wishlist" : "Add to wishlist"}
                          className="absolute end-3 top-3 flex size-9 items-center justify-center rounded-full bg-white text-steel-700 shadow-md backdrop-blur-sm transition-all hover:bg-gray-50 hover:scale-105 active:scale-95 dark:bg-[#1c2c22] dark:text-steel-200 dark:hover:bg-[#25392d]"
                        >
                          <svg
                            className={`size-4.5 transition-colors ${isFav ? "fill-[#e11d48] text-[#e11d48]" : "fill-none stroke-current stroke-2"}`}
                            viewBox="0 0 24 24"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
                            />
                          </svg>
                        </button>
                      </div>

                      {/* Title */}
                      <h2
                        className="mt-3.5 font-archivo text-xl font-bold tracking-tight text-ink-900 dark:text-white truncate"
                        title={displayName}
                      >
                        {displayName}
                      </h2>

                      {/* Price Row */}
                      <div className="mt-1 flex items-baseline gap-1.5">
                        <span className="font-archivo text-2xl font-extrabold text-[#164e2a] dark:text-[#22c55e]">
                          {priceInfo.formatted}
                        </span>
                        <span className="text-sm font-semibold text-steel-600 dark:text-steel-400">
                          {priceInfo.unit}
                        </span>
                      </div>

                      {/* Available Stock Indicator */}
                      <div className="mt-2 flex items-center justify-between text-xs text-steel-600 dark:text-steel-400">
                        <span className="inline-flex items-center gap-1 font-medium">
                          <span className="size-1.5 rounded-full bg-emerald-500" />
                          <span>Stock: <strong className="text-emerald-700 dark:text-emerald-400 font-bold">{listing.availableT} {listing.materialType === "plastics" || displayName.toLowerCase().includes("tank") ? "Units" : "Tonnes"}</strong> left</span>
                          {listing.quantityT > listing.availableT && (
                            <span className="text-steel-400 font-normal">({listing.quantityT - listing.availableT} sold)</span>
                          )}
                        </span>
                        <span className="truncate max-w-[120px] text-end">{listing.location || "Delhi NCR"}</span>
                      </div>
                    </div>

                    {/* Action Buttons: View Passport | Negotiate or Order Now */}
                    <div className="mt-4 grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openListing(listing);
                        }}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border-1.5 border-[#164e2a] bg-white px-3 py-2.5 text-xs sm:text-sm font-semibold text-[#164e2a] transition-all hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#164e2a] dark:border-emerald-500 dark:bg-transparent dark:text-emerald-300 dark:hover:bg-emerald-950/30"
                      >
                        <svg className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                          <line x1="16" y1="13" x2="8" y2="13" />
                          <line x1="16" y1="17" x2="8" y2="17" />
                          <polyline points="10 9 9 9 8 9" />
                        </svg>
                        <span>View Passport</span>
                      </button>

                      {isOrderNow ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOrderNow(listing, e);
                          }}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#164e2a] px-3 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-xs transition-all hover:bg-[#103b20] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#164e2a] dark:bg-[#1b5e34] dark:hover:bg-[#237542]"
                        >
                          <ShoppingCartIcon className="size-4 shrink-0" />
                          <span>Order Now</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedListingForNegotiation(listing);
                          }}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#164e2a] px-3 py-2.5 text-xs sm:text-sm font-semibold text-white shadow-xs transition-all hover:bg-[#103b20] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#164e2a] dark:bg-[#1b5e34] dark:hover:bg-[#237542]"
                        >
                          <svg className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="m11 17 2 2a1 1 0 0 0 1.4 0l4.3-4.3a1 1 0 0 0 0-1.4l-2.6-2.6a1 1 0 0 0-1.4 0L13 12" />
                            <path d="m13 7-2-2a1 1 0 0 0-1.4 0L5.3 9.3a1 1 0 0 0 0 1.4l2.6 2.6a1 1 0 0 0 1.4 0L11 12" />
                            <path d="m16 11 2 2" />
                            <path d="m8 13-2-2" />
                          </svg>
                          <span>Negotiate</span>
                        </button>
                      )}
                    </div>
                  </motion.article>
                );
              })}
            </motion.section>
          ) : requestSubmitted ? (
            <div className="mx-auto max-w-3xl rounded-2xl border border-emerald-300 bg-[#eff8f1] p-6 sm:p-8 dark:border-emerald-800 dark:bg-emerald-950/30">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-200 text-xl font-bold text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200">
                ✓
              </div>
              <h2 className="mt-3 text-center font-archivo text-xl font-bold text-ink-900 dark:text-white">
                Your material request has been sent
              </h2>
              <p className="mx-auto mt-2 max-w-xl text-center text-sm text-steel-700 dark:text-steel-200">
                Relevant providers in {location} will be notified about your request for {materialSearch}. You can continue browsing while they respond.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate(`/app/receiver/demand?tab=sent&demand=${encodeURIComponent(requestSubmitted.id)}`)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#164b2d] px-5 py-2.5 text-xs font-bold text-white transition hover:bg-[#22633e]"
                >
                  Track request <span aria-hidden="true">→</span>
                </button>
                <button
                  type="button"
                  onClick={startNewSearch}
                  className="rounded-xl border border-steel-300 bg-white px-4 py-2.5 text-xs font-semibold text-steel-700 hover:bg-steel-50 dark:border-steel-700 dark:bg-[#17251d] dark:text-steel-200"
                >
                  Search another material
                </button>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl py-8 sm:py-12">
              <div className="mx-auto flex size-28 items-center justify-center rounded-full bg-[#f3f8f4] text-[#377b55] dark:bg-emerald-950/30">
                <svg aria-hidden="true" viewBox="0 0 96 96" fill="none" className="size-24">
                  <circle cx="45" cy="39" r="22" stroke="currentColor" strokeWidth="5" opacity=".45" />
                  <path d="m62 56 15 15" stroke="currentColor" strokeWidth="6" strokeLinecap="round" opacity=".45" />
                  <path d="M22 65h13m-6.5-6.5v13M63 16h12m-6-6v12" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".2" />
                  <circle cx="70" cy="62" r="11" fill="#15955c" />
                  <path d="m66 58 8 8m0-8-8 8" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
              </div>
              <h2 className="mt-4 text-center font-archivo text-xl font-bold text-ink-900 dark:text-white sm:text-2xl">No matching materials found</h2>
              <p className="mt-2 text-center text-sm text-steel-600 dark:text-steel-300">
                We couldn’t find any listed materials matching “{materialSearch}” in {location}.
              </p>
              <div className="mt-7 rounded-2xl border border-[#d6eadb] bg-[#edf7ef] p-5 sm:p-6 dark:border-emerald-900 dark:bg-emerald-950/25">
                <div className="flex items-start gap-3">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#d5f0df] text-[#16834d] dark:bg-emerald-900/60">
                    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-5"><path d="M22 2 11 13" /><path d="m22 2-7 20-4-9-9-4 20-7Z" /></svg>
                  </span>
                  <div>
                    <h3 className="font-archivo text-base font-bold text-ink-900 dark:text-white">Request this material</h3>
                    <p className="mt-1 text-xs leading-5 text-steel-700 dark:text-steel-300">
                      Notify relevant providers in {location} about your requirement. If a provider has this material, they’ll get in touch with you.
                    </p>
                  </div>
                </div>
                {requestError && <p role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">{requestError}</p>}
                <button
                  type="button"
                  onClick={() => void handleRequestMaterial()}
                  disabled={isRequestingMaterial || !location.trim()}
                  className="mt-5 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#16834d] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#116b3e] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isRequestingMaterial ? "Sending request…" : "Request This Material"}
                </button>
                <p className="mt-3 text-center text-[11px] text-steel-600 dark:text-steel-400">
                  No detailed information required. Just one click to notify providers.
                </p>
              </div>
            </div>
          )
        )}


        {activeTab === "auctions" && <AuctionsBoard />}

        {selectedListingForNegotiation && (
          <StructuredOfferModal
            listing={selectedListingForNegotiation}
            isOpen={Boolean(selectedListingForNegotiation)}
            onClose={() => setSelectedListingForNegotiation(null)}
          />
        )}

        {selectedListingForRequest && (
          <DirectMaterialRequest
            listing={selectedListingForRequest}
            isOpen={Boolean(selectedListingForRequest)}
            onClose={() => setSelectedListingForRequest(null)}
          />
        )}

        <MaterialPassportDrawer
          material={activePassportMaterial}
          project={activePassportProject}
          isOpen={Boolean(activePassportListing)}
          onClose={() => setActivePassportListing(null)}
          mode="receiver"
          onRequestMaterial={() => {
            if (activePassportListing) {
              if (activePassportListing.allowNegotiation !== false) {
                setSelectedListingForNegotiation(activePassportListing);
              } else {
                setSelectedListingForRequest(activePassportListing);
              }
            }
          }}
        />
      </div>
    </div>
  );
}
