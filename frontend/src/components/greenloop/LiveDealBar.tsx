import { useState } from 'react';
import { calculateDealTerms } from '@shared/domain/processSimplification';

interface LiveDealBarProps {
  currentPrice: number;
  quantityT: number;
  isProvider: boolean;
  onAcceptAndLock: (agreedPrice: number) => Promise<void>;
  onProposeCounter: (newPrice: number) => Promise<void>;
  isLocked?: boolean;
}

export default function LiveDealBar({
  currentPrice,
  quantityT,
  isProvider,
  onAcceptAndLock,
  onProposeCounter,
  isLocked = false,
}: LiveDealBarProps) {
  const [counterPrice, setCounterPrice] = useState<number>(currentPrice);
  const [showCounterInput, setShowCounterInput] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const terms = calculateDealTerms({
    pricePerT: counterPrice,
    quantityT,
    isBuyerPickup: true,
  });

  const handleAdjustPrice = (delta: number) => {
    const next = Math.max(100, counterPrice + delta);
    setCounterPrice(next);
  };

  const handleSendCounter = async () => {
    setIsBusy(true);
    try {
      await onProposeCounter(counterPrice);
      setShowCounterInput(false);
    } finally {
      setIsBusy(false);
    }
  };

  const handleAccept = async () => {
    setIsBusy(true);
    try {
      await onAcceptAndLock(counterPrice);
    } finally {
      setIsBusy(false);
    }
  };

  if (isLocked) {
    return (
      <div className="rounded-2xl border-2 border-emerald-500 bg-gradient-to-r from-emerald-600/10 via-emerald-50/50 to-emerald-600/10 p-3.5 sm:p-4 text-xs dark:bg-emerald-950/20 shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg bg-emerald-600 text-white font-bold text-xs">
              ✓
            </span>
            <div>
              <p className="font-archivo font-bold text-ink-900 dark:text-white">
                DEAL TERMS CONFIRMED: ₹{terms.agreedPricePerT.toLocaleString('en-IN')}/t • {terms.quantityT}t
              </p>
              <p className="text-[11px] text-steel-500 dark:text-steel-400">
                Total: ₹{terms.totalOrderValue.toLocaleString('en-IN')} (HSN {terms.hsnCode}) · Pickup credentials are issued after verified payment.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-full bg-emerald-100 px-3 py-1 font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
              Deal Confirmed
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border-2 border-emerald-600/60 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 p-3.5 sm:p-4 text-white shadow-xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {/* Left: Agreed Terms Summary */}
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-400 border border-emerald-500/30">
              ⚡ LIVE DEAL BAR · {isProvider ? 'Seller' : 'Buyer'}
            </span>
            <span className="text-[11px] text-slate-300 font-medium">
              {terms.deliveryModeLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-archivo text-base sm:text-lg font-bold text-white">
              ₹{counterPrice.toLocaleString('en-IN')}/t
            </span>
            <span className="text-xs text-slate-300">
              • {terms.quantityT} Tonnes
            </span>
            <span className="text-xs font-bold text-emerald-400">
              = Total: ₹{terms.totalOrderValue.toLocaleString('en-IN')}
            </span>
          </div>
          <p className="text-[10px] text-slate-400">
            Pickup credentials and dispatch details are available on the order after payment is verified.
          </p>
        </div>

        {/* Right: Counter adjustments and 1-Tap Lock Button */}
        <div className="flex flex-wrap items-center gap-2">
          {!showCounterInput ? (
            <button
              type="button"
              onClick={() => setShowCounterInput(true)}
              disabled={isBusy}
              className="rounded-xl border border-slate-600 bg-slate-800/80 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white disabled:opacity-50"
            >
              Counter Price
            </button>
          ) : (
            <div className="flex items-center gap-1.5 bg-slate-800 p-1 rounded-xl border border-slate-700">
              <button
                type="button"
                onClick={() => handleAdjustPrice(-500)}
                className="size-7 rounded-lg bg-slate-700 text-xs font-bold hover:bg-slate-600"
              >
                -500
              </button>
              <input
                type="number"
                value={counterPrice}
                onChange={(e) => setCounterPrice(Number(e.target.value))}
                className="w-20 rounded-lg bg-slate-900 px-2 py-1 text-center text-xs font-bold text-white focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleAdjustPrice(500)}
                className="size-7 rounded-lg bg-slate-700 text-xs font-bold hover:bg-slate-600"
              >
                +500
              </button>
              <button
                type="button"
                onClick={handleSendCounter}
                disabled={isBusy}
                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white hover:bg-emerald-500"
              >
                Send
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleAccept}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-[#00e599] px-4 py-2.5 text-xs font-bold text-slate-950 shadow-md transition hover:from-emerald-400 hover:to-[#22e5a0] active:scale-98 disabled:opacity-50"
          >
            <span>⚡</span>
            <span>{isBusy ? 'Locking Deal...' : 'ACCEPT & LOCK DEAL'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
