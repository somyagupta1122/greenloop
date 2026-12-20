import PageMeta from "@/components/common/PageMeta";
import { api } from "@/lib/api";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import type { MaterialPassport } from "@shared/domain/types";
import type { AuctionView } from "@/types/auctions";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";

const asLocalInput = (date: Date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

export default function Auctions() {
  const { t } = useTranslation();
  const { dataset } = useGreenLoopStore();
  const [params, setParams] = useSearchParams();
  const preselected = params.get('material') ?? '';

  const materials: MaterialPassport[] = dataset.materials;
  const [auctions, setAuctions] = useState<AuctionView[]>([]);
  const [showForm, setShowForm] = useState(Boolean(preselected));
  const [edit, setEdit] = useState<AuctionView>();
  const [materialId, setMaterialId] = useState(preselected);
  const [quantity, setQuantity] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [increment, setIncrement] = useState('100');
  const [reserve, setReserve] = useState('');
  const [requireFee, setRequireFee] = useState(false);
  const [feeAmount, setFeeAmount] = useState('49');
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Active hosting attempt for payment modal / wizard
  const [hostingAuction, setHostingAuction] = useState<AuctionView>();
  const [hostingAttempt, setHostingAttempt] = useState<{
    id: string;
    productType: string;
    targetId?: string;
    amountMinor: number;
    status: string;
    providerReference?: string;
    qrPayload?: string;
  }>();

  const refresh = useCallback(async () => {
    const value = await api<{ auctions: AuctionView[] }>('/auctions');
    setAuctions(value.auctions);
    // If tracking a hosting auction, update it
    if (hostingAuction) {
      const updated = value.auctions.find(a => a.id === hostingAuction.id);
      if (updated) setHostingAuction(updated);
    }
  }, [hostingAuction]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      refresh().catch(cause => setError(cause.message));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  // Polling for pending auctions
  useEffect(() => {
    if (!auctions.some(item => item.hostingPaymentStatus === 'pending') && hostingAttempt?.status !== 'pending') return;
    const timer = window.setInterval(() => {
      void refresh();
      if (hostingAttempt?.id) {
        void api<{ attempts: (typeof hostingAttempt)[] }>('/monetization/me').then(result => {
          const current = result.attempts.find(item => item.id === hostingAttempt.id);
          if (current) setHostingAttempt(current);
        }).catch(() => undefined);
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [auctions, hostingAttempt, refresh]);

  // Calculate uncommitted available quantity for a material
  const getMaterialLedger = useCallback((matId: string, excludeAuctionId?: string) => {
    const mat = materials.find(m => m.id === matId);
    if (!mat) return { totalT: 0, committedT: 0, reservedT: 0, availableT: 0 };
    const committedT = dataset.bookings
      .filter(b => b.materialId === mat.id && b.status !== 'cancelled')
      .reduce((sum, b) => sum + b.tonnesT, 0);
    const reservedT = auctions
      .filter(a => a.materialId === mat.id && a.id !== excludeAuctionId && ['draft', 'scheduled', 'open'].includes(a.status))
      .reduce((sum, a) => sum + a.quantityT, 0);
    const availableT = Math.max(0, Math.round((mat.quantityT - committedT - reservedT) * 100) / 100);
    return {
      totalT: mat.quantityT,
      committedT: Math.round(committedT * 100) / 100,
      reservedT: Math.round(reservedT * 100) / 100,
      availableT,
    };
  }, [dataset.bookings, auctions, materials]);

  const selectedLedger = materialId ? getMaterialLedger(materialId, edit?.id) : null;
  const activeExistingAuction = materialId && !edit ? auctions.find(a => a.materialId === materialId && ['draft', 'scheduled', 'open'].includes(a.status)) : null;

  const reset = () => {
    setEdit(undefined);
    setQuantity('');
    setReserve('');
    setIncrement('100');
    setRequireFee(false);
    setFeeAmount('49');
    setStartsAt(asLocalInput(new Date(Date.now() + 5 * 60000)));
    setEndsAt(asLocalInput(new Date(Date.now() + 24 * 60 * 60000)));
    setShowForm(false);
    setParams({});
  };

  const openCreate = () => {
    setEdit(undefined);
    setQuantity('');
    setStartsAt(asLocalInput(new Date(Date.now() + 5 * 60000)));
    setEndsAt(asLocalInput(new Date(Date.now() + 24 * 60 * 60000)));
    setIncrement('100');
    setReserve('');
    setRequireFee(false);
    setFeeAmount('49');
    setError('');
    setSuccessMsg('');
    setShowForm(true);
  };

  const startEdit = async (item: AuctionView) => {
    try {
      const result = await api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(item.id)}`);
      setEdit(result.auction);
      setMaterialId(result.auction.materialId);
      setQuantity(String(result.auction.quantityT));
      setStartsAt(asLocalInput(new Date(result.auction.startsAt)));
      setEndsAt(asLocalInput(new Date(result.auction.endsAt)));
      setIncrement(String(result.auction.minimumIncrement));
      setReserve(result.auction.reservePrice === undefined ? '' : String(result.auction.reservePrice));
      setRequireFee(Boolean(result.auction.participationFee && result.auction.participationFee > 0));
      setFeeAmount(String(result.auction.participationFee || 49));
      setShowForm(true);
      setError('');
      setSuccessMsg('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auctions.error'));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSuccessMsg('');

    if (selectedLedger && Number(quantity) > selectedLedger.availableT) {
      setError(`Auction quantity (${quantity} t) exceeds uncommitted available material (${selectedLedger.availableT} t).`);
      return;
    }

    const startDate = new Date(startsAt);
    const endDate = new Date(endsAt);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      setError('Please enter valid start and end dates.');
      return;
    }

    if (endDate.getTime() <= Date.now()) {
      setError('Auction end time must be in the future.');
      return;
    }

    if (endDate.getTime() <= startDate.getTime()) {
      setError('Auction end time must be later than the start time.');
      return;
    }

    setBusy(true);
    try {
      const now = Date.now();
      const body = {
        materialId,
        quantityT: Number(quantity),
        startsAt: startDate.getTime() < now ? new Date(now).toISOString() : startDate.toISOString(),
        endsAt: endDate.toISOString(),
        minimumIncrement: Number(increment),
        reservePrice: reserve === '' ? null : Number(reserve),
        participationFee: requireFee ? Number(feeAmount) : 0,
        autoPublish: false,
      };

      if (edit) {
        await api(`/auctions/${encodeURIComponent(edit.id)}`, 'PATCH', body);
        setSuccessMsg(t('auctions.updated', { defaultValue: 'Auction terms updated successfully.' }));
        reset();
      } else {
        const result = await api<{
          auction: AuctionView;
          paymentAttempt: {
            id: string;
            productType: string;
            targetId?: string;
            amountMinor: number;
            status: string;
            providerReference?: string;
            qrPayload?: string;
          };
        }>('/auctions', 'POST', body);

        setHostingAuction(result.auction);
        setHostingAttempt(result.paymentAttempt);
        setSuccessMsg(t('monetization.auctionCreatedUnpublished', {
          defaultValue: 'Auction created! Complete the ₹199 hosting fee payment and click "Host Auction" to publish it.'
        }));
        setShowForm(false);
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auctions.error'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (item: AuctionView) => {
    setBusy(true);
    setError('');
    try {
      await api(`/auctions/${encodeURIComponent(item.id)}`, 'DELETE');
      if (hostingAuction?.id === item.id) {
        setHostingAuction(undefined);
        setHostingAttempt(undefined);
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auctions.error'));
    } finally {
      setBusy(false);
    }
  };

  // Publish auction once payment is verified
  const hostAuction = async (auctionId: string) => {
    setBusy(true);
    setError('');
    try {
      const result = await api<{ ok: boolean; auction: AuctionView }>(`/auctions/${encodeURIComponent(auctionId)}/publish`, 'POST', {});
      setSuccessMsg(t('auctions.publishedSuccess', { defaultValue: '🎉 Auction successfully published and live!' }));
      if (hostingAuction?.id === auctionId) {
        setHostingAuction(result.auction);
        setHostingAttempt(undefined);
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auctions.publishError', { defaultValue: 'Could not publish auction.' }));
    } finally {
      setBusy(false);
    }
  };

  // Demo payment test approval
  const approveDemoPayment = async (reference: string) => {
    setBusy(true);
    setError('');
    try {
      await api(`/payments/session/${encodeURIComponent(reference)}/approve`, 'POST', {});
      if (hostingAttempt) {
        setHostingAttempt({ ...hostingAttempt, status: 'paid' });
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not approve payment session.');
    } finally {
      setBusy(false);
    }
  };

  // Demo payment test cancellation
  const cancelDemoPayment = async (reference: string) => {
    setBusy(true);
    setError('');
    try {
      await api(`/payments/session/${encodeURIComponent(reference)}/cancel`, 'POST', {});
      if (hostingAttempt) {
        setHostingAttempt({ ...hostingAttempt, status: 'failed' });
      }
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not cancel payment session.');
    } finally {
      setBusy(false);
    }
  };

  // Retry hosting payment
  const retryHostingPayment = async (auctionId: string) => {
    setBusy(true);
    setError('');
    try {
      const result = await api<{
        attempt: {
          id: string;
          amountMinor: number;
          status: string;
          providerReference?: string;
          qrPayload?: string;
        };
      }>(`/auctions/${encodeURIComponent(auctionId)}/hosting-payment`, 'POST', {});
      setHostingAttempt({
        id: result.attempt.id,
        productType: 'auction_hosting',
        targetId: auctionId,
        amountMinor: result.attempt.amountMinor,
        status: result.attempt.status,
        providerReference: result.attempt.providerReference,
        qrPayload: result.attempt.qrPayload,
      });
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auctions.error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-app space-y-6 px-4 py-8 sm:px-6 xl:px-section">
      <PageMeta
        title={`${t('auctions.management')} | GreenLoop`}
        description={t('auctions.managementDescription')}
      />

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow-label text-steel-500">{t('auctions.providerWorkspace')}</p>
          <h1 className="mt-1 font-archivo text-3xl font-bold">{t('auctions.management')}</h1>
          <p className="mt-1 text-sm text-steel-600 dark:text-steel-300">
            {t('auctions.managementDescription')}
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            to="/app/materials"
            className="rounded-lg border border-steel-300 px-4 py-2.5 text-sm font-semibold hover:bg-steel-50 dark:border-steel-700 dark:hover:bg-steel-800"
          >
            {t('auctions.materials')}
          </Link>
          <button
            type="button"
            onClick={openCreate}
            className="rounded-lg bg-ink-900 px-4 py-2.5 text-sm font-semibold text-white shadow hover:bg-ink-800 dark:bg-loop-700 dark:hover:bg-loop-600"
          >
            {t('auctions.create')}
          </button>
        </div>
      </header>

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

      {/* Active Hosting Fee & Publish Wizard Banner */}
      {hostingAuction && hostingAuction.isPublished === false && (
        <section className={`rounded-xl border p-5 shadow-sm transition ${
          hostingAuction.hostingPaymentStatus === 'paid'
            ? 'border-emerald-400 bg-emerald-50/70 dark:border-emerald-800 dark:bg-emerald-950/30'
            : hostingAuction.hostingPaymentStatus === 'failed'
            ? 'border-error-300 bg-error-50/70 dark:border-error-800 dark:bg-error-950/30'
            : 'border-amber-300 bg-amber-50/80 dark:border-amber-800 dark:bg-amber-950/40'
        }`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider ${
                hostingAuction.hostingPaymentStatus === 'paid'
                  ? 'bg-emerald-200 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-200'
                  : hostingAuction.hostingPaymentStatus === 'failed'
                  ? 'bg-error-200 text-error-900 dark:bg-error-900 dark:text-error-200'
                  : 'bg-amber-200 text-amber-900 dark:bg-amber-900 dark:text-amber-200'
              }`}>
                {hostingAuction.hostingPaymentStatus === 'paid' ? '● Payment Verified · Unpublished' : 'Hosting Fee Pending (₹199)'}
              </span>
              <h2 className="mt-2 font-archivo text-xl font-bold">
                {t('monetization.auctionHostingFee')} — {hostingAuction.material?.type} ({hostingAuction.quantityT} t)
              </h2>
              <p className="mt-1 text-sm text-steel-700 dark:text-steel-300">
                {hostingAuction.hostingPaymentStatus === 'paid'
                  ? 'Hosting fee has been verified by the backend. You can now publish your auction to make it live for bidding.'
                  : 'Your auction is created but kept UNPUBLISHED until the ₹199 hosting fee is verified by the backend.'}
              </p>
            </div>

            {/* Hosting Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              {hostingAuction.hostingPaymentStatus === 'paid' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void hostAuction(hostingAuction.id)}
                  className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white shadow-md hover:bg-emerald-800 disabled:opacity-50"
                >
                  {busy ? 'Publishing…' : 'Host Auction (Publish)'}
                </button>
              ) : hostingAuction.hostingPaymentStatus === 'failed' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void retryHostingPayment(hostingAuction.id)}
                  className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  {t('monetization.retryHosting')}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  {(hostingAttempt?.providerReference || hostingAuction.hostingFeeStatus) && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void approveDemoPayment(hostingAttempt?.providerReference || hostingAuction.hostingFeeStatus || '')}
                        className="rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow hover:bg-emerald-800 disabled:opacity-50"
                      >
                        Approve Payment (Demo)
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void cancelDemoPayment(hostingAttempt?.providerReference || hostingAuction.hostingFeeStatus || '')}
                        className="rounded-lg border border-error-300 bg-white px-3 py-2 text-xs font-semibold text-error-700 hover:bg-error-50 dark:bg-steel-900 disabled:opacity-50"
                      >
                        Cancel Payment
                      </button>
                    </>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => setHostingAuction(undefined)}
                className="rounded-lg border border-steel-300 px-3 py-2 text-xs font-semibold text-steel-700 dark:border-steel-700 dark:text-steel-300"
              >
                Dismiss
              </button>
            </div>
          </div>

          {hostingAuction.hostingPaymentStatus !== 'paid' && (
            <div className="mt-4 rounded-lg bg-white/80 p-3 text-xs dark:bg-steel-900/60">
              <p className="font-semibold text-steel-700 dark:text-steel-300">
                Payment Reference: {hostingAttempt?.providerReference || 'Pending verification'} · Amount: ₹199
              </p>
              {hostingAttempt?.qrPayload && (
                <code className="mt-1 block break-all font-mono text-[11px] text-steel-600 dark:text-steel-400">
                  {hostingAttempt.qrPayload}
                </code>
              )}
            </div>
          )}
        </section>
      )}

      {/* Auction Create / Edit Form */}
      {(showForm || edit) && (
        <form
          onSubmit={submit}
          className="grid gap-4 rounded-xl border border-steel-200 bg-white p-5 shadow-sm dark:border-steel-800 dark:bg-steel-900 sm:grid-cols-2 xl:grid-cols-3"
        >
          <div className="sm:col-span-2 xl:col-span-3">
            <h2 className="font-archivo text-xl font-bold">
              {edit ? t('auctions.edit') : t('auctions.create')}
            </h2>
            <p className="mt-0.5 text-xs text-steel-500">
              {edit
                ? 'Update auction terms before the first bid is placed.'
                : 'Configure material, terms, and hosting details. Quantity is strictly verified against uncommitted inventory.'}
            </p>
          </div>

          {/* Material Select */}
          <div className="sm:col-span-2 xl:col-span-3">
            <label className="text-sm font-semibold text-steel-700 dark:text-steel-200">
              {t('auctions.material')}
              <select
                required
                disabled={Boolean(edit)}
                value={materialId}
                onChange={event => setMaterialId(event.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-steel-300 bg-white px-3 font-medium text-ink-900 dark:border-steel-700 dark:bg-steel-950 dark:text-white"
              >
                <option value="">{t('auctions.chooseMaterial')}</option>
                {materials.map(item => {
                  const ledger = getMaterialLedger(item.id, edit?.id);
                  return (
                    <option value={item.id} key={item.id}>
                      {item.type} · Available: {ledger.availableT} t (Total: {item.quantityT} t) · ID: {item.id}
                    </option>
                  );
                })}
              </select>
            </label>

            {/* Inventory Ledger Badge */}
            {selectedLedger && (
              <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg bg-steel-50 p-2.5 text-xs text-steel-600 dark:bg-steel-800/60 dark:text-steel-300">
                <span>Total: <strong>{selectedLedger.totalT} t</strong></span>
                <span>Committed: <strong>{selectedLedger.committedT} t</strong></span>
                <span>In Auctions: <strong>{selectedLedger.reservedT} t</strong></span>
                <span className="font-bold text-loop-800 dark:text-loop-300">
                  Available Uncommitted: {selectedLedger.availableT} t
                </span>
                {selectedLedger.availableT <= 0 && (
                  <span className="text-error-600 font-semibold">
                    (No inventory currently available for new auctions)
                  </span>
                )}
              </div>
            )}

            {activeExistingAuction && (
              <p className="mt-1.5 text-xs text-error-600 font-semibold">
                ⚠️ An active auction already exists for this material ({activeExistingAuction.quantityT} t, status: {activeExistingAuction.status}).
              </p>
            )}
          </div>

          {/* Quantity */}
          <label className="text-sm font-semibold text-steel-700 dark:text-steel-200">
            {t('auctions.quantity')} (tonnes)
            <input
              type="number"
              min="0.01"
              max={selectedLedger?.availableT ? String(selectedLedger.availableT) : undefined}
              step="0.01"
              required
              value={quantity}
              onChange={event => setQuantity(event.target.value)}
              placeholder="e.g. 5.00"
              className="mt-1 min-h-11 w-full rounded-lg border border-steel-300 bg-transparent px-3 text-ink-900 dark:border-steel-700 dark:text-white"
            />
            {selectedLedger && Number(quantity) > selectedLedger.availableT && (
              <span className="mt-1 block text-xs text-error-600 font-semibold">
                Quantity exceeds available uncommitted material ({selectedLedger.availableT} t).
              </span>
            )}
          </label>

          {/* Starts At */}
          <label className="text-sm font-semibold text-steel-700 dark:text-steel-200">
            {t('auctions.startsAt')}
            <input
              type="datetime-local"
              required
              value={startsAt}
              onChange={event => setStartsAt(event.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-steel-300 bg-transparent px-3 text-ink-900 dark:border-steel-700 dark:text-white"
            />
          </label>

          {/* Ends At */}
          <label className="text-sm font-semibold text-steel-700 dark:text-steel-200">
            {t('auctions.endsAt')}
            <input
              type="datetime-local"
              required
              value={endsAt}
              onChange={event => setEndsAt(event.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-steel-300 bg-transparent px-3 text-ink-900 dark:border-steel-700 dark:text-white"
            />
          </label>

          {/* Minimum Increment */}
          <label className="text-sm font-semibold text-steel-700 dark:text-steel-200">
            {t('auctions.increment')} (₹)
            <input
              type="number"
              min="1"
              step="1"
              required
              value={increment}
              onChange={event => setIncrement(event.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-steel-300 bg-transparent px-3 text-ink-900 dark:border-steel-700 dark:text-white"
            />
          </label>

          {/* Reserve Price (Optional) */}
          <label className="text-sm font-semibold text-steel-700 dark:text-steel-200">
            {t('auctions.reserveOptional')} (₹)
            <input
              type="number"
              min="1"
              step="1"
              value={reserve}
              onChange={event => setReserve(event.target.value)}
              placeholder="Leave blank for no reserve"
              className="mt-1 min-h-11 w-full rounded-lg border border-steel-300 bg-transparent px-3 text-ink-900 dark:border-steel-700 dark:text-white"
            />
          </label>

          {/* Participation Fee Configuration */}
          {!edit && (
            <div className="rounded-lg border border-steel-200 bg-steel-50 p-3 sm:col-span-2 xl:col-span-3 dark:border-steel-800 dark:bg-steel-950/60">
              <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireFee}
                  onChange={e => setRequireFee(e.target.checked)}
                  className="size-4 rounded text-loop-700 focus:ring-loop-500"
                />
                Require Bidder Participation Fee?
              </label>
              <p className="mt-1 text-xs text-steel-500">
                {requireFee
                  ? 'Bidders must pay this one-time fee to register for this auction. If left unchecked, participation is free.'
                  : 'Participation is currently free (₹0). Bidders will register with a simple confirmation.'}
              </p>
              {requireFee && (
                <div className="mt-2 max-w-xs">
                  <label className="text-xs font-semibold text-steel-700 dark:text-steel-300">
                    Participation Fee Amount (₹)
                    <input
                      type="number"
                      min="1"
                      step="1"
                      required
                      value={feeAmount}
                      onChange={e => setFeeAmount(e.target.value)}
                      className="mt-1 min-h-9 w-full rounded border border-steel-300 bg-white px-3 text-xs text-ink-900 dark:border-steel-700 dark:bg-steel-900 dark:text-white"
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Actions */}
          <div className="flex gap-2 sm:col-span-2 xl:col-span-3">
            <button
              disabled={
                busy ||
                !materialId ||
                !quantity ||
                Number(quantity) <= 0 ||
                (selectedLedger !== null && Number(quantity) > selectedLedger.availableT)
              }
              className="rounded-lg bg-loop-800 px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-loop-900 disabled:opacity-50 dark:bg-loop-700"
            >
              {busy ? t('auctions.saving') : edit ? t('auctions.save') : 'Save & Proceed to Hosting (₹199)'}
            </button>
            <button
              type="button"
              onClick={reset}
              className="rounded-lg border border-steel-300 px-4 py-2.5 text-sm font-semibold dark:border-steel-700"
            >
              {t('auctions.close')}
            </button>
          </div>
        </form>
      )}

      {/* Auction List */}
      <div className="grid gap-3">
        {auctions.map(item => (
          <AuctionManageCard
            key={item.id}
            item={item}
            onEdit={() => void startEdit(item)}
            onCancel={() => void cancel(item)}
            onHost={() => void hostAuction(item.id)}
            onApprovePayment={approveDemoPayment}
            onCancelPayment={cancelDemoPayment}
            onRetryPayment={retryHostingPayment}
            busy={busy}
          />
        ))}
      </div>

      {!auctions.length && (
        <p className="rounded-xl border border-dashed border-steel-300 p-8 text-center text-sm text-steel-500 dark:border-steel-700">
          {t('auctions.noProviderAuctions')}
        </p>
      )}
    </main>
  );
}

function AuctionManageCard({
  item,
  onEdit,
  onCancel,
  onHost,
  onApprovePayment,
  onCancelPayment,
  onRetryPayment,
  busy,
}: {
  item: AuctionView;
  onEdit: () => void;
  onCancel: () => void;
  onHost: () => void;
  onApprovePayment: (ref: string) => Promise<void>;
  onCancelPayment: (ref: string) => Promise<void>;
  onRetryPayment: (id: string) => Promise<void>;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [detail, setDetail] = useState<AuctionView>();
  const [attempt, setAttempt] = useState<{
    id: string;
    amountMinor: number;
    status: string;
    providerReference?: string;
    qrPayload?: string;
  }>();
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await api<{ auction: AuctionView }>(`/auctions/${encodeURIComponent(item.id)}`);
      setDetail(result.auction);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('auctions.error'));
    }
  }, [item.id, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (item.hostingPaymentStatus === 'paid') return;
    void api<{ attempts: { id: string; targetId?: string; productType: string; status: string; providerReference?: string; qrPayload?: string }[] }>('/monetization/me')
      .then(res => {
        const found = res.attempts.find(a => a.productType === 'auction_hosting' && a.targetId === item.id);
        if (found) {
          setAttempt({
            id: found.id,
            amountMinor: 19900,
            status: found.status,
            providerReference: found.providerReference,
            qrPayload: found.qrPayload,
          });
        }
      })
      .catch(() => undefined);
  }, [item.id, item.hostingPaymentStatus]);

  const handleRetry = async () => {
    await onRetryPayment(item.id);
    void load();
  };

  const bids = detail?.bids ?? [];
  const editable =
    (item.status === 'scheduled' || item.status === 'open') &&
    detail !== undefined &&
    bids.length === 0;

  const isPublished = item.isPublished !== false;
  const hostingStatus = item.hostingPaymentStatus ?? 'paid';

  return (
    <article className="rounded-xl border border-steel-200 bg-white p-5 shadow-sm dark:border-steel-800 dark:bg-steel-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <p className="font-archivo text-lg font-bold">
              {item.material?.type ?? item.materialId} · {item.quantityT} t
            </p>
            {isPublished ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                ● Published
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                ○ Unpublished
              </span>
            )}
            <span className="rounded-full bg-steel-100 px-2.5 py-0.5 text-xs font-medium text-steel-700 dark:bg-steel-800 dark:text-steel-300">
              {t('monetization.auctionStatus.' + item.status, { defaultValue: item.status })}
            </span>
          </div>

          <p className="mt-1 text-sm text-steel-500">
            {t('monetization.feeStatus')}:{' '}
            <strong className="capitalize">
              {t('monetization.auctionStatus.' + hostingStatus, { defaultValue: hostingStatus })}
            </strong>{' '}
            · {t('auctions.ends', { time: new Date(item.endsAt).toLocaleString() })} ·{' '}
            {t('auctions.highest')}{' '}
            {item.highestBidMinor
              ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
                  item.highestBidMinor / 100
                )
              : '—'}
            {item.participationFee && item.participationFee > 0 ? (
              <span className="ms-2">· Entry Fee: ₹{item.participationFee}</span>
            ) : (
              <span className="ms-2">· Free Entry</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {/* Host Auction button if payment is verified but unpublished */}
          {!isPublished && hostingStatus === 'paid' && (
            <button
              type="button"
              disabled={busy}
              onClick={onHost}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white shadow hover:bg-emerald-800 disabled:opacity-50"
            >
              Host Auction
            </button>
          )}

          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-steel-300 px-3 py-2 text-sm hover:bg-steel-50 dark:border-steel-700 dark:hover:bg-steel-800"
          >
            {t('auctions.details')}
          </button>

          {editable && (
            <>
              <button
                type="button"
                onClick={onEdit}
                className="rounded-lg border border-steel-300 px-3 py-2 text-sm hover:bg-steel-50 dark:border-steel-700 dark:hover:bg-steel-800"
              >
                {t('auctions.edit')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="rounded-lg border border-error-300 px-3 py-2 text-sm text-error-700 hover:bg-error-50 dark:border-error-800 dark:text-error-400 disabled:opacity-50"
              >
                {t('auctions.cancel')}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Unpublished Payment / Action Banner */}
      {!isPublished && (
        <div className={`mt-3 rounded-lg p-3 text-sm ${
          hostingStatus === 'paid'
            ? 'bg-emerald-50 text-emerald-900 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800'
            : hostingStatus === 'failed'
            ? 'bg-error-50 text-error-900 border border-error-200 dark:bg-error-950/40 dark:text-error-200 dark:border-error-800'
            : 'bg-amber-50 text-amber-900 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-800'
        }`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold">
                {hostingStatus === 'paid'
                  ? '✓ Hosting fee verified (₹199 paid). Click "Host Auction" to publish!'
                  : hostingStatus === 'failed'
                  ? 'Hosting fee payment failed or cancelled.'
                  : 'Hosting fee payment pending (₹199). Auction is unpublished until verified.'}
              </p>
              {attempt?.qrPayload && (
                <code className="mt-1 block break-all font-mono text-xs opacity-80">
                  {attempt.qrPayload}
                </code>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hostingStatus === 'pending' && (
                <>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onApprovePayment(attempt?.providerReference || item.hostingFeeStatus || '')}
                    className="rounded-md bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Approve (Demo)
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onCancelPayment(attempt?.providerReference || item.hostingFeeStatus || '')}
                    className="rounded-md border border-error-400 bg-white px-3 py-1 text-xs font-semibold text-error-700 hover:bg-error-50 dark:bg-steel-900 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </>
              )}

              {hostingStatus === 'failed' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetry()}
                  className="rounded-md bg-amber-700 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  Retry Payment (₹199)
                </button>
              )}

              {hostingStatus === 'paid' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onHost}
                  className="rounded-md bg-emerald-700 px-3.5 py-1 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  Host Auction
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {error && <p role="alert" className="mt-2 text-sm text-error-700">{error}</p>}

      {detail && (
        <div className="mt-3 border-t border-steel-200 pt-3 dark:border-steel-800">
          <dl className="grid gap-2 text-xs text-steel-600 dark:text-steel-300 sm:grid-cols-2">
            <div>
              <dt className="text-steel-500">{t('auctions.startsAt')}</dt>
              <dd className="font-semibold">{new Date(detail.startsAt).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-steel-500">{t('auctions.endsAt')}</dt>
              <dd className="font-semibold">{new Date(detail.endsAt).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-steel-500">{t('auctions.increment')}</dt>
              <dd className="font-semibold">₹{detail.minimumIncrement}</dd>
            </div>
            <div>
              <dt className="text-steel-500">{t('auctions.reserve')}</dt>
              <dd className="font-semibold">
                {detail.reservePrice === undefined ? t('auctions.notSet') : `₹${detail.reservePrice}`}
              </dd>
            </div>
          </dl>

          <h3 className="mt-3 text-sm font-semibold">{t('auctions.bidHistory')}</h3>
          {bids.map(bid => (
            <p key={bid.id} className="mt-1 text-sm">
              {bid.bidder} ·{' '}
              {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(
                bid.amountMinor / 100
              )}{' '}
              · {new Date(bid.placedAt).toLocaleString()}
            </p>
          ))}
          {!bids.length && <p className="text-sm text-steel-500">{t('auctions.noBids')}</p>}

          {item.status === 'awarded' && item.negotiationOfferId && (
            <Link
              className="mt-3 inline-block font-semibold text-loop-800 underline dark:text-loop-300"
              to={`/app/negotiations/${encodeURIComponent(item.negotiationOfferId)}?auctionId=${encodeURIComponent(
                item.id
              )}`}
            >
              {t('auctions.viewNegotiation')}
            </Link>
          )}
        </div>
      )}
    </article>
  );
}
