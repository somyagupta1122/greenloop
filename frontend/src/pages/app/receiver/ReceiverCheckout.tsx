import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import PageMeta from "@/components/common/PageMeta";
import { useAuth } from "@/context/AuthContext.helpers";
import { api } from "@/lib/api";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { MaterialCoverImage } from "@/components/greenloop/MaterialCoverImage";
import { materialTypeLabel } from "@/utils";

interface CartItem {
  passportId: string;
  quantityT: number;
  name: string;
  materialType: string;
  pricePerT: number;
  availableT: number;
  providerName: string;
  location: string;
  evidence?: any[];
  coverImage?: string;
}

interface Cart {
  items: CartItem[];
  itemCount: number;
  totalQuantityT: number;
  subtotal: number;
  currency: string;
}

interface CheckoutResult {
  checkoutId: string;
  orders: Array<{ id: string; materialId: string; tonnesT: number; agreedPricePerT?: number }>;
  payments: Array<{ attemptId?: string; id?: string; paymentStatus: string }>;
  itemCount: number;
  totalAmount: number;
  currency: string;
  paymentStatus: string;
  paymentProvider: string;
  paymentNote: string;
}

function defaultDeliveryDate() {
  const date = new Date();
  date.setDate(date.getDate() + 3);
  return date.toISOString().slice(0, 10);
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

export default function ReceiverCheckout() {
  const { dataset } = useGreenLoopStore();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawMode = searchParams.get("mode");
  const mode: "cart" | "buy_now" | "negotiated" =
    rawMode === "buy_now" ? "buy_now" : rawMode === "negotiated" ? "negotiated" : "cart";
  const passportId = searchParams.get("passportId") || "";
  const offerId = searchParams.get("offerId") || "";
  const initialQuantity = Number(searchParams.get("quantityT") || 1);

  // Checkout Wizard Step: 1 = Details & Payment, 2 = Review & Place Order
  const [step, setStep] = useState<1 | 2>(1);

  // Cart & Item Data
  const [cart, setCart] = useState<Cart | null>(null);
  const [agreedOfferDetail, setAgreedOfferDetail] = useState<{
    offer: { id: string; passportId: string; status: string };
    versions: Array<{
      id: string;
      version: number;
      quantityT: number;
      pricePerT: number;
      destination: string;
      deliveryDate: string;
      status: string;
    }>;
  } | null>(null);
  const [quantityT] = useState(initialQuantity);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Delivery / Pickup Details
  const [fulfillmentMode, setFulfillmentMode] = useState<"delivery" | "pickup">("delivery");
  const [siteAddress, setSiteAddress] = useState(user?.location || "Sector 62, Noida, Uttar Pradesh 201309");
  const [contactPerson, setContactPerson] = useState(user?.name || "Rahul Sharma");
  const [deliveryDate, setDeliveryDate] = useState(defaultDeliveryDate);
  const [instructions, setInstructions] = useState("");

  // Payment Method
  const [paymentMethod, setPaymentMethod] = useState<"upi" | "bank_transfer" | "card">("upi");

  // Buy Now single item resolution
  const listing = dataset.providerListings?.find((item) => item.materialId === passportId);
  const listingDataReady = Array.isArray(dataset.providerListings);

  const buyNowItem = useMemo<CartItem | null>(() => {
    if (mode !== "buy_now") return null;
    if (!listing) {
      const material = dataset.materials?.find((m) => m.id === passportId);
      if (!material) return null;
      return {
        passportId,
        quantityT,
        name: material.name || material.type,
        materialType: material.type,
        pricePerT: material.pricePerT || 0,
        availableT: material.available_qty || 10,
        providerName: "Verified Provider",
        location: user?.location || "Delhi NCR",
      };
    }
    return {
      passportId,
      quantityT,
      name: listing.name || listing.materialType,
      materialType: listing.materialType,
      pricePerT: listing.pricePerT || 0,
      availableT: listing.availableT,
      providerName: listing.organization,
      location: listing.location,
    };
  }, [dataset.materials, listing, mode, passportId, quantityT, user?.location]);

  // Negotiated single item resolution (Terms Locked)
  const negotiatedItem = useMemo<CartItem | null>(() => {
    if (mode !== "negotiated" || !agreedOfferDetail) return null;
    const agreedVersion =
      agreedOfferDetail.versions?.find((v) => v.status === "approved") ||
      agreedOfferDetail.versions?.at(-1);
    if (!agreedVersion) return null;
    const mat = dataset.materials?.find((m) => m.id === agreedOfferDetail.offer.passportId);
    const proj = dataset.projects?.find((p) => p.id === mat?.projectId);
    return {
      passportId: mat?.id || agreedOfferDetail.offer.passportId,
      quantityT: agreedVersion.quantityT,
      name: mat?.name || (mat ? materialTypeLabel(mat.type) : "Negotiated Material"),
      materialType: mat?.type || "steel",
      pricePerT: agreedVersion.pricePerT,
      availableT: mat?.available_qty || agreedVersion.quantityT,
      providerName: proj?.name || "Verified Provider",
      location: agreedVersion.destination || user?.location || "Delhi NCR",
    };
  }, [agreedOfferDetail, dataset.materials, dataset.projects, mode, user?.location]);

  const selectedParam = searchParams.get("selected");
  const selectedPassportIds = useMemo(() => {
    return selectedParam ? new Set(selectedParam.split(",").map((s) => s.trim()).filter(Boolean)) : null;
  }, [selectedParam]);

  const items =
    mode === "buy_now"
      ? buyNowItem
        ? [buyNowItem]
        : []
      : mode === "negotiated"
      ? negotiatedItem
        ? [negotiatedItem]
        : []
      : selectedPassportIds
      ? (cart?.items || []).filter((item) => selectedPassportIds.has(item.passportId))
      : cart?.items || [];
  const subtotal = items.reduce((sum, item) => sum + item.quantityT * item.pricePerT, 0);
  const totalQuantity = items.reduce((sum, item) => sum + item.quantityT, 0);

  const checkoutLoading =
    mode === "cart" ? loading : mode === "negotiated" ? !agreedOfferDetail && loading : !listingDataReady;
  const displayedError =
    error ||
    (mode === "buy_now" &&
    listingDataReady &&
    (!buyNowItem || !Number.isFinite(initialQuantity) || initialQuantity <= 0)
      ? "This Quick Publish material is unavailable. Return to the listing and try again."
      : "");

  useEffect(() => {
    if (mode === "negotiated" && offerId) {
      let active = true;
      setLoading(true);
      void api<{
        offer: { id: string; passportId: string; status: string };
        versions: Array<{
          id: string;
          version: number;
          quantityT: number;
          pricePerT: number;
          destination: string;
          deliveryDate: string;
          status: string;
        }>;
      }>(`/offers/${encodeURIComponent(offerId)}`, "GET", undefined, { skipEtag: true })
        .then((res) => {
          if (!active) return;
          setAgreedOfferDetail(res);
          const agreedVersion = res.versions?.find((v) => v.status === "approved") || res.versions?.at(-1);
          if (agreedVersion?.destination) setSiteAddress(agreedVersion.destination);
          if (agreedVersion?.deliveryDate) setDeliveryDate(agreedVersion.deliveryDate);
        })
        .catch((cause) => {
          if (active) setError(cause instanceof Error ? cause.message : "Unable to load negotiated terms.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
      return () => {
        active = false;
      };
    }

    if (mode !== "cart") return;
    let active = true;
    void api<{ cart: Cart }>("/cart", "GET", undefined, { skipEtag: true })
      .then((result) => {
        if (active) setCart(result.cart);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Unable to load your cart.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, offerId]);

  function handleContinueToReview(event: FormEvent) {
    event.preventDefault();
    if (items.length === 0) {
      setError(mode === "cart" ? "Your cart is empty." : "Select an available material before checkout.");
      return;
    }
    if (fulfillmentMode === "delivery" && !siteAddress.trim()) {
      setError("Please provide a valid delivery address.");
      return;
    }
    if (!contactPerson.trim()) {
      setError("Please provide a contact person name.");
      return;
    }
    setError("");
    setStep(2);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handlePlaceOrder() {
    if (items.length === 0) return;
    setSubmitting(true);
    setError("");

    const storageKey = `greenloop.checkout.id.v1:${mode}:${mode === "buy_now" ? passportId : "cart"}`;
    const freshCheckoutId = crypto.randomUUID();
    let savedCheckoutId: string | null = null;
    try {
      savedCheckoutId = sessionStorage.getItem(storageKey);
      if (!savedCheckoutId) sessionStorage.setItem(storageKey, freshCheckoutId);
    } catch {
      /* Session storage is optional */
    }
    const checkoutId = savedCheckoutId || freshCheckoutId;

    try {
      const destination =
        fulfillmentMode === "delivery"
          ? `${siteAddress.trim()} (Contact: ${contactPerson.trim()})`
          : `Pickup from Provider (Contact: ${contactPerson.trim()})`;

      if (mode === "negotiated" && offerId) {
        const result = await api<{ deal?: { bookingId: string }; booking?: { id: string } }>(
          `/offers/${encodeURIComponent(offerId)}/checkout`,
          "POST",
          {
            destination,
            deliveryDate,
            deliveryMode: fulfillmentMode === "pickup" ? "pickup" : "ex_site",
            paymentMethod,
            instructions: instructions.trim(),
          }
        );

        const bookingId = result.booking?.id || result.deal?.bookingId || `BK-${Date.now()}`;
        navigate("/app/receiver/checkout/confirmation", {
          state: {
            checkout: {
              checkoutId: `negotiated-${offerId}`,
              orders: [
                {
                  id: bookingId,
                  materialId: items[0]?.passportId || "",
                  tonnesT: items[0]?.quantityT || 0,
                  agreedPricePerT: items[0]?.pricePerT || 0,
                },
              ],
              payments: [{ paymentStatus: "paid" }],
              itemCount: 1,
              totalAmount: subtotal,
              currency: "INR",
              paymentStatus: "paid",
              paymentProvider: paymentMethod.toUpperCase(),
              paymentNote: `Negotiated procurement for passport ${items[0]?.passportId}`,
            },
            fulfillment: {
              mode: fulfillmentMode,
              address: siteAddress,
              contactPerson,
              date: deliveryDate,
            },
            paymentMethod,
            totalQuantity,
          },
        });
        return;
      }

      const result = await api<CheckoutResult>("/cart/checkout", "POST", {
        mode,
        checkoutId,
        ...(mode === "buy_now"
          ? { items: [{ passportId, quantityT }] }
          : { items: items.map((i) => ({ passportId: i.passportId, quantityT: i.quantityT })) }),
        destination,
        deliveryDate,
        deliveryMode: fulfillmentMode === "pickup" ? "pickup" : "ex_site",
        paymentMethod,
        instructions: instructions.trim(),
      });

      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* Session storage is optional */
      }

      window.dispatchEvent(new Event("greenloop:cart-updated"));
      navigate("/app/receiver/checkout/confirmation", {
        state: {
          checkout: result,
          fulfillment: {
            mode: fulfillmentMode,
            address: siteAddress,
            contactPerson,
            date: deliveryDate,
          },
          paymentMethod,
          totalQuantity,
        },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Checkout could not be completed.");
      setStep(1);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <PageMeta title="Checkout | GreenLoop" description="Confirm delivery and payment for your circular material order." />

      {/* Back button */}
      <Link
        to={
          mode === "cart"
            ? "/app/receiver/cart"
            : mode === "negotiated"
            ? `/app/negotiations/${encodeURIComponent(offerId)}`
            : `/app/receiver/overview`
        }
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#164b2d] hover:underline dark:text-emerald-400"
      >
        <span>←</span>
        <span>
          {mode === "cart"
            ? "Back to Cart"
            : mode === "negotiated"
            ? "Back to Negotiation"
            : "Back to Materials"}
        </span>
      </Link>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-archivo text-2xl font-bold text-ink-900 dark:text-white sm:text-3xl">
          Checkout
        </h1>
        {mode === "negotiated" && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300">
            🔒 Negotiated Order · Agreed Terms Locked
          </span>
        )}
      </div>

      {/* Visual Stepper */}
      <div className="mt-6 border-b border-steel-200 pb-5 dark:border-steel-800">
        <div className="flex items-center justify-between max-w-2xl">
          {[
            { num: 1, label: "Address", active: true, done: true },
            { num: 2, label: "Delivery/Pickup", active: true, done: true },
            { num: 3, label: "Payment", active: true, done: step === 2 },
            { num: 4, label: "Review", active: step === 2, done: false },
          ].map((item, idx) => (
            <div key={item.label} className="flex items-center gap-2">
              <div
                className={`flex size-6 items-center justify-center rounded-full text-xs font-bold transition ${
                  item.done
                    ? "bg-[#164b2d] text-white"
                    : item.active
                    ? "border-2 border-[#164b2d] text-[#164b2d] dark:border-emerald-400 dark:text-emerald-400"
                    : "border border-steel-300 text-steel-400 dark:border-steel-700"
                }`}
              >
                {item.done ? "✓" : item.num}
              </div>
              <span
                className={`text-xs font-semibold ${
                  item.active || item.done
                    ? "text-ink-900 dark:text-white"
                    : "text-steel-400 dark:text-steel-600"
                }`}
              >
                {item.label}
              </span>
              {idx < 3 && <span className="text-steel-300 dark:text-steel-700 mx-2">→</span>}
            </div>
          ))}
        </div>
      </div>

      {displayedError && (
        <div role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          {displayedError}
        </div>
      )}

      {checkoutLoading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="flex items-center gap-3 text-sm font-semibold text-steel-600 dark:text-steel-300">
            <span className="size-5 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
            Loading checkout…
          </div>
        </div>
      ) : step === 1 ? (
        /* STEP 1: Details & Payment */
        <form onSubmit={handleContinueToReview} className="mt-7 grid gap-8 lg:grid-cols-[1fr_360px]">
          <section className="space-y-6">
            {/* Section 1: Delivery / Pickup Details */}
            <div className="rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-[#164b2d] text-xs font-bold text-white">1</span>
                <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">Delivery / Pickup Details</h2>
              </div>

              {/* Fulfillment Mode Tabs */}
              <div className="mt-5 grid grid-cols-2 gap-2 rounded-xl bg-steel-100 p-1 dark:bg-[#121f17]">
                <button
                  type="button"
                  onClick={() => setFulfillmentMode("delivery")}
                  className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-bold transition ${
                    fulfillmentMode === "delivery"
                      ? "bg-white text-ink-900 shadow-xs dark:bg-[#1c2c22] dark:text-white"
                      : "text-steel-600 hover:text-ink-900 dark:text-steel-400"
                  }`}
                >
                  <span>🚚 Delivery to Site</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFulfillmentMode("pickup")}
                  className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-bold transition ${
                    fulfillmentMode === "pickup"
                      ? "bg-white text-ink-900 shadow-xs dark:bg-[#1c2c22] dark:text-white"
                      : "text-steel-600 hover:text-ink-900 dark:text-steel-400"
                  }`}
                >
                  <span>🏭 Pickup from Provider</span>
                </button>
              </div>

              {fulfillmentMode === "delivery" ? (
                <div className="mt-4 space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-steel-700 dark:text-steel-300">
                      Construction Site / Delivery Address
                    </label>
                    <input
                      type="text"
                      required
                      value={siteAddress}
                      onChange={(e) => setSiteAddress(e.target.value)}
                      placeholder="e.g. Sector 62, Noida, Uttar Pradesh 201309"
                      className="mt-1 block w-full rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-2xs focus:border-[#164b2d] focus:outline-none dark:border-steel-700 dark:bg-[#121f17] dark:text-white"
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-bold text-steel-700 dark:text-steel-300">Contact Person</label>
                      <input
                        type="text"
                        required
                        value={contactPerson}
                        onChange={(e) => setContactPerson(e.target.value)}
                        placeholder="Site supervisor or receiver name"
                        className="mt-1 block w-full rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-2xs focus:border-[#164b2d] focus:outline-none dark:border-steel-700 dark:bg-[#121f17] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-steel-700 dark:text-steel-300">Required Delivery Date</label>
                      <input
                        type="date"
                        required
                        min={new Date().toISOString().slice(0, 10)}
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-2xs focus:border-[#164b2d] focus:outline-none dark:border-steel-700 dark:bg-[#121f17] dark:text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-steel-700 dark:text-steel-300">Site Access Instructions (Optional)</label>
                    <input
                      type="text"
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      placeholder="e.g. Heavy vehicle entry via Gate 2"
                      className="mt-1 block w-full rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-2xs focus:border-[#164b2d] focus:outline-none dark:border-steel-700 dark:bg-[#121f17] dark:text-white"
                    />
                  </div>
                </div>
              ) : (
                <div className="mt-4 space-y-4">
                  <div className="rounded-xl border border-steel-200 bg-steel-50 p-3.5 text-xs text-steel-700 dark:border-steel-800 dark:bg-[#121f17] dark:text-steel-300">
                    <p className="font-bold">Provider Pickup Facility</p>
                    <p className="mt-0.5">{items[0]?.providerName || "Verified Provider"} Yard · {items[0]?.location || "Delhi NCR"}</p>
                    <p className="mt-1 text-[11px] text-steel-500">Pickups permitted during standard operational yard hours (7:00 AM – 7:00 PM).</p>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-bold text-steel-700 dark:text-steel-300">Pickup Contact Person</label>
                      <input
                        type="text"
                        required
                        value={contactPerson}
                        onChange={(e) => setContactPerson(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-2xs dark:border-steel-700 dark:bg-[#121f17] dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-steel-700 dark:text-steel-300">Preferred Pickup Date</label>
                      <input
                        type="date"
                        required
                        min={new Date().toISOString().slice(0, 10)}
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                        className="mt-1 block w-full rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-sm text-ink-900 shadow-2xs dark:border-steel-700 dark:bg-[#121f17] dark:text-white"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Section 2: Payment Method */}
            <div className="rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
              <div className="flex items-center gap-2">
                <span className="flex size-6 items-center justify-center rounded-full bg-[#164b2d] text-xs font-bold text-white">2</span>
                <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">Payment Method</h2>
              </div>

              <div className="mt-4 space-y-3">
                {/* UPI */}
                <label
                  className={`flex cursor-pointer items-center justify-between rounded-xl border p-4 transition ${
                    paymentMethod === "upi"
                      ? "border-[#164b2d] bg-emerald-50/40 dark:border-emerald-500 dark:bg-emerald-950/20"
                      : "border-steel-200 hover:border-steel-300 dark:border-steel-800"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="upi"
                      checked={paymentMethod === "upi"}
                      onChange={() => setPaymentMethod("upi")}
                      className="size-4 text-[#164b2d] focus:ring-[#164b2d]"
                    />
                    <div>
                      <p className="text-sm font-bold text-ink-900 dark:text-white">
                        UPI <span className="text-xs font-normal text-emerald-700 dark:text-emerald-400">(Recommended)</span>
                      </p>
                      <p className="text-xs text-steel-500">Instant escrow transfer via Google Pay, PhonePe, Paytm, or BHIM</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-bold text-steel-600 dark:text-steel-300">
                    <span className="rounded bg-steel-100 px-1.5 py-0.5 text-[10px] dark:bg-steel-800">GPay</span>
                    <span className="rounded bg-steel-100 px-1.5 py-0.5 text-[10px] dark:bg-steel-800">PhonePe</span>
                    <span className="rounded bg-steel-100 px-1.5 py-0.5 text-[10px] dark:bg-steel-800">Paytm</span>
                  </div>
                </label>

                {/* Bank Transfer */}
                <label
                  className={`flex cursor-pointer items-center justify-between rounded-xl border p-4 transition ${
                    paymentMethod === "bank_transfer"
                      ? "border-[#164b2d] bg-emerald-50/40 dark:border-emerald-500 dark:bg-emerald-950/20"
                      : "border-steel-200 hover:border-steel-300 dark:border-steel-800"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="bank_transfer"
                      checked={paymentMethod === "bank_transfer"}
                      onChange={() => setPaymentMethod("bank_transfer")}
                      className="size-4 text-[#164b2d] focus:ring-[#164b2d]"
                    />
                    <div>
                      <p className="text-sm font-bold text-ink-900 dark:text-white">Bank Transfer (NEFT / RTGS / IMPS)</p>
                      <p className="text-xs text-steel-500">Corporate invoice generation with virtual GreenLoop escrow account</p>
                    </div>
                  </div>
                  <span className="rounded bg-steel-100 px-2 py-0.5 text-[11px] font-semibold text-steel-600 dark:bg-steel-800 dark:text-steel-300">
                    Corporate
                  </span>
                </label>

                {/* Card */}
                <label
                  className={`flex cursor-pointer items-center justify-between rounded-xl border p-4 transition ${
                    paymentMethod === "card"
                      ? "border-[#164b2d] bg-emerald-50/40 dark:border-emerald-500 dark:bg-emerald-950/20"
                      : "border-steel-200 hover:border-steel-300 dark:border-steel-800"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="card"
                      checked={paymentMethod === "card"}
                      onChange={() => setPaymentMethod("card")}
                      className="size-4 text-[#164b2d] focus:ring-[#164b2d]"
                    />
                    <div>
                      <p className="text-sm font-bold text-ink-900 dark:text-white">Credit / Debit Card</p>
                      <p className="text-xs text-steel-500">Visa, MasterCard, RuPay, or Corporate Cards</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-steel-500">
                    <span>Visa</span> · <span>Mastercard</span> · <span>RuPay</span>
                  </div>
                </label>
              </div>
            </div>
          </section>

          {/* Sidebar */}
          <aside className="h-fit rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
            <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">Order Summary</h2>

            {/* Quick Item List */}
            <div className="mt-4 space-y-3 divide-y divide-steel-100 dark:divide-steel-800">
              {items.map((item) => (
                <div key={item.passportId} className="pt-3 first:pt-0">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-ink-900 dark:text-white line-clamp-1">{item.name}</p>
                      <p className="text-[11px] text-steel-500">{item.providerName}</p>
                    </div>
                    <p className="text-xs font-bold text-ink-900 dark:text-white shrink-0">
                      {formatCurrency(item.quantityT * item.pricePerT)}
                    </p>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-steel-500">
                    <span>Qty: {item.quantityT} Tons</span>
                    <span>{formatCurrency(item.pricePerT)} / Ton</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 space-y-2.5 border-t border-steel-200 pt-4 text-xs text-steel-600 dark:border-steel-800 dark:text-steel-300">
              <div className="flex justify-between">
                <span>Items ({items.length})</span>
                <span className="font-semibold text-ink-900 dark:text-white">{totalQuantity} Tons</span>
              </div>
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-semibold text-ink-900 dark:text-white">{formatCurrency(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Included / Free</span>
              </div>
              <div className="flex justify-between">
                <span>GST & Taxes</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Included</span>
              </div>

              <div className="border-t border-steel-200 pt-3 dark:border-steel-800">
                <div className="flex justify-between items-baseline font-archivo">
                  <span className="text-sm font-bold text-ink-900 dark:text-white">Payable Amount</span>
                  <span className="text-lg font-black text-[#164b2d] dark:text-emerald-400">
                    {formatCurrency(subtotal)}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="submit"
              disabled={items.length === 0}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#164b2d] px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-[#22633e] active:scale-[0.99] disabled:opacity-50 dark:bg-[#1e5836] dark:hover:bg-[#2a7347]"
            >
              <span>Continue to Review Order</span>
              <span>→</span>
            </button>
          </aside>
        </form>
      ) : (
        /* STEP 2: Review Your Order & Place Order */
        <div className="mt-7 grid gap-8 lg:grid-cols-[1fr_360px]">
          <section className="space-y-6">
            <h2 className="font-archivo text-xl font-bold text-ink-900 dark:text-white">Review Your Order</h2>

            {/* Delivery / Pickup Details Box */}
            <div className="rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
                  <h3 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Delivery / Pickup Details</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs font-bold text-[#164b2d] hover:underline dark:text-emerald-400"
                >
                  Edit
                </button>
              </div>

              <div className="mt-3 rounded-xl bg-steel-50 p-4 text-xs dark:bg-[#121f17]">
                <p className="font-bold text-ink-900 dark:text-white">
                  {fulfillmentMode === "delivery" ? `Delivery to Site: ${siteAddress}` : "Pickup from Provider Yard"}
                </p>
                <p className="mt-1 text-steel-600 dark:text-steel-300">
                  Contact: <strong className="text-ink-900 dark:text-white">{contactPerson}</strong>
                </p>
                <p className="mt-1 text-steel-600 dark:text-steel-300">
                  Required Date: <strong className="text-ink-900 dark:text-white">{deliveryDate}</strong>
                </p>
                {instructions && (
                  <p className="mt-1 text-steel-500">Instructions: {instructions}</p>
                )}
              </div>
            </div>

            {/* Items Summary Box */}
            <div className="rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
                  <h3 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">
                    Order Items ({items.length})
                  </h3>
                </div>
                {mode === "cart" && (
                  <Link to="/app/receiver/cart" className="text-xs font-bold text-[#164b2d] hover:underline dark:text-emerald-400">
                    Edit
                  </Link>
                )}
              </div>

              <div className="mt-4 divide-y divide-steel-100 dark:divide-steel-800">
                {items.map((item) => (
                  <div key={item.passportId} className="flex items-center justify-between py-3.5 first:pt-0">
                    <div className="flex items-center gap-3">
                      <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-steel-100 dark:bg-steel-800">
                        <MaterialCoverImage material={item} alt={item.name} className="size-full object-cover" />
                      </div>
                      <div>
                        <p className="font-archivo text-sm font-bold text-ink-900 dark:text-white">{item.name}</p>
                        <p className="text-xs text-steel-500">{item.providerName} · {formatCurrency(item.pricePerT)}/Ton</p>
                        <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{item.quantityT} Tons</p>
                      </div>
                    </div>
                    <p className="font-archivo text-sm font-bold text-ink-900 dark:text-white">
                      {formatCurrency(item.quantityT * item.pricePerT)}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Payment Method Box */}
            <div className="rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
                  <h3 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Payment Method</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs font-bold text-[#164b2d] hover:underline dark:text-emerald-400"
                >
                  Edit
                </button>
              </div>

              <div className="mt-3 flex items-center justify-between rounded-xl bg-steel-50 p-4 text-xs dark:bg-[#121f17]">
                <div>
                  <p className="font-bold text-ink-900 dark:text-white capitalize">
                    {paymentMethod === "upi"
                      ? "UPI (Google Pay / PhonePe / Paytm)"
                      : paymentMethod === "bank_transfer"
                      ? "Bank Transfer (NEFT / RTGS)"
                      : "Credit / Debit Card"}
                  </p>
                  <p className="mt-0.5 text-steel-500">Escrow funds held securely until weighbridge verification and intake.</p>
                </div>
                <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  Ready
                </span>
              </div>
            </div>
          </section>

          {/* Place Order Sidebar */}
          <aside className="h-fit rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
            <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">Total Amount</h2>

            <div className="mt-4 space-y-2.5 text-xs text-steel-600 dark:text-steel-300">
              <div className="flex justify-between">
                <span>Materials Subtotal</span>
                <span className="font-semibold text-ink-900 dark:text-white">{formatCurrency(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery / Transport</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Included</span>
              </div>
              <div className="flex justify-between">
                <span>Taxes & Compliance Cess</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Included</span>
              </div>

              <div className="border-t border-steel-200 pt-4 dark:border-steel-800">
                <div className="flex justify-between items-baseline font-archivo">
                  <span className="text-base font-bold text-ink-900 dark:text-white">Grand Total</span>
                  <span className="text-xl font-black text-[#164b2d] dark:text-emerald-400">
                    {formatCurrency(subtotal)}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handlePlaceOrder()}
              className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#164b2d] px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-[#22633e] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#1e5836] dark:hover:bg-[#2a7347]"
            >
              {submitting ? (
                <>
                  <span className="size-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                  <span>Placing Order…</span>
                </>
              ) : (
                <>
                  <span>Place Order</span>
                  <span>✓</span>
                </>
              )}
            </button>

            <p className="mt-3 text-center text-[11px] text-steel-500">
              Two-stage escrow protection. Stocks reserved immediately.
            </p>
          </aside>
        </div>
      )}
    </main>
  );
}
