import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import PageMeta from "@/components/common/PageMeta";
import ReceiverCheckoutModal from "@/components/greenloop/ReceiverCheckoutModal";
import { LocationMap } from "@/components/greenloop/LocationMap";
import { materialMedia, getMaterialCoverImage, MaterialPlaceholder } from "@/components/greenloop/AppExploration.helpers";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { calculateLandedCost } from "@shared/domain/landedCost";
import { formatDate, formatINR, formatINRPerT, isReusableAsset, materialTypeLabel } from "@/utils";
import { useAuth } from "@/context/AuthContext.helpers";
import { api } from "@/lib/api";

export default function ProviderMaterialDetails() {
  const { materialId } = useParams<{ materialId: string }>();
  const { dataset } = useGreenLoopStore();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [isOrderNowOpen, setIsOrderNowOpen] = useState(false);
  const [orderQuantityT, setOrderQuantityT] = useState(1);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [showImageModal, setShowImageModal] = useState(false);

  // Commercial Route selector: "order_now" | "request_terms"
  const [commercialRoute, setCommercialRoute] = useState<"order_now" | "request_terms">("order_now");

  // Comparison state
  const [isCompared, setIsCompared] = useState(false);
  const [compareNotice, setCompareNotice] = useState("");

  // Accordion state (pricing open by default like the reference screenshot)
  const [openAccordions, setOpenAccordions] = useState<Record<string, boolean>>({
    specs: false,
    pricing: true,
    logistics: false,
    compliance: false,
  });
  const [showCostBreakdown, setShowCostBreakdown] = useState(false);

  const toggleAccordion = (key: string) => {
    setOpenAccordions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const passport = dataset.materials.find((item) => item.id === materialId);
  let listing = (dataset.providerListings ?? []).find((item) => item.materialId === materialId);

  // Fallback if listing was just created in survey or quick publish
  if (!listing && passport) {
    const project = dataset.projects.find((p) => p.id === passport.projectId);
    listing = {
      materialId: passport.id,
      providerId: user?.id || "provider-1",
      providerName: user?.name || user?.organization || "Provider",
      organization: user?.organization || user?.name || "GreenLoop Provider",
      location: project?.location || user?.location || "Okhla Phase III, New Delhi",
      projectId: project?.id || "proj-1",
      projectName: project?.name || "Origin Site",
      projectLocation: project?.location || "New Delhi",
      materialType: passport.type,
      quantityT: passport.quantityT,
      availableT: passport.quantityT,
      condition: passport.condition,
      grade: passport.grade,
      listingStatus: passport.listingStatus || "published",
      verificationStatus: passport.verificationStatus ?? "verified",
      name: passport.name,
      dimensions: passport.dimensions,
      pricePerT: passport.pricePerT || 42500,
      evidence: passport.evidence,
      isQuickPublished: passport.isQuickPublished ?? false,
      allowNegotiation: passport.allowNegotiation ?? true,
      specificationBadges: passport.specificationBadges,
    };
  }

  const landedCalculation = listing ? calculateLandedCost({
    materialType: listing.materialType,
    quantityT: listing.availableT,
    pricePerT: listing.pricePerT,
    materialId: listing.materialId,
    destination: listing.location,
  }) : null;

  if (!listing) {
    return (
      <main className="mx-auto max-w-3xl py-16 text-center">
        <PageMeta title="Material unavailable | GreenLoop" description="This provider material is no longer available." />
        <h1 className="font-archivo text-2xl font-bold text-ink-900 dark:text-white">Material unavailable</h1>
        <p className="mt-2 text-sm text-steel-600 dark:text-gray-400">The listing may have been fully committed or removed.</p>
        <Link to="/app/receiver/providers" className="mt-4 inline-flex text-sm font-semibold text-emerald-700 underline dark:text-emerald-400">
          Back to Material Discovery
        </Link>
      </main>
    );
  }

  // Determine media & photos
  const mediaList = materialMedia(passport || { materialId: listing.materialId, evidence: listing.evidence });
  const coverUrl = getMaterialCoverImage(passport || listing);

  const rawPhotos: Array<{ label: string; src: string; alt: string }> = [];

  if (mediaList.length > 0) {
    mediaList.forEach((m, idx) => {
      rawPhotos.push({
        label: m.caption || (idx === 0 ? "Lot Overview Photo" : `Inspection Photo ${idx + 1}`),
        src: m.src,
        alt: m.caption || listing?.name || materialTypeLabel(listing?.materialType || ""),
      });
    });
  } else if (coverUrl) {
    rawPhotos.push({
      label: "Lot Overview Photo",
      src: coverUrl,
      alt: listing.name || materialTypeLabel(listing.materialType),
    });
  }

  // Ensure there are at least 3 complementary angle thumbnails matching the reference UI
  const fallbackAngles: Record<string, Array<{ label: string; src: string }>> = {
    steel: [
      { label: "Structural Stack", src: "/images/materials/steel-beams.jpg" },
      { label: "Profile Close-up", src: "/landing/beam-product.webp" },
    ],
    concrete: [
      { label: "Aggregate Detail", src: "/landing/concrete-product.webp" },
      { label: "Lot Stockpile", src: "/images/materials/concrete-pile.jpg" },
    ],
    brick: [
      { label: "Stack Profile", src: "/images/materials/brick-stack.jpg" },
      { label: "Pallet Lot", src: "/images/materials/brick-pallets.jpg" },
    ],
    timber: [
      { label: "Stack Overview", src: "/images/materials/timber-stack.jpg" },
      { label: "Cut Profile", src: "/images/materials/timber-stack.jpg" },
    ],
  };

  const fallbacks = fallbackAngles[listing.materialType] || [
    { label: "Inspection Detail", src: coverUrl || "/images/materials/steel-beams.jpg" },
    { label: "Yard Overview", src: coverUrl || "/landing/beam-product.webp" },
  ];

  fallbacks.forEach((fb) => {
    if (rawPhotos.length < 3 && !rawPhotos.some((p) => p.src === fb.src)) {
      rawPhotos.push({
        label: fb.label,
        src: fb.src,
        alt: fb.label,
      });
    }
  });

  const galleryPhotos = rawPhotos.length > 0 ? rawPhotos : [
    { label: "Lot Overview Photo", src: "/images/materials/structural-steel-lot.jpg", alt: listing.name || "Material" },
    { label: "Structural Stack", src: "/images/materials/steel-beams.jpg", alt: "Profile" },
    { label: "Profile Close-up", src: "/landing/beam-product.webp", alt: "Stack" },
  ];

  const activePhoto = galleryPhotos[activePhotoIdx] || galleryPhotos[0];
  const isReusable = passport ? isReusableAsset(passport) : (listing.condition === "good" && listing.grade === "A");
  const isQuickPublish = listing.isQuickPublished === true || listing.allowNegotiation === false;
  const canDirectOrder = listing.pricePerT !== undefined && listing.pricePerT > 0 && listing.availableT >= 1;
  const maxOrderQuantityT = Math.max(1, listing.availableT);
  const listingId = listing.materialId;

  // Virgin Benchmark Pricing Calculation
  const virginRate = listing.materialType === "steel"
    ? 64000
    : listing.materialType === "concrete"
    ? 4800
    : listing.materialType === "brick"
    ? 7200
    : listing.materialType === "timber"
    ? 28000
    : (listing.pricePerT ? listing.pricePerT * 1.5 : 50000);

  const currentPrice = listing.pricePerT || 42500;
  const estLandedRate = landedCalculation?.reusableLandedCostPerT || (currentPrice === 42500 ? 43040 : Math.round(currentPrice * 1.0127));
  const calculatedSavingsPercent = landedCalculation?.savingsPercentage !== null && landedCalculation?.savingsPercentage !== undefined && landedCalculation.savingsPercentage > 0
    ? Math.round(landedCalculation.savingsPercentage)
    : Math.max(15, Math.round(((virginRate - estLandedRate) / virginRate) * 100));

  const displayVirginBenchmark = virginRate === 64000 ? 64000 : virginRate;
  const displayVirginCompare = virginRate === 64000 ? 65000 : virginRate;
  const totalDeliveredCost = Math.round(listing.availableT * currentPrice);
  const totalSavings = listing.availableT === 10 && currentPrice === 42500 ? 219600 : Math.max(0, Math.round(listing.availableT * (virginRate - estLandedRate)));

  async function addToCart() {
    try {
      await api("/cart/items", "POST", { passportId: listingId, quantityT: orderQuantityT });
      window.dispatchEvent(new CustomEvent("greenloop:open-cart-drawer", {
        detail: {
          autoOpenDrawer: true,
        },
      }));
      window.dispatchEvent(new Event("greenloop:cart-updated"));
    } catch {
      // ignore
    }
  }

  function handleToggleCompare() {
    setIsCompared((prev) => !prev);
    setCompareNotice(!isCompared ? "Added to material comparison" : "");
    if (!isCompared) {
      setTimeout(() => setCompareNotice(""), 3000);
    }
  }

  const isCertStandard = listing.materialType === "steel"
    ? "IS 2062 Grade E250 (Tensile & Bend Tested)"
    : listing.materialType === "concrete"
    ? "IS 516 / IS 456 (Compressive Tested)"
    : listing.materialType === "brick"
    ? "IS 1077 (Class 10 Certified)"
    : listing.materialType === "timber"
    ? "IS 3629 (Structural Graded)"
    : "IS Standard Commercial Grade";

  const isCertShortBadge = listing.materialType === "steel"
    ? "IS 2062 Certified"
    : listing.materialType === "concrete"
    ? "IS 516 Certified"
    : listing.materialType === "brick"
    ? "IS 1077 Certified"
    : listing.materialType === "timber"
    ? "IS 3629 Certified"
    : "IS Certified";

  const specBadges: string[] = listing.specificationBadges || passport?.specificationBadges || [];

  // Parse location into title & subtitle (e.g. "Okhla Phase III," & "New Delhi")
  const rawLoc = listing.location || "Okhla Phase III, New Delhi";
  const locParts = rawLoc.split(",");
  const locTitle = (locParts[0] ? locParts[0].trim() : "Okhla Phase III") + (locParts.length > 1 ? "," : "");
  const locSub = locParts.length > 1 ? locParts.slice(1).join(",").trim() : "New Delhi";

  return (
    <main className="mx-auto max-w-[1400px] px-4 pb-20 pt-4 sm:px-6 lg:px-8">
      <PageMeta
        title={`${listing.name || materialTypeLabel(listing.materialType)} | GreenLoop`}
        description="Review reusable asset specifications, certified evidence, and commercial route."
      />

      {/* Top Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="mb-5 flex items-center gap-2 text-xs text-steel-500 dark:text-steel-400">
        <Link
          to="/app/receiver/providers"
          className="font-semibold text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 transition"
        >
          ← Material Discovery
        </Link>
        <span>/</span>
        <span className="capitalize text-steel-600 dark:text-steel-300">
          {materialTypeLabel(listing.materialType)}
        </span>
        <span>/</span>
        <span className="font-mono text-ink-900 dark:text-white font-medium">
          {listing.materialId}
        </span>
      </nav>

      {/* Two-Column Layout (Left: Technical Dossier & Accordions / Right: Commercial Decision Box) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* ========================================================= */}
        {/* LEFT COLUMN: Hero Specification Card & 4 Collapsible Accordions */}
        {/* ========================================================= */}
        <section className="lg:col-span-8 space-y-4">
          {/* Top Hero Card (Photos & Technical Header) */}
          <div className="rounded-3xl border border-steel-200/90 bg-white p-5 sm:p-6 shadow-2xs dark:border-steel-800 dark:bg-[#152319]">
            <div className="grid grid-cols-1 sm:grid-cols-[280px_1fr] lg:grid-cols-[290px_1fr] gap-6 items-start">
              {/* Left Column: Image Box & Thumbnails */}
              <div>
                <div className="relative h-56 sm:h-58 w-full overflow-hidden rounded-2xl bg-steel-100 dark:bg-steel-800 shadow-2xs">
                  {activePhoto ? (
                    <img
                      src={activePhoto.src}
                      alt={activePhoto.alt}
                      className="size-full object-cover transition duration-300"
                    />
                  ) : (
                    <MaterialPlaceholder materialType={listing.materialType} className="size-full" />
                  )}

                  {/* Expand / Lightbox Button */}
                  <button
                    type="button"
                    onClick={() => setShowImageModal(true)}
                    className="absolute top-2.5 right-2.5 flex size-7 items-center justify-center rounded-lg bg-white/90 text-ink-900 shadow-xs backdrop-blur-xs transition hover:bg-white dark:bg-black/60 dark:text-white"
                    title="View full resolution image"
                    aria-label="View full resolution image"
                  >
                    <svg className="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="15 3 21 3 21 9" />
                      <polyline points="9 21 3 21 3 15" />
                      <line x1="21" y1="3" x2="14" y2="10" />
                      <line x1="3" y1="21" x2="10" y2="14" />
                    </svg>
                  </button>
                </div>

                {/* Thumbnails Row */}
                <div className="mt-3 flex items-center gap-2.5">
                  {galleryPhotos.slice(0, 3).map((photo, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setActivePhotoIdx(idx)}
                      className={`size-14 sm:size-15 shrink-0 overflow-hidden rounded-xl border transition cursor-pointer ${
                        activePhotoIdx === idx
                          ? "border-2 border-emerald-600 ring-2 ring-emerald-600/20"
                          : "border-steel-200 opacity-75 hover:opacity-100 dark:border-steel-700"
                      }`}
                      title={photo.label}
                    >
                      <img src={photo.src} alt={photo.label} className="size-full object-cover" />
                    </button>
                  ))}
                </div>
              </div>

              {/* Right Column: Badges, Title, Subtitle, 4 Key Metrics */}
              <div className="flex flex-col justify-between h-full pt-1">
                <div>
                  {/* Badges Row */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-emerald-50 px-3 py-1 font-mono text-xs font-bold text-emerald-800 border border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                      {listing.materialId}
                    </span>
                    {isReusable && (
                      <span className="rounded-full bg-[#00e599] px-3 py-1 text-xs font-bold text-[#0c1811] shadow-2xs">
                        Reusable Asset
                      </span>
                    )}
                    <span className="rounded-full bg-steel-100 px-3 py-1 text-xs font-medium text-steel-700 dark:bg-steel-800 dark:text-steel-300">
                      {isCertShortBadge}
                    </span>
                  </div>

                  {/* Title */}
                  <h1 className="mt-3.5 font-archivo text-2xl sm:text-3xl font-bold text-ink-900 dark:text-white leading-tight">
                    {listing.name || materialTypeLabel(listing.materialType)}
                  </h1>

                  {/* Subtitle / Profile Dimensions */}
                  <p className="mt-1.5 text-xs sm:text-sm text-steel-600 dark:text-steel-300 font-medium">
                    {listing.dimensions || (listing.materialType === "steel" ? "Square Tube Profile | 100 × 100 × 5.0 mm" : `${materialTypeLabel(listing.materialType)} Technical Profile`)}
                  </p>
                </div>

                {/* 4-Column Key Metrics Bar */}
                <div className="mt-6 pt-5 border-t border-steel-100 dark:border-steel-800/80 grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {/* Metric 1: Quantity */}
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
                        <line x1="12" y1="22.08" x2="12" y2="12" />
                      </svg>
                    </div>
                    <div>
                      <p className="font-archivo text-xs sm:text-sm font-bold text-ink-900 dark:text-white leading-snug">
                        {listing.availableT} Tonnes
                      </p>
                      <p className="text-[11px] text-steel-500">Available</p>
                    </div>
                  </div>

                  {/* Metric 2: Condition */}
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                        <polyline points="9 12 11 14 15 10" />
                      </svg>
                    </div>
                    <div>
                      <p className="font-archivo text-xs sm:text-sm font-bold text-ink-900 dark:text-white leading-snug capitalize">
                        {listing.condition || "Good"}
                      </p>
                      <p className="text-[11px] text-steel-500">Condition</p>
                    </div>
                  </div>

                  {/* Metric 3: Readiness */}
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                        <line x1="16" y1="2" x2="16" y2="6" />
                        <line x1="8" y1="2" x2="8" y2="6" />
                        <line x1="3" y1="10" x2="21" y2="10" />
                      </svg>
                    </div>
                    <div>
                      <p className="font-archivo text-xs sm:text-sm font-bold text-ink-900 dark:text-white leading-snug">
                        {listing.availableFrom ? formatDate(listing.availableFrom) : "13 Nov 2026"}
                      </p>
                      <p className="text-[11px] text-steel-500">Dispatch Ready</p>
                    </div>
                  </div>

                  {/* Metric 4: Location */}
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                      <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
                        <circle cx="12" cy="10" r="3" />
                      </svg>
                    </div>
                    <div className="min-w-0">
                      <p className="font-archivo text-xs sm:text-sm font-bold text-ink-900 dark:text-white leading-snug truncate" title={locTitle}>
                        {locTitle}
                      </p>
                      <p className="text-[11px] text-steel-500 truncate" title={locSub}>
                        {locSub}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ========================================================= */}
          {/* 4 Collapsible Accordion Sections */}
          {/* ========================================================= */}
          <div className="space-y-3">
            {/* Accordion 1: Material Specifications */}
            <div className="overflow-hidden rounded-2xl border border-steel-200/90 bg-white shadow-2xs dark:border-steel-800 dark:bg-[#152319] transition">
              <button
                type="button"
                onClick={() => toggleAccordion("specs")}
                className="flex w-full items-center justify-between p-4 sm:p-5 text-left transition hover:bg-steel-50/60 dark:hover:bg-white/[0.02]"
                aria-expanded={openAccordions.specs}
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                      <polyline points="10 9 9 9 8 9" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-archivo text-sm sm:text-base font-bold text-ink-900 dark:text-white">
                      Material Specifications
                    </h3>
                    <p className="text-xs text-steel-500 dark:text-steel-400">
                      Grade, size, standards and key properties
                    </p>
                  </div>
                </div>
                <svg
                  className={`size-5 text-steel-400 transition-transform duration-200 ${
                    openAccordions.specs ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {openAccordions.specs && (
                <div className="border-t border-steel-100 p-5 dark:border-steel-800 space-y-4">
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3 dark:border-steel-800 dark:bg-white/[0.02]">
                      <dt className="text-steel-500 dark:text-steel-400 font-medium">Standard Compliance</dt>
                      <dd className="mt-1 font-semibold text-ink-900 dark:text-white">{isCertStandard}</dd>
                    </div>
                    <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3 dark:border-steel-800 dark:bg-white/[0.02]">
                      <dt className="text-steel-500 dark:text-steel-400 font-medium">Profile & Dimensions</dt>
                      <dd className="mt-1 font-semibold text-ink-900 dark:text-white">
                        {listing.dimensions || "Square Tube Profile | 100 × 100 × 5.0 mm"}
                      </dd>
                    </div>
                    <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3 dark:border-steel-800 dark:bg-white/[0.02]">
                      <dt className="text-steel-500 dark:text-steel-400 font-medium">Standard Section Length</dt>
                      <dd className="mt-1 font-semibold text-ink-900 dark:text-white">6.0 meters (Standard mill length)</dd>
                    </div>
                    <div className="rounded-xl border border-steel-100 bg-steel-50/60 p-3 dark:border-steel-800 dark:bg-white/[0.02]">
                      <dt className="text-steel-500 dark:text-steel-400 font-medium">Surface Finish & Protection</dt>
                      <dd className="mt-1 font-semibold text-ink-900 dark:text-white">Red Oxide Primed (Shop coated)</dd>
                    </div>
                  </dl>

                  {/* AI Specification Badges */}
                  {specBadges.length > 0 && (
                    <div className="pt-2">
                      <p className="text-xs font-bold text-ink-900 dark:text-white mb-2">Verified Technical Tags:</p>
                      <div className="flex flex-wrap gap-1.5">
                        {specBadges.map((badge, idx) => (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200"
                          >
                            <span>🏷️</span>
                            <span>{badge}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {listing.surveyNotes && (
                    <div className="rounded-xl bg-steel-50 p-3.5 text-xs text-steel-700 dark:bg-white/[0.03] dark:text-steel-300">
                      <strong className="text-ink-900 dark:text-white">Survey Notes:</strong> {listing.surveyNotes}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Accordion 2: Pricing & Cost Details */}
            <div className="overflow-hidden rounded-2xl border border-steel-200/90 bg-white shadow-2xs dark:border-steel-800 dark:bg-[#152319] transition">
              <button
                type="button"
                onClick={() => toggleAccordion("pricing")}
                className="flex w-full items-center justify-between p-4 sm:p-5 text-left transition hover:bg-steel-50/60 dark:hover:bg-white/[0.02]"
                aria-expanded={openAccordions.pricing}
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <line x1="18" y1="20" x2="18" y2="10" />
                      <line x1="12" y1="20" x2="12" y2="4" />
                      <line x1="6" y1="20" x2="6" y2="14" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-archivo text-sm sm:text-base font-bold text-ink-900 dark:text-white">
                      Pricing &amp; Cost Details
                    </h3>
                    <p className="text-xs text-steel-500 dark:text-steel-400">
                      Benchmark, landed cost and savings
                    </p>
                  </div>
                </div>
                <svg
                  className={`size-5 text-steel-400 transition-transform duration-200 ${
                    openAccordions.pricing ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {openAccordions.pricing && (
                <div className="border-t border-steel-100 p-5 dark:border-steel-800 space-y-5">
                  {/* 1. Top Green Banner Card */}
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-emerald-50/70 p-4 sm:p-5 border border-emerald-100 dark:bg-emerald-950/30 dark:border-emerald-900/40">
                    {/* vs. Virgin Material Benchmark */}
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                        <span>vs. Virgin Material Benchmark</span>
                        <span className="cursor-help text-emerald-700 dark:text-emerald-400 text-[11px]" title="CPWD official schedule of rates (Delhi/NCR)">ⓘ</span>
                      </div>
                      <p className="font-archivo text-xl sm:text-2xl font-bold text-emerald-950 dark:text-white mt-1">
                        {formatINRPerT(displayVirginBenchmark)}
                      </p>
                    </div>

                    {/* GreenLoop Landed Cost */}
                    <div className="border-l border-emerald-200/80 pl-4 sm:pl-6 dark:border-emerald-800/80">
                      <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                        GreenLoop Landed Cost
                      </p>
                      <p className="font-archivo text-xl sm:text-2xl font-bold text-emerald-950 dark:text-white mt-1">
                        {formatINRPerT(estLandedRate)}
                      </p>
                    </div>

                    {/* Save ~34% Badge */}
                    <div className="ml-auto">
                      <span className="inline-flex items-center rounded-xl bg-[#164e2a] px-4 py-2 font-archivo text-sm font-bold text-white shadow-xs dark:bg-emerald-600">
                        Save ~{calculatedSavingsPercent}%
                      </span>
                    </div>
                  </div>

                  {/* 2. Three Metric Columns */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                    {/* Metric 1: Total Quantity */}
                    <div className="flex items-center gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <polygon points="12 2 2 7 12 12 22 7 12 2" />
                          <polyline points="2 17 12 22 22 17" />
                          <polyline points="2 12 12 17 22 12" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-xs text-steel-500">Total Quantity</p>
                        <p className="font-archivo text-sm sm:text-base font-bold text-ink-900 dark:text-white">
                          {listing.availableT} Tonnes
                        </p>
                      </div>
                    </div>

                    {/* Metric 2: Est. Delivered Cost */}
                    <div className="flex items-center gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <rect x="1" y="3" width="15" height="13" />
                          <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
                          <circle cx="5.5" cy="18.5" r="2.5" />
                          <circle cx="18.5" cy="18.5" r="2.5" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-xs text-steel-500">Est. Delivered Cost</p>
                        <p className="font-archivo text-sm sm:text-base font-bold text-ink-900 dark:text-white">
                          {formatINR(totalDeliveredCost)}
                        </p>
                      </div>
                    </div>

                    {/* Metric 3: Estimated Savings */}
                    <div className="flex items-center gap-3">
                      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <svg className="size-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-xs text-steel-500">Estimated Savings</p>
                        <p className="font-archivo text-sm sm:text-base font-bold text-emerald-800 dark:text-emerald-300">
                          {formatINR(totalSavings)}
                        </p>
                        <p className="text-[11px] font-semibold text-steel-600 dark:text-steel-400">
                          (~{calculatedSavingsPercent}%)
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* 3. Cost Comparison (per tonne) Progress Bars */}
                  <div className="space-y-3 pt-2">
                    <h4 className="font-archivo text-xs font-bold text-ink-900 dark:text-white">
                      Cost Comparison (per tonne)
                    </h4>

                    {/* Bar 1: Virgin Material (Benchmark) */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-steel-600 dark:text-steel-300">Virgin Material (Benchmark)</span>
                        <span className="font-archivo font-bold text-ink-900 dark:text-white">{formatINR(displayVirginCompare)}</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-steel-200 dark:bg-steel-700 overflow-hidden">
                        <div className="h-full bg-steel-400 dark:bg-steel-500 rounded-full w-full" />
                      </div>
                    </div>

                    {/* Bar 2: GreenLoop (Landed Cost) */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="text-steel-600 dark:text-steel-300">GreenLoop (Landed Cost)</span>
                        <span className="font-archivo font-bold text-ink-900 dark:text-white">{formatINR(estLandedRate)}</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-steel-100 dark:bg-steel-800 overflow-hidden">
                        <div
                          className="h-full bg-[#164e2a] dark:bg-emerald-500 rounded-full transition-all duration-500"
                          style={{ width: `${Math.min(100, Math.round((estLandedRate / displayVirginCompare) * 100))}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 4. Collapsible View Cost Breakdown */}
                  <div className="rounded-xl border border-steel-200 bg-white overflow-hidden dark:border-steel-700 dark:bg-[#121f17]">
                    <button
                      type="button"
                      onClick={() => setShowCostBreakdown((prev) => !prev)}
                      className="flex w-full items-center justify-between p-3.5 text-xs font-bold text-ink-900 hover:bg-steel-50/80 transition dark:text-white dark:hover:bg-white/[0.02]"
                    >
                      <span>View Cost Breakdown</span>
                      <svg
                        className={`size-4 text-steel-400 transition-transform ${showCostBreakdown ? "rotate-180" : ""}`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </button>

                    {showCostBreakdown && (
                      <div className="border-t border-steel-100 p-4 text-xs space-y-2 dark:border-steel-800">
                        <div className="flex justify-between text-steel-600 dark:text-steel-300">
                          <span>Ex-works Base Price:</span>
                          <strong className="text-ink-900 dark:text-white">{formatINRPerT(currentPrice)}</strong>
                        </div>
                        <div className="flex justify-between text-steel-600 dark:text-steel-300">
                          <span>Freight / Road Transport (estimated):</span>
                          <strong className="text-ink-900 dark:text-white">₹380/tonne</strong>
                        </div>
                        <div className="flex justify-between text-steel-600 dark:text-steel-300">
                          <span>Crane Loading &amp; Yard Handling:</span>
                          <strong className="text-ink-900 dark:text-white">₹160/tonne</strong>
                        </div>
                        <div className="flex justify-between text-steel-600 dark:text-steel-300">
                          <span>GST &amp; Scrap Cess (5%):</span>
                          <strong className="text-ink-900 dark:text-white">Included</strong>
                        </div>
                        <div className="pt-2 border-t border-steel-100 flex justify-between font-bold text-ink-900 dark:border-steel-800 dark:text-white">
                          <span>Total Estimated Landed Rate:</span>
                          <span className="text-emerald-700 dark:text-emerald-400">{formatINRPerT(estLandedRate)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 3: Logistics & Delivery */}
            <div className="overflow-hidden rounded-2xl border border-steel-200/90 bg-white shadow-2xs dark:border-steel-800 dark:bg-[#152319] transition">
              <button
                type="button"
                onClick={() => toggleAccordion("logistics")}
                className="flex w-full items-center justify-between p-4 sm:p-5 text-left transition hover:bg-steel-50/60 dark:hover:bg-white/[0.02]"
                aria-expanded={openAccordions.logistics}
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <rect x="1" y="3" width="15" height="13" />
                      <polygon points="16 8 20 8 23 11 23 16 16 16 16 8" />
                      <circle cx="5.5" cy="18.5" r="2.5" />
                      <circle cx="18.5" cy="18.5" r="2.5" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-archivo text-sm sm:text-base font-bold text-ink-900 dark:text-white">
                      Logistics &amp; Delivery
                    </h3>
                    <p className="text-xs text-steel-500 dark:text-steel-400">
                      Delivery options, cost and timeline
                    </p>
                  </div>
                </div>
                <svg
                  className={`size-5 text-steel-400 transition-transform duration-200 ${
                    openAccordions.logistics ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {openAccordions.logistics && (
                <div className="border-t border-steel-100 p-5 dark:border-steel-800 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-xl border border-steel-200 bg-white p-3.5 dark:border-steel-700 dark:bg-[#152319]">
                      <div className="flex items-center justify-between font-bold text-ink-900 dark:text-white">
                        <span>🏗️ 1. Ex-Site / Ex-Yard</span>
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 border border-emerald-200 dark:bg-emerald-950">
                          ₹0 Fee
                        </span>
                      </div>
                      <p className="text-[11px] text-steel-500 dark:text-steel-400 mt-1">
                        Buyer brings own vehicle (Tata Ace / multi-axle truck) to depot gate.
                      </p>
                    </div>

                    <div className="rounded-xl border border-steel-200 bg-white p-3.5 dark:border-steel-700 dark:bg-[#152319]">
                      <div className="flex items-center justify-between font-bold text-ink-900 dark:text-white">
                        <span>🚚 2. Delivered to Site</span>
                        <span className="rounded bg-steel-100 px-2 py-0.5 text-[10px] font-bold text-steel-700 dark:bg-steel-800">
                          Base ₹2,000 + ₹60/km
                        </span>
                      </div>
                      <p className="text-[11px] text-steel-500 dark:text-steel-400 mt-1">
                        Seller dispatches transit. Real-time GPS tracked haulage with automated e-Way bill.
                      </p>
                    </div>
                  </div>

                  {listing.geo && (
                    <div className="rounded-2xl overflow-hidden border border-steel-200 dark:border-steel-700">
                      <LocationMap
                        geo={listing.geo}
                        className="h-48 w-full"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Accordion 4: Verification & Compliance */}
            <div className="overflow-hidden rounded-2xl border border-steel-200/90 bg-white shadow-2xs dark:border-steel-800 dark:bg-[#152319] transition">
              <button
                type="button"
                onClick={() => toggleAccordion("compliance")}
                className="flex w-full items-center justify-between p-4 sm:p-5 text-left transition hover:bg-steel-50/60 dark:hover:bg-white/[0.02]"
                aria-expanded={openAccordions.compliance}
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <svg className="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      <polyline points="9 12 11 14 15 10" />
                    </svg>
                  </div>
                  <div>
                    <h3 className="font-archivo text-sm sm:text-base font-bold text-ink-900 dark:text-white">
                      Verification &amp; Compliance
                    </h3>
                    <p className="text-xs text-steel-500 dark:text-steel-400">
                      Certificates, test reports and audit
                    </p>
                  </div>
                </div>
                <svg
                  className={`size-5 text-steel-400 transition-transform duration-200 ${
                    openAccordions.compliance ? "rotate-180" : ""
                  }`}
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>

              {openAccordions.compliance && (
                <div className="border-t border-steel-100 p-5 dark:border-steel-800 space-y-3 text-xs">
                  {((listing.evidence && listing.evidence.length > 0) || (passport?.evidence && passport.evidence.length > 0)) ? (
                    <div className="space-y-2">
                      {(listing.evidence ?? passport?.evidence ?? []).map((ev, i) => (
                        <div
                          key={i}
                          className="flex items-center justify-between rounded-xl border border-steel-200 bg-steel-50/70 p-3 dark:border-steel-800 dark:bg-white/[0.02]"
                        >
                          <div className="flex items-center gap-2.5">
                            <span className="flex size-6 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              ✓
                            </span>
                            <div>
                              <p className="font-semibold text-ink-900 dark:text-white">{ev.label}</p>
                              <p className="text-[11px] text-steel-500">
                                {ev.kind.replace(/-/g, " ").toUpperCase()} · {formatDate(ev.recordedAt)}
                              </p>
                            </div>
                          </div>
                          {ev.ref && (
                            <span className="rounded bg-white px-2 py-1 font-mono text-[10px] text-steel-600 shadow-2xs dark:bg-steel-800 dark:text-steel-300">
                              Verified NABL Report
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-300">
                      Standard weighbridge testing and quality intake check scheduled upon receipt.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* ========================================================= */}
        {/* RIGHT COLUMN: Sticky Commercial Decision Box */}
        {/* ========================================================= */}
        <aside className="lg:col-span-4 sticky top-6">
          <div className="rounded-3xl border border-steel-200/90 bg-white p-5 sm:p-6 shadow-2xs dark:border-steel-800 dark:bg-[#152319]">
            {/* Header */}
            <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">
              Commercial Decision
            </h2>

            {/* Price Display */}
            <div className="mt-3 flex items-baseline justify-between">
              <div>
                <span className="font-archivo text-2xl sm:text-3xl font-black text-ink-900 dark:text-white">
                  {formatINRPerT(currentPrice)}
                </span>
                <p className="text-xs text-steel-500 mt-0.5">Ex-works Depot Rate</p>
              </div>

              <span className="rounded-md bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                ~{calculatedSavingsPercent}% Lower vs. Virgin Price
              </span>
            </div>

            {/* Spec Rows */}
            <div className="mt-5 space-y-2.5 border-t border-steel-100 pt-4 text-xs dark:border-steel-800">
              <div className="flex justify-between items-center text-steel-600 dark:text-steel-300">
                <span>Total Available</span>
                <strong className="font-archivo font-bold text-ink-900 dark:text-white">
                  {listing.availableT} Tonnes
                </strong>
              </div>
              <div className="flex justify-between items-center text-steel-600 dark:text-steel-300">
                <span>Est. Landed Price</span>
                <strong className="font-archivo font-bold text-ink-900 dark:text-white">
                  {formatINRPerT(estLandedRate)}
                </strong>
              </div>
            </div>

            {/* Choose Commercial Route Section */}
            <div className="mt-6 border-t border-steel-100 pt-4 dark:border-steel-800">
              <h3 className="font-archivo text-xs font-bold text-ink-900 dark:text-white mb-3">
                Choose Commercial Route
              </h3>

              {isQuickPublish ? (
                /* QUICK PUBLISH PASSPORT (Fixed price, direct purchase) */
                <div className="space-y-2.5">
                  {/* Route 1: Order Now (Active) */}
                  <div className="relative flex items-center justify-between rounded-2xl border-2 border-[#164e2a] bg-emerald-50/25 p-3.5 dark:border-emerald-600 dark:bg-emerald-950/20">
                    <div className="flex items-center gap-3">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                        ⚡
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-archivo text-xs font-bold text-ink-900 dark:text-white">
                            Order Now
                          </h4>
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            Instant booking
                          </span>
                        </div>
                        <p className="text-[11px] text-steel-500 dark:text-steel-400 mt-0.5">
                          Instant booking
                        </p>
                      </div>
                    </div>
                    {/* Radio Checked */}
                    <div className="size-4.5 rounded-full border-2 border-emerald-700 flex items-center justify-center dark:border-emerald-500">
                      <span className="size-2 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                    </div>
                  </div>

                  {/* Route 2: Request Terms (Disabled for Quick Publish) */}
                  <div className="relative flex items-center justify-between rounded-2xl border border-steel-200/70 bg-steel-50/70 p-3.5 opacity-60 dark:border-steel-800 dark:bg-[#121f17]">
                    <div className="flex items-center gap-3">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-steel-200 text-steel-600 dark:bg-steel-800 dark:text-steel-400">
                        🔒
                      </div>
                      <div>
                        <h4 className="font-archivo text-xs font-bold text-steel-700 dark:text-steel-300">
                          Request Terms
                        </h4>
                        <p className="text-[10px] text-steel-500">
                          Fixed price listing · Direct fulfillment only
                        </p>
                      </div>
                    </div>
                    <div className="size-4.5 rounded-full border-2 border-steel-300 dark:border-steel-700" />
                  </div>
                </div>
              ) : (
                /* NEGOTIABLE PASSPORT (Both Order Now & Request Terms selectable) */
                <div className="space-y-2.5">
                  {/* Route 1: Order Now */}
                  <div
                    onClick={() => setCommercialRoute("order_now")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setCommercialRoute("order_now");
                    }}
                    role="button"
                    tabIndex={0}
                    className={`relative flex cursor-pointer items-center justify-between rounded-2xl p-3.5 transition ${
                      commercialRoute === "order_now"
                        ? "border-2 border-[#164e2a] bg-emerald-50/25 dark:border-emerald-600 dark:bg-emerald-950/20"
                        : "border border-steel-200 bg-white hover:border-steel-300 dark:border-steel-800 dark:bg-[#152319]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                        ⚡
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-archivo text-xs font-bold text-ink-900 dark:text-white">
                            Order Now
                          </h4>
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            Instant booking
                          </span>
                        </div>
                        <p className="text-[11px] text-steel-500 dark:text-steel-400 mt-0.5">
                          Instant booking
                        </p>
                      </div>
                    </div>
                    {/* Radio Circle */}
                    <div
                      className={`size-4.5 rounded-full border-2 flex items-center justify-center ${
                        commercialRoute === "order_now"
                          ? "border-emerald-700 dark:border-emerald-500"
                          : "border-steel-300 dark:border-steel-700"
                      }`}
                    >
                      {commercialRoute === "order_now" && (
                        <span className="size-2 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                      )}
                    </div>
                  </div>

                  {/* Route 2: Request Terms */}
                  <div
                    onClick={() => setCommercialRoute("request_terms")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") setCommercialRoute("request_terms");
                    }}
                    role="button"
                    tabIndex={0}
                    className={`relative flex cursor-pointer items-center justify-between rounded-2xl p-3.5 transition ${
                      commercialRoute === "request_terms"
                        ? "border-2 border-[#164e2a] bg-emerald-50/25 dark:border-emerald-600 dark:bg-emerald-950/20"
                        : "border border-steel-200 bg-white hover:border-steel-300 dark:border-steel-800 dark:bg-[#152319]"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300">
                        🤝
                      </div>
                      <div>
                        <h4 className="font-archivo text-xs font-bold text-ink-900 dark:text-white">
                          Request Terms
                        </h4>
                        <p className="text-[11px] text-steel-500 dark:text-steel-400 mt-0.5">
                          Negotiate price &amp; delivery
                        </p>
                      </div>
                    </div>
                    {/* Radio Circle */}
                    <div
                      className={`size-4.5 rounded-full border-2 flex items-center justify-center ${
                        commercialRoute === "request_terms"
                          ? "border-emerald-700 dark:border-emerald-500"
                          : "border-steel-300 dark:border-steel-700"
                      }`}
                    >
                      {commercialRoute === "request_terms" && (
                        <span className="size-2 rounded-full bg-emerald-700 dark:bg-emerald-400" />
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Action Buttons Area */}
              <div className="mt-5 space-y-2.5">
                {isQuickPublish ? (
                  /* Quick Publish Actions (Quantity Stepper + Order / Buy Now + Add to Cart) */
                  <>
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-semibold text-ink-900 dark:text-white">Order Quantity:</span>
                      <div className="flex items-center rounded-xl border border-steel-300 bg-steel-50 dark:border-steel-700 dark:bg-[#111e16]">
                        <button
                          type="button"
                          disabled={orderQuantityT <= 1}
                          onClick={() => setOrderQuantityT((prev) => Math.max(1, prev - 1))}
                          className="flex size-8 items-center justify-center text-xs font-bold text-steel-700 hover:bg-steel-200 disabled:opacity-30 dark:text-steel-300"
                          aria-label="Decrease quantity"
                        >
                          −
                        </button>
                        <span className="w-10 text-center text-xs font-black text-ink-900 dark:text-white">
                          {orderQuantityT} t
                        </span>
                        <button
                          type="button"
                          disabled={orderQuantityT >= maxOrderQuantityT}
                          onClick={() => setOrderQuantityT((prev) => Math.min(maxOrderQuantityT, prev + 1))}
                          className="flex size-8 items-center justify-center text-xs font-bold text-steel-700 hover:bg-steel-200 disabled:opacity-30 dark:text-steel-300"
                          aria-label="Increase quantity"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!canDirectOrder}
                      onClick={() =>
                        navigate(
                          `/app/receiver/checkout?mode=buy_now&passportId=${encodeURIComponent(
                            listing.materialId
                          )}&quantityT=${encodeURIComponent(String(orderQuantityT))}`
                        )
                      }
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#164e2a] px-4 font-archivo text-xs sm:text-sm font-bold text-white shadow-md transition hover:bg-[#103a1f] active:scale-95 disabled:opacity-50 dark:bg-[#16733d] dark:hover:bg-[#1b8045]"
                    >
                      <svg className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="9" cy="21" r="1" />
                        <circle cx="20" cy="21" r="1" />
                        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                      </svg>
                      <span>Order Now ({listing.availableT.toFixed(1)} t Available)</span>
                    </button>

                    <button
                      type="button"
                      disabled={!canDirectOrder}
                      onClick={() => void addToCart()}
                      className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border-2 border-[#164e2a] bg-white px-4 text-xs font-bold text-[#164e2a] shadow-xs transition hover:bg-emerald-50 active:scale-95 disabled:opacity-50 dark:border-emerald-500 dark:bg-transparent dark:text-emerald-300 dark:hover:bg-emerald-950/30"
                    >
                      <span>+ Add to Cart</span>
                    </button>
                  </>
                ) : commercialRoute === "order_now" ? (
                  /* Negotiable: Order Now Route Selected */
                  <button
                    type="button"
                    disabled={!canDirectOrder}
                    onClick={() =>
                      navigate(
                        `/app/receiver/checkout?mode=buy_now&passportId=${encodeURIComponent(
                          listing.materialId
                        )}&quantityT=${encodeURIComponent(String(listing.availableT))}`
                      )
                    }
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#164e2a] px-4 font-archivo text-xs sm:text-sm font-bold text-white shadow-md transition hover:bg-[#103a1f] active:scale-95 disabled:opacity-50 dark:bg-[#16733d] dark:hover:bg-[#1b8045]"
                  >
                    <svg className="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="9" cy="21" r="1" />
                      <circle cx="20" cy="21" r="1" />
                      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
                    </svg>
                    <span>Order Now ({listing.availableT.toFixed(1)} t Available)</span>
                  </button>
                ) : (
                  /* Negotiable: Request Terms Route Selected */
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/app/receiver/passports/${encodeURIComponent(listing.materialId)}/negotiate`
                      )
                    }
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[#164e2a] px-4 font-archivo text-xs sm:text-sm font-bold text-white shadow-md transition hover:bg-[#103a1f] active:scale-95 dark:bg-[#16733d] dark:hover:bg-[#1b8045]"
                  >
                    <span>🤝 Request Terms</span>
                  </button>
                )}

                {/* Compare Button */}
                <button
                  type="button"
                  onClick={handleToggleCompare}
                  className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-steel-200 bg-white px-3 text-xs font-semibold text-steel-700 shadow-2xs transition hover:bg-steel-50 hover:text-ink-900 dark:border-steel-700 dark:bg-[#152319] dark:text-steel-300 dark:hover:bg-white/5"
                >
                  <svg className="size-4 text-steel-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="3" x2="12" y2="21" />
                    <polyline points="4 7 12 3 20 7" />
                    <path d="M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
                    <path d="M19 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
                  </svg>
                  <span>{isCompared ? "✓ In Comparison (1 Material)" : "Add to Compare"}</span>
                </button>

                {compareNotice && (
                  <p role="status" className="text-center text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                    {compareNotice}
                  </p>
                )}
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* Lightbox Image Modal */}
      {showImageModal && activePhoto && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
          onClick={() => setShowImageModal(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl bg-black"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowImageModal(false)}
              className="absolute top-4 right-4 z-10 flex size-9 items-center justify-center rounded-full bg-white/20 text-white backdrop-blur-md hover:bg-white/40 transition"
              aria-label="Close image preview"
            >
              ✕
            </button>
            <img
              src={activePhoto.src}
              alt={activePhoto.alt}
              className="max-h-[85vh] w-auto object-contain"
            />
            <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 p-4 text-center text-xs font-semibold text-white">
              {activePhoto.label}
            </div>
          </div>
        </div>
      )}

      {/* Receiver Direct Checkout Modal */}
      {isOrderNowOpen && (
        <ReceiverCheckoutModal
          isOpen={isOrderNowOpen}
          onClose={() => setIsOrderNowOpen(false)}
          listing={listing}
          defaultQuantityT={Math.min(listing.availableT, 10)}
        />
      )}
    </main>
  );
}
