import { useState, useId } from "react";
import { useNavigate } from "react-router";
import { Modal } from "@/components/ui/modal";
import { useAuth } from "@/context/AuthContext.helpers";
import { api } from "@/lib/api";
import { MaterialCoverImage } from "./MaterialCoverImage";
import type { ProviderMaterialListing } from "@shared/domain/types";
import { materialTypeLabel } from "@/utils";

interface StructuredOfferModalProps {
  isOpen: boolean;
  onClose: () => void;
  listing: ProviderMaterialListing;
  onOfferCreated?: (offerId: string) => void;
}

interface CreatedOfferResponse {
  offer: { id: string };
}

export default function StructuredOfferModal({
  isOpen,
  onClose,
  listing,
  onOfferCreated,
}: StructuredOfferModalProps) {
  const { user, setActiveWorkspace } = useAuth();
  const navigate = useNavigate();
  const formId = useId();

  const isPlastics =
    listing.materialType === "plastics" ||
    listing.name?.toLowerCase().includes("tank");
  const unit = isPlastics ? "Units" : "Tonnes";
  const unitRateLabel = isPlastics ? "Unit" : "t";

  const maxQty = listing.availableT > 0 ? listing.availableT : 1;
  const [quantity, setQuantity] = useState<number>(Math.min(1, maxQty));
  const [price, setPrice] = useState<string>(
    listing.pricePerT && listing.pricePerT > 0
      ? String(listing.pricePerT)
      : isPlastics
      ? "38000"
      : "42000"
  );
  const [destination, setDestination] = useState<string>(
    user?.location || user?.organization || "Okhla Industrial Area, New Delhi"
  );
  const [deliveryDate, setDeliveryDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    return d.toISOString().slice(0, 10);
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const handleStepQty = (delta: number) => {
    setQuantity((prev) => {
      const next = Math.round((prev + delta) * 10) / 10;
      if (next < 1) return 1;
      if (next > maxQty) return maxQty;
      return next;
    });
  };

  const handleSetPercent = (pct: number) => {
    const val = Math.max(1, Math.round(maxQty * pct));
    setQuantity(val);
  };

  const handleSubmitOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const priceNum = Number(price);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > maxQty) {
      setError(`Quantity must be between 1 and ${maxQty} ${unit}.`);
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setError("Please enter a valid offer price.");
      return;
    }
    if (!destination.trim()) {
      setError("Delivery destination is required.");
      return;
    }

    setSubmitting(true);
    try {
      if (user?.activeWorkspace !== "receiver" && user?.workspaces?.includes("receiver")) {
        await setActiveWorkspace("receiver");
      }

      const result = await api<CreatedOfferResponse>(
        `/passports/${encodeURIComponent(listing.materialId)}/offers`,
        "POST",
        {
          quantityT: quantity,
          pricePerT: priceNum,
          destination: destination.trim(),
          deliveryDate,
        }
      );

      onClose();
      if (onOfferCreated) {
        onOfferCreated(result.offer.id);
      } else {
        navigate(`/app/negotiations/${encodeURIComponent(result.offer.id)}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to propose offer terms.");
    } finally {
      setSubmitting(false);
    }
  };

  const totalOfferVal = Math.round(quantity * (Number(price) || 0));

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="mx-4 max-w-xl p-0 overflow-hidden" showCloseButton={false}>
      {/* Modal Header */}
      <div className="bg-[#144a2b] p-5 text-white">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-xs">
              R1
            </span>
            <div>
              <h2 className="font-archivo text-base font-bold">Start Direct Negotiation</h2>
              <p className="text-[11px] text-emerald-200/80">Round 1 of 5 · Structured Escrow Counter-Offer Negotiation</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-emerald-200/80 hover:bg-white/10 hover:text-white transition"
          >
            ✕
          </button>
        </div>

        {/* Material Summary Strip */}
        <div className="mt-4 flex items-center gap-3 rounded-xl bg-black/20 p-3 backdrop-blur-xs">
          <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-white/10">
            <MaterialCoverImage
              material={{ materialType: listing.materialType, name: listing.name }}
              className="size-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1 text-xs">
            <h3 className="font-bold truncate">{listing.name || materialTypeLabel(listing.materialType)}</h3>
            <p className="text-emerald-200/80 text-[11px]">
              Available Stock: <strong>{maxQty} {unit}</strong> · {listing.location || "Delhi NCR"}
            </p>
          </div>
          {listing.pricePerT && listing.pricePerT > 0 && (
            <div className="text-end">
              <span className="text-[10px] text-emerald-200/70 uppercase">Asking Price</span>
              <p className="font-bold text-sm">₹{listing.pricePerT.toLocaleString("en-IN")}/{unitRateLabel}</p>
            </div>
          )}
        </div>
      </div>

      {/* Rules Notice Badge */}
      <div className="bg-emerald-50 px-5 py-2.5 border-b border-emerald-200/80 dark:bg-emerald-950/40 dark:border-emerald-900/40 flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
        <span className="text-base">🛡️</span>
        <div className="leading-snug text-[11px]">
          <strong>Rules:</strong> Max 5 counter-offers · 48-Hour auto-expiry · Zero free chat to preserve 100% Escrow security.
        </div>
      </div>

      {/* Offer Form */}
      <form id={formId} onSubmit={handleSubmitOffer} className="p-5 space-y-4">
        {/* Quantity Stepper */}
        <div>
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-gray-800 dark:text-gray-200">
              Quantity to Purchase ({unit})
            </label>
            <span className="text-[11px] text-gray-500">Max available: {maxQty}</span>
          </div>

          <div className="mt-2 flex items-center gap-2">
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
              max={maxQty}
              step="1"
              required
              value={quantity}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (Number.isFinite(val)) {
                  setQuantity(Math.min(maxQty, Math.max(1, val)));
                }
              }}
              className="h-10 flex-1 rounded-xl border border-steel-300 px-3 text-center text-sm font-bold text-gray-900 dark:border-steel-700 dark:bg-[#131f17] dark:text-white"
            />
            <button
              type="button"
              onClick={() => handleStepQty(1)}
              disabled={quantity >= maxQty}
              className="flex size-10 items-center justify-center rounded-xl border border-steel-300 bg-gray-50 text-base font-bold text-gray-700 hover:bg-gray-100 disabled:opacity-40 transition dark:border-steel-700 dark:bg-steel-800 dark:text-white"
            >
              +
            </button>
          </div>

          {/* Quick Percent Pills */}
          <div className="mt-2 flex gap-2">
            {[
              { label: "25%", pct: 0.25 },
              { label: "50%", pct: 0.5 },
              { label: "All Stock", pct: 1 },
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                onClick={() => handleSetPercent(btn.pct)}
                className="flex-1 rounded-lg border border-steel-200 bg-steel-50 py-1 text-[11px] font-semibold text-gray-700 hover:border-emerald-500 hover:bg-emerald-50 dark:border-steel-700 dark:bg-steel-800 dark:text-gray-200"
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Offer Price Input */}
        <div>
          <label className="block text-xs font-bold text-gray-800 dark:text-gray-200">
            Your Offer Rate (₹ / {unitRateLabel})
          </label>
          <div className="mt-1.5 relative">
            <span className="absolute start-3 top-2.5 text-gray-400 font-bold text-sm">₹</span>
            <input
              type="number"
              min="1"
              step="1"
              required
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              placeholder="Enter your rate..."
              className="h-10 w-full rounded-xl border border-emerald-400 bg-emerald-50/20 ps-8 pe-3 text-sm font-bold text-[#144a2b] dark:border-emerald-600 dark:bg-[#13251a] dark:text-emerald-300"
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
            <span>Market Benchmark: ₹38,000–₹45,000</span>
            <span>Total Value: <strong>₹{totalOfferVal.toLocaleString("en-IN")}</strong></span>
          </div>
        </div>

        {/* Delivery Date & Destination */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-gray-800 dark:text-gray-200">
              Requested Delivery Date
            </label>
            <input
              type="date"
              required
              min={new Date().toISOString().slice(0, 10)}
              value={deliveryDate}
              onChange={(e) => setDeliveryDate(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-xl border border-steel-300 px-3 text-xs text-gray-900 dark:border-steel-700 dark:bg-[#131f17] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-800 dark:text-gray-200">
              Delivery Destination
            </label>
            <input
              type="text"
              required
              maxLength={250}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="e.g. Okhla Phase III, New Delhi"
              className="mt-1.5 h-10 w-full rounded-xl border border-steel-300 px-3 text-xs text-gray-900 dark:border-steel-700 dark:bg-[#131f17] dark:text-white"
            />
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Submit Actions */}
        <div className="pt-2 flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl border border-steel-300 py-2.5 text-xs font-semibold text-gray-700 hover:bg-steel-50 dark:border-steel-700 dark:text-gray-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="flex-[2] rounded-xl bg-[#144a2b] py-2.5 text-xs font-bold text-white shadow-md hover:bg-[#103a22] disabled:opacity-50 transition flex items-center justify-center gap-1.5"
          >
            {submitting ? "Opening Negotiation…" : `🚀 Send Offer & Start Negotiation (₹${totalOfferVal.toLocaleString("en-IN")}) →`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

