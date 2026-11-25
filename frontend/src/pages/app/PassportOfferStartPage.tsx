import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import PageMeta from "@/components/common/PageMeta";
import { useAuth } from "@/context/AuthContext.helpers";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { api } from "@/lib/api";
import { materialTypeLabel } from "@/utils";
import { MaterialCoverImage } from "@/components/greenloop/MaterialCoverImage";

interface CreatedOfferResponse {
  offer: { id: string };
}

export default function PassportOfferStartPage() {
  const { materialId = "" } = useParams();
  const { dataset } = useGreenLoopStore();
  const { user, setActiveWorkspace } = useAuth();
  const navigate = useNavigate();

  const listing = dataset.providerListings?.find((item) => item.materialId === materialId);
  const material = dataset.materials.find((item) => item.id === materialId);
  const negotiable =
    listing?.allowNegotiation !== false &&
    listing?.isQuickPublished !== true &&
    material?.allowNegotiation !== false &&
    material?.isQuickPublished !== true;

  const isPlastics =
    listing?.materialType === "plastics" ||
    material?.type === "plastics" ||
    (material?.name || "").toLowerCase().includes("tank");
  const unit = isPlastics ? "Units" : "Tonnes";
  const unitRateLabel = isPlastics ? "Unit" : "t";

  const availableT = listing?.availableT ?? material?.available_qty ?? material?.quantityT ?? 1;

  const [quantity, setQuantity] = useState<number>(Math.min(1, availableT));
  const [price, setPrice] = useState(
    listing?.pricePerT && listing.pricePerT > 0
      ? String(listing.pricePerT)
      : isPlastics
      ? "38000"
      : "42000"
  );
  const [destination, setDestination] = useState(user?.location ?? listing?.location ?? "Okhla Phase III, New Delhi");
  const [deliveryDate, setDeliveryDate] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + 5);
    return date.toISOString().slice(0, 10);
  });
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleStepQty = (delta: number) => {
    setQuantity((prev) => {
      const next = Math.round((prev + delta) * 10) / 10;
      if (next < 1) return 1;
      if (next > availableT) return availableT;
      return next;
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    const quantityT = Number(quantity);
    const pricePerT = Number(price);

    if (!(quantityT > 0) || quantityT > availableT || !(pricePerT > 0) || !destination.trim() || !deliveryDate) {
      setError(`Enter a valid quantity (max ${availableT} ${unit}), price rate, destination, and delivery date.`);
      return;
    }

    setSubmitting(true);
    try {
      if (user?.activeWorkspace !== "receiver" && user?.workspaces.includes("receiver")) {
        await setActiveWorkspace("receiver");
      }
      const result = await api<CreatedOfferResponse>(`/passports/${encodeURIComponent(materialId)}/offers`, "POST", {
        quantityT,
        pricePerT,
        destination: destination.trim(),
        deliveryDate,
      });
      navigate(`/app/negotiations/${encodeURIComponent(result.offer.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to submit your offer.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!listing || !negotiable) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-12">
        <PageMeta title="Offer unavailable | GreenLoop" description="This material is not available for negotiation." />
        <h1 className="font-archivo text-2xl font-bold text-ink-900 dark:text-white">Negotiation unavailable</h1>
        <p className="mt-2 text-sm text-steel-600 dark:text-steel-300">This passport is no longer available for negotiation.</p>
        <Link to="/app/receiver/providers" className="mt-4 inline-flex text-sm font-semibold text-loop-700 underline dark:text-loop-300">
          Back to Material Discovery
        </Link>
      </main>
    );
  }

  const totalOfferVal = Math.round(quantity * (Number(price) || 0));

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <PageMeta title="Propose terms | GreenLoop" description="Submit a structured offer for a negotiable Material Passport." />

      <Link to={`/app/receiver/providers/${encodeURIComponent(materialId)}`} className="text-sm font-semibold text-[#164b2d] hover:underline dark:text-emerald-400">
        ← Back to passport
      </Link>

      <section className="mt-4 rounded-2xl border border-steel-200 bg-white p-6 dark:border-steel-700 dark:bg-[#121f17] shadow-sm">
        {/* Header & Material Details */}
        <div className="flex items-center gap-3.5 pb-4 border-b border-steel-100 dark:border-steel-800">
          <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-steel-100 dark:bg-steel-800">
            <MaterialCoverImage
              material={{ materialType: listing.materialType, name: listing.name }}
              className="size-full object-cover"
            />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-archivo text-xl font-bold text-ink-900 dark:text-white">
                Propose Terms: {material?.name || materialTypeLabel(listing.materialType)}
              </h1>
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                Round 1 of 5
              </span>
            </div>
            <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">
              Stock: <strong className="text-emerald-700 dark:text-emerald-400">{availableT.toLocaleString()} {unit}</strong> available · {listing.location || "Delhi NCR"}
            </p>
          </div>
        </div>

        {/* Anti-Chat & 48h Expiry Notice */}
        <div className="mt-4 rounded-xl bg-[#f0f7f2] p-3.5 text-xs text-[#164e2a] border border-[#d8edd9] dark:bg-[#13281b] dark:border-[#1e442c] flex items-center gap-3">
          <span className="text-lg">🛡️</span>
          <div className="leading-snug text-[11px]">
            <strong>Structured Negotiation Rules:</strong> Maximum 5 rounds of counter-offers. Each counter auto-expires in 48 hours. Zero open chat to eliminate platform leakage and secure 100% Escrow protection.
          </div>
        </div>

        <form className="mt-5 space-y-4" onSubmit={(event) => void submit(event)}>
          {/* Quantity Stepper */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-gray-800 dark:text-gray-200">
                Quantity to Purchase ({unit})
              </label>
              <span className="text-[11px] text-gray-500">Max available: {availableT} {unit}</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleStepQty(-1)}
                disabled={quantity <= 1}
                className="flex size-10 items-center justify-center rounded-xl border border-steel-300 bg-gray-50 text-base font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-40 transition dark:border-steel-700 dark:bg-steel-800 dark:text-white"
              >
                −
              </button>
              <input
                type="number"
                min="1"
                max={availableT}
                step="1"
                required
                value={quantity}
                onChange={(event) => {
                  const val = Number(event.target.value);
                  if (Number.isFinite(val)) {
                    setQuantity(Math.min(availableT, Math.max(1, val)));
                  }
                }}
                className="h-10 flex-1 rounded-xl border border-steel-300 px-3 text-center text-sm font-bold text-gray-900 dark:border-steel-700 dark:bg-[#131f17] dark:text-white"
              />
              <button
                type="button"
                onClick={() => handleStepQty(1)}
                disabled={quantity >= availableT}
                className="flex size-10 items-center justify-center rounded-xl border border-steel-300 bg-gray-50 text-base font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-40 transition dark:border-steel-700 dark:bg-steel-800 dark:text-white"
              >
                +
              </button>
            </div>
          </div>

          {/* Offer Price Input */}
          <div>
            <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 mb-1.5">
              Offer Rate (₹ / {unitRateLabel})
            </label>
            <div className="relative">
              <span className="absolute start-3 top-2.5 text-gray-400 font-bold text-sm">₹</span>
              <input
                type="number"
                min="1"
                step="50"
                required
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                className="h-10 w-full rounded-xl border border-emerald-400 bg-emerald-50/20 ps-8 pe-3 text-sm font-bold text-[#144a2b] dark:border-emerald-600 dark:bg-[#13251a] dark:text-emerald-300"
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
              <span>Benchmark: ₹38,000–₹45,000</span>
              <span>Total Lot Value: <strong>₹{totalOfferVal.toLocaleString("en-IN")}</strong></span>
            </div>
          </div>

          {/* Destination */}
          <div>
            <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 mb-1.5">
              Delivery Destination
            </label>
            <input
              required
              maxLength={250}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              className="h-10 w-full rounded-xl border border-steel-300 px-3 text-xs text-gray-900 dark:border-steel-700 dark:bg-[#131f17] dark:text-white"
            />
          </div>

          {/* Requested Delivery Date */}
          <div>
            <label className="block text-xs font-bold text-gray-800 dark:text-gray-200 mb-1.5">
              Requested Delivery Date
            </label>
            <input
              type="date"
              required
              min={new Date().toISOString().slice(0, 10)}
              value={deliveryDate}
              onChange={(event) => setDeliveryDate(event.target.value)}
              className="h-10 w-full rounded-xl border border-steel-300 px-3 text-xs text-gray-900 dark:border-steel-700 dark:bg-[#131f17] dark:text-white"
            />
          </div>

          {error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex min-h-11 items-center justify-center rounded-xl bg-[#144a2b] px-4 text-sm font-bold text-white shadow-md hover:bg-[#103a22] disabled:opacity-60 transition"
          >
            {submitting ? "Submitting Offer…" : `Propose Offer (₹${totalOfferVal.toLocaleString("en-IN")}) →`}
          </button>
        </form>
      </section>
    </main>
  );
}
