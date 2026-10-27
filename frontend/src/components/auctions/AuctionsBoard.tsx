import { api } from "@/lib/api";
import type { AuctionView } from "@/types/auctions";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";

const money = (minor: number | undefined) =>
  minor === undefined
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2,
      }).format(minor / 100);

const when = (date: string) => new Date(date).toLocaleString();

export default function AuctionsBoard({ providerMode = false }: { providerMode?: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [auctions, setAuctions] = useState<AuctionView[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<AuctionView>();
  const [bid, setBid] = useState("");
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState(0);

  // Participation payment attempt state
  const [feeAttempt, setFeeAttempt] = useState<{
    id?: string;
    amountMinor: number;
    status: string;
    providerReference?: string;
    qrPayload?: string;
  }>();

  const refresh = useCallback(async () => {
    const result = await api<{ auctions: AuctionView[] }>('/auctions');
    setAuctions(result.auctions);
    if (selectedId) {
      const current = result.auctions.find(a => a.id === selectedId);
      if (current && (!detail || current.highestBidMinor !== detail.highestBidMinor || current.status !== detail.status)) {
        void api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(selectedId)}`)
          .then(res => setDetail(res.auction))
          .catch(() => undefined);
      }
    }
  }, [detail, selectedId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refresh().catch(cause => setError(cause.message));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(() => Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Fetch full details whenever selected auction changes
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setError("");
    setSuccessMsg("");
    setFeeAttempt(undefined);

    api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(selectedId)}`)
      .then(result => {
        if (!active) return;
        setDetail(result.auction);
        const nextMin = result.auction.nextBidMinor ? (result.auction.nextBidMinor / 100).toFixed(2) : "";
        setBid(nextMin);
      })
      .catch(cause => {
        if (active) setError(cause.message);
      });

    return () => {
      active = false;
    };
  }, [selectedId]);

  // Polling for participation payment attempt verification
  useEffect(() => {
    if (feeAttempt?.status !== 'pending' || !selectedId) return;
    const timer = window.setInterval(() => {
      void api<{ attempts: { id: string; targetId?: string; productType: string; status: string }[] }>('/monetization/me')
        .then(result => {
          const attempt = result.attempts.find(a => a.productType === 'auction_participation' && a.targetId === selectedId);
          if (attempt) {
            setFeeAttempt(prev => prev ? { ...prev, status: attempt.status } : undefined);
            if (attempt.status === 'paid') {
              // Refresh auction detail to unlock bidding
              void api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(selectedId)}`)
                .then(res => {
                  setDetail(res.auction);
                  setSuccessMsg("✓ Participation payment verified! You can now place bids.");
                });
            }
          }
        })
        .catch(() => undefined);
    }, 2000);

    return () => window.clearInterval(timer);
  }, [feeAttempt?.status, selectedId]);

  // Submit Bid
  const submitBid = async () => {
    if (!selectedId || !bid) return;
    setBusy(true);
    setError("");
    setSuccessMsg("");
    try {
      await api(`/auctions/${encodeURIComponent(selectedId)}/bids`, "POST", { amount: Number(bid) });
      setSuccessMsg("✓ Bid placed successfully!");
      await refresh();
      const result = await api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(selectedId)}`);
      setDetail(result.auction);
      setBid((result.auction.nextBidMinor / 100).toFixed(2));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auctions.error"));
    } finally {
      setBusy(false);
    }
  };

  // Participate in Auction
  const joinAuction = async () => {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    setSuccessMsg("");
    try {
      const result = await api<{
        joined: boolean;
        status?: string;
        requiresFee?: boolean;
        attempt?: {
          id: string;
          amountMinor: number;
          status: string;
          providerReference?: string;
          qrPayload?: string;
        };
      }>(`/auctions/${encodeURIComponent(selectedId)}/join`, "POST", {});

      if (result.joined || result.status === 'paid') {
        setFeeAttempt(undefined);
        setSuccessMsg("✓ Participation confirmed! You are now eligible to bid.");
        const detailResult = await api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(selectedId)}`);
        setDetail(detailResult.auction);
      } else if (result.attempt) {
        setFeeAttempt(result.attempt);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auctions.error"));
    } finally {
      setBusy(false);
    }
  };

  // Demo payment test approval for participation fee
  const approveDemoParticipation = async (reference: string) => {
    setBusy(true);
    setError("");
    try {
      await api(`/payments/session/${encodeURIComponent(reference)}/approve`, 'POST', {});
      setFeeAttempt(prev => prev ? { ...prev, status: 'paid' } : undefined);
      setSuccessMsg("✓ Payment verified! Unlocking auction participation...");
      const detailResult = await api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(selectedId)}`);
      setDetail(detailResult.auction);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not approve demo payment.");
    } finally {
      setBusy(false);
    }
  };

  // Demo payment cancellation
  const cancelDemoParticipation = async (reference: string) => {
    setBusy(true);
    setError("");
    try {
      await api(`/payments/session/${encodeURIComponent(reference)}/cancel`, 'POST', {});
      setFeeAttempt(prev => prev ? { ...prev, status: 'failed' } : undefined);
      setError("Payment was cancelled. You can retry anytime.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not cancel demo payment.");
    } finally {
      setBusy(false);
    }
  };

  const continueNegotiation = async () => {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ offerId: string }>(`/auctions/${encodeURIComponent(selectedId)}/negotiation`, "POST", {});
      navigate(`/app/negotiations/${encodeURIComponent(result.offerId)}?auctionId=${encodeURIComponent(selectedId)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("auctions.error"));
    } finally {
      setBusy(false);
    }
  };

  const isRegistered = detail?.isParticipant || detail?.participationStatus === 'paid';
  const hasConfiguredFee = Boolean(detail?.participationFee && detail.participationFee > 0);

  return (
    <section className="space-y-5">
      {error && (
        <div role="alert" className="rounded-xl border border-error-200 bg-error-50 p-4 text-sm text-error-800 dark:border-error-800 dark:bg-error-950/40 dark:text-error-200">
          <p className="font-semibold">{error}</p>
        </div>
      )}

      {successMsg && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <p className="font-semibold">{successMsg}</p>
        </div>
      )}

      {/* Auction Selection Grid */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {auctions.map(auction => {
          const isSelected = selectedId === auction.id;
          const fee = auction.participationFee;
          return (
            <button
              key={auction.id}
              type="button"
              onClick={() => {
                setSelectedId(auction.id);
                setError("");
              }}
              className={`rounded-xl border p-4 text-start transition hover:border-loop-500 shadow-sm ${
                isSelected
                  ? "border-loop-600 bg-loop-50/70 dark:bg-loop-900/20"
                  : "border-steel-200 bg-white dark:border-steel-800 dark:bg-steel-900"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="font-archivo text-lg text-ink-900 dark:text-white">
                  {auction.material?.type ?? auction.materialId}
                </strong>
                <span className="rounded-full bg-steel-100 px-2.5 py-0.5 text-xs font-semibold text-steel-700 dark:bg-steel-800 dark:text-steel-300">
                  {t("monetization.auctionStatus." + auction.status, { defaultValue: auction.status })}
                </span>
              </div>

              <div className="mt-1 flex items-center justify-between text-xs text-steel-600 dark:text-steel-300">
                <span>{auction.quantityT} t · {auction.provider.name}</span>
                {fee && fee > 0 ? (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    ₹{fee} Entry Fee
                  </span>
                ) : (
                  <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    Free Entry
                  </span>
                )}
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-steel-100 pt-2 text-xs dark:border-steel-800">
                <span className="text-steel-500">
                  {t("auctions.currentBid")}:{" "}
                  <strong className="text-ink-900 dark:text-white font-bold">
                    {money(auction.highestBidMinor)}
                  </strong>
                </span>
                <span className="text-steel-500">
                  {auction.status === "open" && clock > 0 ? (
                    <span className="font-medium text-loop-800 dark:text-loop-300">
                      {Math.max(0, Math.floor((Date.parse(auction.endsAt) - clock) / 3600000))}h{" "}
                      {Math.max(0, Math.floor(((Date.parse(auction.endsAt) - clock) % 3600000) / 60000))}m left
                    </span>
                  ) : (
                    when(auction.endsAt).slice(0, 10)
                  )}
                </span>
              </div>
            </button>
          );
        })}

        {!auctions.length && (
          <p className="rounded-xl border border-dashed border-steel-300 p-8 text-center text-sm text-steel-500 dark:border-steel-700 md:col-span-2 xl:col-span-3">
            {providerMode ? t("auctions.noProviderAuctions") : t("auctions.noAuctions")}
          </p>
        )}
      </div>

      {/* Selected Auction Detail & Participation Flow */}
      {detail && detail.id === selectedId && (
        <article className="grid gap-6 rounded-xl border border-steel-200 bg-white p-5 shadow-sm dark:border-steel-800 dark:bg-steel-900 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] sm:p-6">
          {/* Material & Passport Card */}
          <div className="overflow-hidden rounded-xl border border-steel-200 bg-steel-50 dark:border-steel-800 dark:bg-steel-950/40">
            {detail.material?.images?.[0] ? (
              <img
                src={detail.material.images[0]}
                alt={detail.material.type}
                className="h-48 w-full object-cover"
              />
            ) : (
              <div className="flex h-48 items-center justify-center bg-steel-200 font-archivo text-2xl font-bold text-steel-500 dark:bg-steel-800">
                {detail.material?.type ?? detail.materialId}
              </div>
            )}

            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-archivo text-xl font-bold text-ink-900 dark:text-white">
                  {detail.material?.type ?? detail.materialId}
                </h3>
                <span className="rounded-full bg-steel-200 px-2 py-0.5 text-xs font-semibold text-steel-800 dark:bg-steel-800 dark:text-steel-200">
                  Grade {detail.material?.grade || 'A'}
                </span>
              </div>

              <p className="text-sm text-steel-600 dark:text-steel-300">
                {detail.material?.projectName || 'Verified Recovery'} · {detail.material?.location || detail.provider.location}
              </p>

              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs border-t border-steel-200 pt-2 dark:border-steel-800">
                <div>
                  <dt className="text-steel-500">Available Quantity</dt>
                  <dd className="font-bold text-ink-900 dark:text-white">{detail.quantityT} tonnes</dd>
                </div>
                <div>
                  <dt className="text-steel-500">Condition</dt>
                  <dd className="font-bold capitalize text-ink-900 dark:text-white">{detail.material?.condition || 'Inspected'}</dd>
                </div>
                <div>
                  <dt className="text-steel-500">Provider</dt>
                  <dd className="font-semibold text-ink-900 dark:text-white">{detail.provider.name}</dd>
                </div>
                <div>
                  <dt className="text-steel-500">Participation</dt>
                  <dd className="font-semibold text-loop-700 dark:text-loop-400">
                    {hasConfiguredFee ? `₹${detail.participationFee} Fee` : 'Free Registration'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Auction Details, Terms & Participation Action */}
          <div className="space-y-4">
            <header>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-archivo text-2xl font-bold text-ink-900 dark:text-white">
                  {t("auctions.detailTitle")}
                </h2>
                <span className="rounded-full bg-loop-100 px-3 py-1 text-xs font-bold text-loop-800 dark:bg-loop-900/40 dark:text-loop-200">
                  {t("monetization.auctionStatus." + detail.status, { defaultValue: detail.status })}
                </span>
              </div>

              <dl className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg bg-steel-50 p-3 text-sm dark:bg-steel-800/60">
                <div>
                  <dt className="text-xs text-steel-500">{t("auctions.highest")}</dt>
                  <dd className="font-bold text-ink-900 dark:text-white">{money(detail.highestBidMinor)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel-500">{t("auctions.nextBid")}</dt>
                  <dd className="font-bold text-loop-700 dark:text-loop-300">{money(detail.nextBidMinor)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel-500">{t("auctions.increment")}</dt>
                  <dd className="font-medium">₹{detail.minimumIncrement}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel-500">{t("auctions.reserve")}</dt>
                  <dd className="font-medium">
                    {detail.reserveEnabled
                      ? detail.reserveMet
                        ? t("auctions.met")
                        : t("auctions.notMet")
                      : t("auctions.notSet")}
                  </dd>
                </div>
              </dl>

              <div className="mt-2 flex items-center justify-between text-xs text-steel-500 px-1">
                <span>Starts: {when(detail.startsAt)}</span>
                <span>Deadline: {when(detail.endsAt)}</span>
              </div>
            </header>

            {/* Participation & Bidding Section */}
            {detail.status === "open" && !providerMode && (
              <div className="rounded-xl border border-steel-200 bg-white p-4 shadow-sm dark:border-steel-800 dark:bg-steel-950/60">
                {isRegistered ? (
                  /* User is registered: show active participant badge and bidding input */
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 rounded-lg bg-emerald-50 p-2.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <span>✓</span>
                      <span>{t('auctions.registeredParticipant', { defaultValue: 'Registered Participant — You are eligible to bid' })}</span>
                    </div>

                    <div className="space-y-2">
                      <label htmlFor="auction-bid" className="text-xs font-semibold text-steel-700 dark:text-steel-300">
                        {t("auctions.bidAmount")} (Minimum: {money(detail.nextBidMinor)})
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <input
                          id="auction-bid"
                          type="number"
                          min={(detail.nextBidMinor / 100).toFixed(2)}
                          step="0.01"
                          value={bid}
                          onChange={event => setBid(event.target.value)}
                          className="min-h-11 min-w-0 flex-1 rounded-lg border border-steel-300 bg-white px-3 font-semibold text-ink-900 dark:border-steel-700 dark:bg-steel-900 dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={busy || !bid || Number(bid) * 100 < detail.nextBidMinor}
                          onClick={() => void submitBid()}
                          className="rounded-lg bg-ink-900 px-5 py-2 text-sm font-bold text-white shadow hover:bg-ink-800 disabled:opacity-50 dark:bg-loop-700 dark:hover:bg-loop-600"
                        >
                          {busy ? t("auctions.placing") : t("auctions.placeBid")}
                        </button>
                      </div>

                      {/* Quick bid helpers */}
                      <div className="flex gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setBid(((detail.nextBidMinor + 10000) / 100).toFixed(2))}
                          className="rounded border border-steel-300 px-2.5 py-1 text-steel-700 hover:bg-steel-100 dark:border-steel-700 dark:text-steel-300"
                        >
                          +₹100
                        </button>
                        <button
                          type="button"
                          onClick={() => setBid(((detail.nextBidMinor + 50000) / 100).toFixed(2))}
                          className="rounded border border-steel-300 px-2.5 py-1 text-steel-700 hover:bg-steel-100 dark:border-steel-700 dark:text-steel-300"
                        >
                          +₹500
                        </button>
                        <button
                          type="button"
                          onClick={() => setBid(((detail.nextBidMinor + 100000) / 100).toFixed(2))}
                          className="rounded border border-steel-300 px-2.5 py-1 text-steel-700 hover:bg-steel-100 dark:border-steel-700 dark:text-steel-300"
                        >
                          +₹1,000
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  /* User is NOT yet registered: show participation review & confirmation */
                  <div className="space-y-3">
                    <div className="border-b border-steel-200 pb-2 dark:border-steel-800">
                      <h4 className="font-archivo text-base font-bold text-ink-900 dark:text-white">
                        {t('auctions.participationHeading', { defaultValue: 'Auction Participation & Bidding Agreement' })}
                      </h4>
                      <p className="mt-1 text-xs text-steel-600 dark:text-steel-300 leading-relaxed">
                        Review material specifications and auction terms before participating. Placed bids represent legally binding purchase commitments.
                      </p>
                    </div>

                    {/* Participation Fee & Action Handling */}
                    {hasConfiguredFee ? (
                      /* Paid Participation Workflow */
                      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30 space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                            Required Participation Fee: ₹{detail.participationFee}
                          </p>
                          <span className="rounded bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-900 dark:text-amber-200">
                            One-time fee
                          </span>
                        </div>
                        <p className="text-xs text-steel-700 dark:text-steel-300">
                          This auction requires a participation fee of ₹{detail.participationFee} before bids can be submitted. Complete payment below to participate.
                        </p>

                        {/* Payment Pending Banner */}
                        {feeAttempt?.status === 'pending' && (
                          <div className="rounded border border-amber-400 bg-white p-3 dark:bg-steel-900 text-xs space-y-2">
                            <p className="font-semibold text-amber-900 dark:text-amber-300">
                              Payment Pending · Reference: {feeAttempt.providerReference || 'In Progress'}
                            </p>
                            {feeAttempt.qrPayload && (
                              <code className="block break-all font-mono text-[11px] opacity-80">
                                {feeAttempt.qrPayload}
                              </code>
                            )}
                            <div className="flex flex-wrap gap-2 pt-1">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void approveDemoParticipation(feeAttempt.providerReference || '')}
                                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white shadow hover:bg-emerald-800 disabled:opacity-50"
                              >
                                Approve Payment (Demo)
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void cancelDemoParticipation(feeAttempt.providerReference || '')}
                                className="rounded border border-error-300 bg-white px-3 py-1.5 text-xs font-semibold text-error-700 hover:bg-error-50 dark:bg-steel-800 disabled:opacity-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Action buttons if not pending */}
                        {feeAttempt?.status !== 'pending' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void joinAuction()}
                            className="rounded-lg bg-amber-800 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-amber-900 disabled:opacity-50"
                          >
                            {busy
                              ? 'Processing…'
                              : feeAttempt?.status === 'failed'
                              ? `Retry Participation Payment (₹${detail.participationFee})`
                              : `Participate in Auction (Pay ₹${detail.participationFee})`}
                          </button>
                        )}
                      </div>
                    ) : (
                      /* Free Participation Workflow - Do not invent a fee! */
                      <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 dark:border-emerald-800 dark:bg-emerald-950/30 space-y-3">
                        <div className="flex items-center justify-between">
                          <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                            Participation Fee: Free (₹0)
                          </p>
                          <span className="rounded bg-emerald-200 px-2 py-0.5 text-xs font-semibold text-emerald-900 dark:bg-emerald-900 dark:text-emerald-200">
                            No Fee Required
                          </span>
                        </div>
                        <p className="text-xs text-steel-700 dark:text-steel-300">
                          No participation fee is configured for this auction. Click below to confirm your participation and unlock bidding.
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void joinAuction()}
                          className="rounded-lg bg-loop-800 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-loop-900 disabled:opacity-50 dark:bg-loop-700"
                        >
                          {busy ? 'Registering…' : 'Participate in Auction'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Awarded State Actions */}
            {detail.status === "awarded" && detail.negotiationOfferId && (
              <div className="rounded-xl border border-loop-300 bg-loop-50 p-4 text-sm dark:border-loop-800 dark:bg-loop-950">
                <p className="font-bold text-loop-900 dark:text-loop-200">
                  {detail.winner?.isCurrentUser ? t("auctions.youWon") : t("auctions.winnerNext")}
                </p>
                <p className="mt-1 text-xs text-steel-600 dark:text-steel-300">
                  {t("auctions.completeWithin")}
                </p>
                <button
                  type="button"
                  disabled={busy || (!detail.winner?.isCurrentUser && !providerMode)}
                  onClick={() => void continueNegotiation()}
                  className="mt-3 inline-flex rounded-lg bg-loop-800 px-4 py-2 text-sm font-semibold text-white shadow hover:bg-loop-900 disabled:opacity-50"
                >
                  {t("auctions.continueTerms")}
                </button>
              </div>
            )}

            {detail.status === "awarded" && providerMode && (
              <p className="rounded-lg bg-steel-50 p-3 text-sm text-steel-700 dark:bg-steel-950 dark:text-steel-300">
                {t("auctions.awardedToWinner")}
              </p>
            )}

            {/* Live Bid History */}
            <div>
              <h3 className="font-semibold text-sm text-ink-900 dark:text-white">
                {t("auctions.bidHistory")} ({detail.bids?.length || 0})
              </h3>
              <ol className="mt-2 max-h-52 divide-y divide-steel-200 overflow-auto rounded-lg border border-steel-200 dark:divide-steel-800 dark:border-steel-800">
                {detail.bids?.map(item => (
                  <li key={item.id} className="flex justify-between gap-3 p-2.5 text-xs">
                    <span>
                      {item.bidder}
                      {item.isMine ? ` (${t("auctions.you")})` : ""} · {when(item.placedAt)}
                    </span>
                    <strong className="font-bold text-ink-900 dark:text-white">
                      {money(item.amountMinor)}
                    </strong>
                  </li>
                ))}
              </ol>
              {!detail.bids?.length && (
                <p className="mt-2 text-xs text-steel-500">{t("auctions.noBids")}</p>
              )}
            </div>
          </div>
        </article>
      )}
    </section>
  );
}
