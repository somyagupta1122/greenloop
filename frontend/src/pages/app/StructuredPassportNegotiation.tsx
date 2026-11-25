import { useEffect, useState, useCallback, type FormEvent } from "react";
import { useParams, useNavigate, Link } from "react-router";
import PageMeta from "@/components/common/PageMeta";
import { Modal } from "@/components/ui/modal";
import { MaterialCoverImage } from "@/components/greenloop/MaterialCoverImage";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { useAuth } from "@/context/AuthContext.helpers";
import { api } from "@/lib/api";
import { materialTypeLabel } from "@/utils";

interface VersionRow {
  id: string;
  version: number;
  proposedBy: "receiver" | "provider";
  quantityT: number;
  pricePerT: number;
  destination: string;
  deliveryDate: string;
  status: "pending" | "approved" | "superseded" | "rejected";
  buyerApprovedAt?: string | null;
  providerApprovedAt?: string | null;
  expiresAt: string;
  createdAt: string;
}

interface OfferDetail {
  offer: {
    id: string;
    passportId: string;
    demandId?: string;
    status: "pending" | "accepted" | "declined";
    agreedPricePerT?: number;
    negotiationMode?: "structured" | "legacy";
  };
  versions: VersionRow[];
  events: Array<{ id: string; eventType: string; summary: string; createdAt: string }>;
  deal?: {
    id: string;
    bookingId: string;
  };
}

export default function StructuredPassportNegotiation() {
  const { offerId = "" } = useParams();
  const { dataset } = useGreenLoopStore();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [detail, setDetail] = useState<OfferDetail>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // Counter-offer modal state (Price Only)
  const [showCounterModal, setShowCounterModal] = useState(false);
  const [counterPrice, setCounterPrice] = useState("");

  // Live countdown state
  const [timeRemaining, setTimeRemaining] = useState<string>("");

  const refresh = useCallback(async () => {
    try {
      const next = await api<OfferDetail>(`/offers/${encodeURIComponent(offerId)}`, "GET", undefined, { skipEtag: true });
      setDetail(next);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load this offer.");
    }
  }, [offerId]);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(interval);
  }, [refresh]);

  const offer = detail?.offer ?? dataset.offers?.find((item) => item.id === offerId);
  const material = dataset.materials.find((item) => item.id === offer?.passportId);
  const project = dataset.projects.find((p) => p.id === material?.projectId);
  const versions = detail?.versions || [];
  const current = versions.at(-1);

  const isPlastics = material?.type === "plastics" || material?.name?.toLowerCase().includes("tank");
  const unit = isPlastics ? "Units" : "Tonnes";
  const unitRateLabel = isPlastics ? "Unit" : "t";

  const isReceiver = user?.activeWorkspace === "receiver";
  const myRole = isReceiver ? "receiver" : "provider";
  const counterpartyLabel = myRole === "receiver" ? (project?.name || "Verified Supplier") : "Verified Buyer";

  const isCurrentApprovedByMe = isReceiver ? Boolean(current?.buyerApprovedAt) : Boolean(current?.providerApprovedAt);
  const isCurrentAwaitingMe = Boolean(
    current &&
    current.status === "pending" &&
    current.proposedBy !== myRole &&
    !isCurrentApprovedByMe
  );

  const isNegotiationOpen =
    offer?.status === "pending" &&
    current?.status === "pending" &&
    Date.parse(current.expiresAt) > Date.now();

  const isAgreed = offer?.status === "accepted" || current?.status === "approved";
  const booking = dataset.bookings.find((item) => (item.offerId === offerId || item.id === detail?.deal?.bookingId) && item.status !== "cancelled");

  const currentRound = current?.version || 1;
  const isBestAndFinal = currentRound >= 5;

  // 48-Hour Live Countdown Clock
  useEffect(() => {
    if (!current?.expiresAt || current.status !== "pending") {
      setTimeRemaining("");
      return;
    }

    const updateTimer = () => {
      const diffMs = Date.parse(current.expiresAt) - Date.now();
      if (diffMs <= 0) {
        setTimeRemaining("Expired");
        return;
      }
      const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
      const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      const secs = Math.floor((diffMs % (1000 * 60)) / 1000);
      setTimeRemaining(`${totalHours}h ${mins}m ${secs}s`);
    };

    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [current?.expiresAt, current?.status]);

  useEffect(() => {
    if (!current) return;
    setCounterPrice(String(current.pricePerT));
  }, [current?.id, current?.pricePerT]);

  const handleApprove = async () => {
    if (!current || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/offers/${encodeURIComponent(offerId)}/accept`, "POST", { version: current.version });
      await refresh();
      setNotice("🎉 Terms accepted! Deal locked into confirmed booking under 100% Escrow Protection.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to approve these terms.");
    } finally {
      setBusy(false);
    }
  };

  const handleDecline = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/offers/${encodeURIComponent(offerId)}/reject`, "POST", {});
      await refresh();
      setNotice("The offer was declined.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to decline this offer.");
    } finally {
      setBusy(false);
    }
  };

  const handleCounterSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || isBestAndFinal) return;

    const priceNum = Number(counterPrice);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setError("Enter a valid price rate.");
      return;
    }

    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/offers/${encodeURIComponent(offerId)}`, "PATCH", {
        pricePerT: priceNum,
      });
      await refresh();
      setShowCounterModal(false);
      setNotice(`Counter-offer of ₹${priceNum.toLocaleString("en-IN")}/${unitRateLabel} registered for Round ${currentRound + 1} of 5!`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to submit your counter-offer.");
    } finally {
      setBusy(false);
    }
  };

  if (!offer || !material || !detail) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-8">
        <PageMeta title="Negotiation Workspace | GreenLoop" description="Commercial terms negotiation." />
        <p role={error ? "alert" : undefined} className="text-sm text-steel-600 dark:text-steel-300">
          {error || "Loading negotiation workspace…"}
        </p>
        <Link to="/app/negotiations" className="mt-4 inline-flex text-sm font-semibold text-[#164b2d] underline dark:text-emerald-400">
          ← Back to negotiations
        </Link>
      </main>
    );
  }

  const latestPrice = current?.pricePerT ?? (("pricePerT" in offer ? offer.pricePerT : undefined) ?? 0);
  const latestQty = current?.quantityT ?? (("offeredQuantityT" in offer ? offer.offeredQuantityT : undefined) ?? 0);
  const latestTotal = latestPrice * latestQty;

  const formatStamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <PageMeta
        title={`Negotiation: ${material.name || material.type} (Round ${currentRound}/5) | GreenLoop`}
        description="Structured counter-offer negotiation feed."
      />

      {/* Breadcrumb Navigation */}
      <div className="flex items-center gap-2 text-xs text-steel-500 dark:text-steel-400">
        <Link to="/app/negotiations" className="font-semibold text-[#164b2d] hover:underline dark:text-emerald-400">
          Negotiations
        </Link>
        <span>/</span>
        <span className="truncate">{material.name || materialTypeLabel(material.type)}</span>
        <span>/</span>
        <span className="font-mono">{offer.id}</span>
      </div>

      {/* Header Banner */}
      <header className="mt-3 rounded-2xl border border-steel-200 bg-white p-4 sm:p-5 dark:border-steel-800 dark:bg-[#121f17] shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-steel-100 dark:bg-steel-800">
              <MaterialCoverImage
                material={{ materialType: material.type, name: material.name }}
                className="size-full object-cover"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-archivo text-xl font-bold text-ink-900 dark:text-white">
                  {material.name || materialTypeLabel(material.type)}
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200">
                  <span className="size-1.5 rounded-full bg-emerald-600 animate-pulse" />
                  Structured Price Negotiation
                </span>
              </div>
              <p className="mt-0.5 text-xs text-steel-500 dark:text-steel-400">
                Supplier: <strong className="text-ink-900 dark:text-white">{project?.name || "Verified Supplier"}</strong> ·{" "}
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">✓ 100% Escrow Protected</span> · {project?.location || "Delhi NCR"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                isAgreed
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                  : offer.status === "declined"
                  ? "bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300"
                  : "bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300"
              }`}
            >
              {isAgreed ? "✓ Deal Confirmed" : offer.status === "declined" ? "Declined" : `Round ${currentRound} of 5 Active`}
            </span>
          </div>
        </div>
      </header>

      {/* Main 2-Column Responsive Layout */}
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Commercial Offer & Counter-Offer Terms (7 Cols) */}
        <section aria-label="Commercial Offer Terms" className="space-y-5 lg:col-span-7">
          {/* Active Offer Terms Card */}
          <div className="rounded-2xl border border-steel-200 bg-white p-5 sm:p-6 dark:border-steel-800 dark:bg-[#121f17] shadow-sm">
            <div className="flex items-center justify-between pb-4 border-b border-steel-100 dark:border-steel-800">
              <div className="flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-[#144a2b] text-white font-bold text-xs">
                  R{currentRound}
                </span>
                <div>
                  <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">
                    {currentRound === 1 ? "Active Commercial Offer" : `Round ${currentRound} Counter-Offer`}
                  </h2>
                  <p className="text-[11px] text-steel-500">
                    Proposed by: <strong className="text-ink-900 dark:text-white">{current?.proposedBy === myRole ? "You" : counterpartyLabel}</strong>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                  isBestAndFinal
                    ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                    : "bg-[#144a2b] text-white"
                }`}>
                  Round {currentRound} of 5 {isBestAndFinal && "· Final Offer"}
                </span>

                {timeRemaining && (
                  <span className="flex items-center gap-1 rounded-full bg-red-50 border border-red-200 px-2 py-0.5 text-[10px] font-bold text-red-700 dark:bg-red-950/40 dark:border-red-900 dark:text-red-300">
                    <span>⏳</span>
                    <span>{timeRemaining}</span>
                  </span>
                )}
              </div>
            </div>

            {/* Offer Key Metrics */}
            <div className="mt-5 grid grid-cols-2 gap-4 rounded-xl border border-emerald-500/20 bg-emerald-50/40 p-4 dark:border-emerald-700/20 dark:bg-emerald-950/20">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Offered Rate
                </span>
                <p className="font-archivo text-2xl font-bold text-[#144a2b] dark:text-emerald-400 mt-0.5">
                  ₹{latestPrice.toLocaleString("en-IN")}{" "}
                  <span className="text-xs font-normal text-steel-500 dark:text-steel-400">/{unitRateLabel}</span>
                </p>
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-steel-500">
                  Allocated Quantity
                </span>
                <p className="font-archivo text-2xl font-bold text-ink-900 dark:text-white mt-0.5">
                  {latestQty}{" "}
                  <span className="text-xs font-normal text-steel-500">{unit}</span>
                </p>
              </div>

              <div className="border-t border-emerald-500/15 pt-3 dark:border-emerald-700/20">
                <span className="text-[10px] font-bold uppercase tracking-wider text-steel-500">
                  Total Order Value
                </span>
                <p className="font-archivo text-lg font-bold text-ink-900 dark:text-white mt-0.5">
                  ₹{latestTotal.toLocaleString("en-IN")}
                </p>
              </div>

              <div className="border-t border-emerald-500/15 pt-3 dark:border-emerald-700/20">
                <span className="text-[10px] font-bold uppercase tracking-wider text-steel-500">
                  Target Delivery
                </span>
                <p className="font-archivo text-sm font-bold text-ink-900 dark:text-white mt-0.5">
                  {current?.deliveryDate || "Scheduled Delivery"}
                </p>
              </div>
            </div>

            {/* Delivery Destination */}
            <div className="mt-3 flex items-center justify-between rounded-xl border border-steel-100 bg-steel-50/60 px-3.5 py-2 text-xs text-steel-600 dark:border-steel-800 dark:bg-steel-900/30 dark:text-steel-400">
              <span className="font-semibold text-steel-500">Destination Yard:</span>
              <span className="font-medium text-ink-900 dark:text-white truncate max-w-[280px]">
                {current?.destination || "Site Yard, Delhi NCR"}
              </span>
            </div>

            {/* Structured Action Buttons */}
            {isNegotiationOpen && (
              <div className="mt-5 pt-4 border-t border-steel-100 dark:border-steel-800">
                {isCurrentAwaitingMe ? (
                  <div className="space-y-3">
                    <p className="text-xs text-steel-600 dark:text-steel-400">
                      {counterpartyLabel} proposed <strong>₹{current?.pricePerT.toLocaleString("en-IN")}/{unitRateLabel}</strong>. Choose an action:
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApprove()}
                        className="flex-1 rounded-xl bg-[#144a2b] py-2.5 px-4 text-xs font-bold text-white shadow-sm hover:bg-[#1f683e] disabled:opacity-50 transition flex items-center justify-center gap-1.5"
                      >
                        <span>✓</span>
                        <span>{busy ? "Accepting…" : `Accept Offer (₹${current?.pricePerT.toLocaleString("en-IN")})`}</span>
                      </button>

                      {!isBestAndFinal && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setShowCounterModal(true)}
                          className="flex-1 rounded-xl border border-amber-600 bg-amber-50 py-2.5 px-4 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 transition dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-700 flex items-center justify-center gap-1.5"
                        >
                          <span>⇄</span>
                          <span>Counter-Offer (Round {currentRound + 1} of 5)</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDecline()}
                        className="rounded-xl border border-red-300 px-4 py-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 transition dark:border-red-900 dark:text-red-300"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-steel-600 dark:text-steel-400">
                      Your offer (Round {current?.version} of 5) is submitted at <strong>₹{current?.pricePerT.toLocaleString("en-IN")}/{unitRateLabel}</strong>. Awaiting {counterpartyLabel}'s review.
                    </p>
                    <div className="flex items-center gap-2.5">
                      {!isBestAndFinal && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setShowCounterModal(true)}
                          className="flex-1 rounded-xl border border-steel-300 bg-white py-2.5 px-4 text-xs font-bold text-steel-800 hover:bg-steel-50 disabled:opacity-50 dark:border-steel-700 dark:bg-[#121f17] dark:text-steel-200"
                        >
                          Revise Rate (Round {currentRound + 1} of 5)
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApprove()}
                        className="rounded-xl bg-[#144a2b] py-2.5 px-4 text-xs font-bold text-white shadow-xs hover:bg-[#1f683e] disabled:opacity-50 transition"
                      >
                        {busy ? "Locking…" : `Lock Deal (₹${current?.pricePerT.toLocaleString("en-IN")})`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {isAgreed && (
              <div className="mt-4 rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-center text-xs font-bold text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
                🎉 Offer Approved! Terms locked at ₹{latestPrice.toLocaleString("en-IN")}/{unitRateLabel}. Proceed to Escrow Payment.
              </div>
            )}
          </div>

          {/* Structured Offer Rounds History Table */}
          <div className="rounded-2xl border border-steel-200 bg-white p-5 sm:p-6 dark:border-steel-800 dark:bg-[#121f17] shadow-sm">
            <div className="flex items-center justify-between pb-3 border-b border-steel-100 dark:border-steel-800">
              <h3 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">
                Offer Rounds History ({versions.length} of 5 Rounds)
              </h3>
              <span className="text-[11px] text-steel-500">Max 5 rounds · 48h validity</span>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-steel-200 text-[10px] font-bold uppercase tracking-wider text-steel-500 dark:border-steel-700">
                    <th className="py-2.5 pr-3">Round</th>
                    <th className="py-2.5 px-3">Proposed By</th>
                    <th className="py-2.5 px-3">Rate (₹/{unitRateLabel})</th>
                    <th className="py-2.5 px-3">Total Value</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 pl-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-steel-100 dark:divide-steel-800">
                  {versions.map((ver) => {
                    const isMyVer = ver.proposedBy === myRole;
                    const verTotal = ver.pricePerT * ver.quantityT;
                    return (
                      <tr key={ver.id} className="hover:bg-steel-50/50 dark:hover:bg-steel-850">
                        <td className="py-3 pr-3 font-bold text-ink-900 dark:text-white">
                          <span className="inline-flex size-5 items-center justify-center rounded-full bg-steel-100 text-[10px] font-bold text-steel-800 dark:bg-steel-800 dark:text-steel-200">
                            R{ver.version}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span className={`font-semibold ${isMyVer ? "text-[#144a2b] dark:text-emerald-400" : "text-ink-900 dark:text-white"}`}>
                            {isMyVer ? "You" : ver.proposedBy === "receiver" ? "Buyer" : "Supplier"}
                          </span>
                        </td>
                        <td className="py-3 px-3 font-bold text-ink-900 dark:text-white">
                          ₹{ver.pricePerT.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3 px-3 text-steel-600 dark:text-steel-400">
                          ₹{verTotal.toLocaleString("en-IN")}
                        </td>
                        <td className="py-3 px-3 text-steel-500 text-[11px]">
                          {formatStamp(ver.createdAt)}
                        </td>
                        <td className="py-3 pl-3 text-right">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            ver.status === "approved"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                              : ver.status === "superseded"
                              ? "bg-steel-100 text-steel-600 dark:bg-steel-800 dark:text-steel-400"
                              : ver.status === "rejected"
                              ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"
                              : "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"
                          }`}>
                            {ver.status === "approved" ? "✓ Accepted" : ver.status === "superseded" ? "Countered" : ver.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Right Column: Commercial Summary, Direct Order Transition & Status (5 Cols) */}
        <aside aria-label="Commercial Summary" className="space-y-5 lg:col-span-5">
          {/* Confirmed Deal & Direct Escrow Checkout Card */}
          {isAgreed ? (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50/80 p-5 dark:border-emerald-800 dark:bg-emerald-950/30 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-full bg-emerald-600 text-white font-bold text-lg">
                  ✓
                </div>
                <div>
                  <h2 className="font-archivo text-base font-bold text-emerald-950 dark:text-emerald-200">
                    Deal Accepted &amp; Confirmed!
                  </h2>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300">
                    Booking created directly in <strong>My Orders</strong>. Escrow payment ready.
                  </p>
                </div>
              </div>

              {/* Final Agreed Terms */}
              <div className="mt-4 rounded-xl border border-emerald-200 bg-white/90 p-4 dark:border-emerald-900/60 dark:bg-[#121f17] text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-steel-100 dark:border-steel-800">
                  <span className="text-steel-500">Agreed Unit Rate</span>
                  <span className="font-bold text-[#144a2b] dark:text-emerald-400 text-sm">
                    ₹{latestPrice.toLocaleString("en-IN")}/{unitRateLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between py-2 border-b border-steel-100 dark:border-steel-800">
                  <span className="text-steel-500">Allocated Quantity</span>
                  <span className="font-semibold text-ink-900 dark:text-white">
                    {latestQty} {unit}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2">
                  <span className="font-bold text-ink-900 dark:text-white">Total Deal Value</span>
                  <span className="font-bold text-[#144a2b] dark:text-emerald-400 text-base">
                    ₹{latestTotal.toLocaleString("en-IN")}
                  </span>
                </div>
              </div>

              {/* Action: Proceed to Escrow Payment */}
              <div className="mt-4 flex flex-col gap-2">
                {booking?.id ? (
                  <Link
                    to={`/app/orders/${encodeURIComponent(booking.id)}`}
                    className="w-full flex items-center justify-center rounded-xl bg-[#144a2b] py-3 text-xs font-bold text-white shadow-sm hover:bg-[#1f683e] transition"
                  >
                    View Confirmed Order &amp; Escrow →
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigate("/app/orders")}
                    className="w-full flex items-center justify-center rounded-xl bg-[#144a2b] py-3 text-xs font-bold text-white shadow-sm hover:bg-[#1f683e] transition"
                  >
                    Go to Orders &amp; Logistics →
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-steel-200 bg-white p-5 dark:border-steel-800 dark:bg-[#121f17] shadow-sm">
              <h3 className="font-archivo text-xs font-bold text-ink-900 dark:text-white uppercase tracking-wider">
                Material Specifications
              </h3>

              <div className="mt-4 space-y-3 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-steel-100 dark:border-steel-800">
                  <span className="text-steel-500">Material Type</span>
                  <span className="font-semibold text-ink-900 dark:text-white capitalize">
                    {material.type}
                  </span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-steel-100 dark:border-steel-800">
                  <span className="text-steel-500">Available Stock</span>
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {material.quantityT} {unit}
                  </span>
                </div>
                <div className="flex items-center justify-between pb-2 border-b border-steel-100 dark:border-steel-800">
                  <span className="text-steel-500">Location</span>
                  <span className="font-semibold text-ink-900 dark:text-white">
                    {project?.location || "Delhi NCR"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-steel-500">Protection</span>
                  <span className="font-bold text-emerald-700 dark:text-emerald-400">
                    ✓ 100% Escrow Guard
                  </span>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-steel-100 dark:border-steel-800">
                <Link
                  to={`/app/receiver/providers/${encodeURIComponent(material.id)}`}
                  className="w-full flex items-center justify-center rounded-xl border border-steel-300 py-2.5 text-xs font-semibold text-steel-700 hover:bg-steel-50 dark:border-steel-700 dark:text-steel-300 dark:hover:bg-steel-800/40"
                >
                  View Material Passport Details →
                </Link>
              </div>
            </div>
          )}

          {/* Escrow Guarantee Policy */}
          <div className="rounded-2xl border border-emerald-300/40 bg-[#f0f7f2] p-4 text-xs text-[#164e2a] dark:bg-[#13281b] dark:border-emerald-800/60 dark:text-emerald-300">
            <div className="flex items-center gap-2 font-bold text-xs">
              <span>🛡️</span>
              <span>100% Escrow Protected Transaction</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#1a5d33] dark:text-emerald-400">
              Structured negotiation eliminates off-platform risks. Funds are held in tripartite escrow until material arrives and passes physical digital gate-in inspection.
            </p>
          </div>

          {/* Notifications & System Messages */}
          {error && (
            <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-300">
              {notice}
            </div>
          )}
        </aside>
      </div>

      {/* Structured Price-Only Counter-Offer Modal */}
      {showCounterModal && (
        <Modal
          isOpen={showCounterModal}
          onClose={() => setShowCounterModal(false)}
          className="max-w-md p-6"
        >
          <div className="flex items-center justify-between pb-3 border-b border-steel-100 dark:border-steel-800">
            <div>
              <h3 className="font-archivo text-lg font-bold text-ink-900 dark:text-white">
                Propose Counter-Offer (Round {currentRound + 1} of 5)
              </h3>
              <p className="text-xs text-steel-500 dark:text-steel-400">
                Quantity and delivery destination are locked. Propose your revised rate.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCounterModal(false)}
              className="rounded-lg p-1 text-steel-400 hover:bg-steel-100 dark:hover:bg-steel-800"
            >
              ✕
            </button>
          </div>

          <form onSubmit={handleCounterSubmit} className="mt-4 space-y-4 text-xs">
            {/* Locked Terms Display */}
            <div className="rounded-xl bg-steel-50 p-3 dark:bg-steel-900/40 grid grid-cols-2 gap-2 text-steel-600 dark:text-steel-300">
              <div>
                <span className="text-[10px] uppercase font-bold text-steel-400">Locked Quantity</span>
                <p className="font-bold text-ink-900 dark:text-white text-xs">{latestQty} {unit}</p>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-steel-400">Target Delivery</span>
                <p className="font-bold text-ink-900 dark:text-white text-xs">{current?.deliveryDate || "As scheduled"}</p>
              </div>
            </div>

            {/* Proposed Price input */}
            <div>
              <label className="block font-semibold text-steel-700 dark:text-gray-300 mb-1">
                Your Counter Price (₹ / {unitRateLabel})
              </label>
              <input
                type="number"
                min="1"
                step="50"
                required
                value={counterPrice}
                onChange={(e) => setCounterPrice(e.target.value)}
                placeholder="e.g. 41000"
                className="w-full rounded-xl border border-emerald-400 bg-white px-3.5 py-2.5 text-ink-900 font-bold dark:border-emerald-600 dark:bg-[#121f17] dark:text-white text-sm"
              />
            </div>

            {/* Total Amount Preview */}
            <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                  New Total Lot Value
                </span>
                <span className="text-base font-bold text-ink-900 dark:text-white">
                  ₹{((latestQty || 0) * (Number(counterPrice) || 0)).toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-steel-100 dark:border-steel-800">
              <button
                type="button"
                onClick={() => setShowCounterModal(false)}
                className="rounded-xl border border-steel-300 px-4 py-2 text-xs font-semibold text-steel-700 hover:bg-steel-50 dark:border-steel-700 dark:text-gray-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-[#164b2d] px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#22633e] disabled:opacity-50 transition"
              >
                {busy ? "Submitting…" : `Propose Round ${currentRound + 1} of 5`}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  );
}
