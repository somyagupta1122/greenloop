import { useCallback, useEffect, useState, useMemo } from "react";
import { Link, useNavigate } from "react-router";
import PageMeta from "@/components/common/PageMeta";
import { api } from "@/lib/api";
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
  grade?: string;
  condition?: string;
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

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

export default function ReceiverCart() {
  const navigate = useNavigate();
  const [cart, setCart] = useState<Cart | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const loadCart = useCallback(async () => {
    try {
      const result = await api<{ cart: Cart }>("/cart", "GET", undefined, { skipEtag: true });
      setCart(result.cart);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load your cart.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCart();
  }, [loadCart]);

  // Keep selection synchronized with items in cart (defaults all items to selected)
  useEffect(() => {
    if (cart && cart.items.length > 0) {
      setSelectedIds((prev) => {
        const validIds = new Set(cart.items.map((i) => i.passportId));
        if (prev.size === 0) return validIds;
        const next = new Set<string>();
        for (const id of prev) {
          if (validIds.has(id)) next.add(id);
        }
        return next.size > 0 ? next : validIds;
      });
    } else {
      setSelectedIds(new Set());
    }
  }, [cart]);

  const toggleItemSelect = (passportId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(passportId)) {
        next.delete(passportId);
      } else {
        next.add(passportId);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (!cart) return;
    if (selectedIds.size === cart.items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(cart.items.map((i) => i.passportId)));
    }
  };

  const selectedItems = useMemo(() => {
    if (!cart) return [];
    return cart.items.filter((item) => selectedIds.has(item.passportId));
  }, [cart, selectedIds]);

  const selectedSubtotal = useMemo(() => {
    return selectedItems.reduce((sum, item) => sum + item.quantityT * item.pricePerT, 0);
  }, [selectedItems]);

  const selectedTotalQuantityT = useMemo(() => {
    return selectedItems.reduce((sum, item) => sum + item.quantityT, 0);
  }, [selectedItems]);

  async function updateQuantity(item: CartItem, nextQuantity: number) {
    if (nextQuantity <= 0 || nextQuantity > item.availableT) return;
    setUpdatingId(item.passportId);
    setError("");
    try {
      const result = await api<{ cart: Cart }>("/cart/items", "PUT", {
        passportId: item.passportId,
        quantityT: nextQuantity,
      });
      setCart(result.cart);
      window.dispatchEvent(new Event("greenloop:cart-updated"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update this item.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function removeItem(passportId: string) {
    setUpdatingId(passportId);
    setError("");
    try {
      const result = await api<{ cart: Cart }>(`/cart/items/${encodeURIComponent(passportId)}`, "DELETE");
      setCart(result.cart);
      window.dispatchEvent(new Event("greenloop:cart-updated"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove this item.");
    } finally {
      setUpdatingId(null);
    }
  }

  async function clearCart() {
    if (!window.confirm("Are you sure you want to clear your shopping cart?")) return;
    setError("");
    try {
      const result = await api<{ cart: Cart }>("/cart", "DELETE");
      setCart(result.cart);
      window.dispatchEvent(new Event("greenloop:cart-updated"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to clear your cart.");
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <PageMeta title="Shopping Cart | GreenLoop" description="Review Quick Publish circular materials before checkout." />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-steel-200 pb-5 dark:border-steel-800">
        <div>
          <div className="flex items-center gap-2">
            <span className="inline-flex size-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">Direct Purchase</span>
          </div>
          <h1 className="mt-1 font-archivo text-2xl font-bold text-ink-900 dark:text-white sm:text-3xl">
            Your Cart {cart ? `(${cart.itemCount} ${cart.itemCount === 1 ? "item" : "items"})` : ""}
          </h1>
        </div>

        {cart && cart.items.length > 0 && (
          <button
            type="button"
            onClick={() => void clearCart()}
            className="flex items-center gap-1.5 rounded-lg border border-steel-200 px-3 py-1.5 text-xs font-semibold text-steel-600 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:border-steel-700 dark:text-steel-300 dark:hover:bg-red-950/30 dark:hover:text-red-400"
          >
            <svg className="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
            </svg>
            Clear Cart
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} className="text-xs font-bold underline">Dismiss</button>
        </div>
      )}

      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="flex items-center gap-3 text-sm font-semibold text-steel-600 dark:text-steel-300">
            <span className="size-5 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin" />
            Loading your cart…
          </div>
        </div>
      ) : cart && cart.items.length > 0 ? (
        <div className="mt-7 grid gap-8 lg:grid-cols-[1fr_360px]">
          {/* Items Section */}
          <section className="space-y-4" aria-label="Cart items">
            {/* Select All Bar */}
            <div className="flex items-center justify-between rounded-2xl border border-steel-200 bg-white px-4 py-3 shadow-2xs dark:border-steel-800 dark:bg-[#17251d]">
              <label className="flex cursor-pointer items-center gap-3 text-xs font-bold text-ink-900 select-none dark:text-white">
                <input
                  type="checkbox"
                  checked={cart.items.length > 0 && selectedIds.size === cart.items.length}
                  onChange={toggleSelectAll}
                  className="size-4.5 rounded border-steel-300 text-[#164b2d] focus:ring-[#164b2d] dark:border-steel-600 dark:bg-[#121f17]"
                />
                <span>Select All ({cart.itemCount} {cart.itemCount === 1 ? "item" : "items"})</span>
              </label>
              <span className="text-xs font-semibold text-steel-500 dark:text-steel-400">
                {selectedItems.length} of {cart.itemCount} selected ({formatCurrency(selectedSubtotal)})
              </span>
            </div>

            {cart.items.map((item) => {
              const isSelected = selectedIds.has(item.passportId);
              return (
                <article
                  key={item.passportId}
                  className={`overflow-hidden rounded-2xl border transition ${
                    isSelected
                      ? "border-[#164b2d]/60 bg-white shadow-xs dark:border-emerald-700/60 dark:bg-[#17251d]"
                      : "border-steel-200 bg-white/70 opacity-80 dark:border-steel-800 dark:bg-[#17251d]/70"
                  }`}
                >
                  <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
                    {/* Checkbox, Thumbnail & Title */}
                    <div className="flex items-start gap-3.5 min-w-0">
                      {/* Checkbox */}
                      <div className="pt-2 sm:pt-4">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleItemSelect(item.passportId)}
                          aria-label={`Select ${item.name}`}
                          className="size-4.5 rounded border-steel-300 text-[#164b2d] focus:ring-[#164b2d] dark:border-steel-600 dark:bg-[#121f17]"
                        />
                      </div>

                      {/* Clickable Thumbnail */}
                      <Link
                        to={`/app/receiver/providers/${encodeURIComponent(item.passportId)}`}
                        className="group/img size-20 shrink-0 overflow-hidden rounded-xl bg-steel-100 dark:bg-steel-800 sm:size-24 cursor-pointer block relative ring-1 ring-steel-200 hover:ring-[#164b2d] transition"
                        title="View material details & passport"
                      >
                        <MaterialCoverImage material={item} alt={item.name} className="size-full object-cover transition duration-300 group-hover/img:scale-105" />
                      </Link>

                      {/* Title & Info */}
                      <div className="min-w-0 flex-1">
                        <Link
                          to={`/app/receiver/providers/${encodeURIComponent(item.passportId)}`}
                          className="group/title inline-block"
                        >
                          <h2 className="font-archivo text-base font-bold text-ink-900 group-hover/title:text-[#164b2d] dark:text-white dark:group-hover/title:text-emerald-400 transition truncate">
                            {item.name || materialTypeLabel(item.materialType)}
                          </h2>
                        </Link>
                        <p className="mt-0.5 text-xs text-steel-500 dark:text-steel-400 truncate">
                          {item.providerName} · {item.location}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-md bg-steel-100 px-2 py-0.5 text-[11px] font-semibold text-steel-700 dark:bg-steel-800 dark:text-steel-300">
                            {formatCurrency(item.pricePerT)} / Ton
                          </span>
                          <span className="text-[11px] text-steel-500">
                            Stock: {item.availableT.toLocaleString("en-IN")} Tons
                          </span>
                        </div>
                        <div className="mt-2">
                          <Link
                            to={`/app/receiver/providers/${encodeURIComponent(item.passportId)}`}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-[#164b2d] hover:underline dark:text-emerald-400"
                          >
                            <span>View Passport & Specifications</span>
                            <span>→</span>
                          </Link>
                        </div>
                      </div>
                    </div>

                    {/* Quantity, Buy Now Single & Subtotal Controls */}
                    <div className="flex items-center justify-between border-t border-steel-100 pt-3 sm:border-0 sm:pt-0 sm:flex-col sm:items-end sm:gap-2.5 shrink-0">
                      <div className="flex items-center gap-2 sm:gap-2.5">
                        {/* Quick Buy This Item Button */}
                        <button
                          type="button"
                          onClick={() => {
                            navigate(`/app/receiver/checkout?mode=buy_now&passportId=${encodeURIComponent(item.passportId)}&quantityT=${item.quantityT}`);
                          }}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#164e2a] hover:bg-[#103a1f] px-3 py-1.5 text-xs font-bold text-white shadow-xs transition active:scale-95 dark:bg-[#16733d] dark:hover:bg-[#1f8e4e]"
                          title="Buy only this item right now"
                        >
                          <span>Buy Now</span>
                        </button>

                        {/* Stepper */}
                        <div className="flex items-center rounded-lg border border-steel-300 bg-steel-50 dark:border-steel-700 dark:bg-[#121f17]">
                          <button
                            type="button"
                            disabled={item.quantityT <= 1 || updatingId === item.passportId}
                            onClick={() => void updateQuantity(item, Math.max(1, item.quantityT - 1))}
                            className="flex size-7 items-center justify-center text-sm font-bold text-steel-700 transition hover:bg-steel-200 disabled:opacity-30 dark:text-steel-300"
                            aria-label="Decrease quantity"
                          >
                            −
                          </button>
                          <span className="w-10 text-center text-xs font-bold text-ink-900 dark:text-white">
                            {item.quantityT}
                          </span>
                          <button
                            type="button"
                            disabled={item.quantityT >= item.availableT || updatingId === item.passportId}
                            onClick={() => void updateQuantity(item, Math.min(item.availableT, item.quantityT + 1))}
                            className="flex size-7 items-center justify-center text-sm font-bold text-steel-700 transition hover:bg-steel-200 disabled:opacity-30 dark:text-steel-300"
                            aria-label="Increase quantity"
                          >
                            +
                          </button>
                        </div>

                        {/* Trash */}
                        <button
                          type="button"
                          onClick={() => void removeItem(item.passportId)}
                          disabled={updatingId === item.passportId}
                          className="rounded-lg p-1.5 text-steel-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          title="Remove item"
                          aria-label="Remove item"
                        >
                          <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M3 6h18" />
                            <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                            <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                          </svg>
                        </button>
                      </div>

                      <p className="font-archivo text-base font-bold text-ink-900 dark:text-white sm:text-right">
                        {formatCurrency(item.quantityT * item.pricePerT)}
                      </p>
                    </div>
                  </div>
                </article>
              );
            })}

            {/* Continue Shopping Link */}
            <div className="pt-2">
              <Link
                to="/app/receiver/overview"
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#164b2d] hover:underline dark:text-emerald-400"
              >
                <span>←</span>
                <span>Add more materials</span>
              </Link>
            </div>
          </section>

          {/* Order Summary Sidebar */}
          <aside className="h-fit rounded-2xl border border-steel-200 bg-white p-6 shadow-xs dark:border-steel-800 dark:bg-[#17251d]">
            <h2 className="font-archivo text-lg font-bold text-ink-900 dark:text-white">Order Summary</h2>

            <div className="mt-5 space-y-3 text-sm text-steel-600 dark:text-steel-300">
              <div className="flex justify-between">
                <span>Selected Items</span>
                <span className="font-bold text-ink-900 dark:text-white">
                  {selectedItems.length} of {cart.itemCount}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Selected Quantity</span>
                <span className="font-medium text-ink-900 dark:text-white">
                  {selectedTotalQuantityT.toLocaleString("en-IN")} Tons
                </span>
              </div>
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-semibold text-ink-900 dark:text-white">
                  {formatCurrency(selectedSubtotal)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-steel-500">
                <span>Delivery Charges</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Included / Free</span>
              </div>
              <div className="flex justify-between text-xs text-steel-500">
                <span>Taxes & Cess</span>
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">Included</span>
              </div>

              <div className="border-t border-steel-200 pt-4 dark:border-steel-800">
                <div className="flex justify-between items-baseline font-archivo">
                  <span className="text-base font-bold text-ink-900 dark:text-white">Payable Amount</span>
                  <span className="text-xl font-black text-[#164b2d] dark:text-emerald-400">
                    {formatCurrency(selectedSubtotal)}
                  </span>
                </div>
              </div>
            </div>

            {selectedItems.length === 1 ? (
              <Link
                to={`/app/receiver/checkout?mode=buy_now&passportId=${encodeURIComponent(selectedItems[0].passportId)}&quantityT=${selectedItems[0].quantityT}`}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#164b2d] px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-[#22633e] active:scale-[0.99] dark:bg-[#1e5836] dark:hover:bg-[#2a7347]"
              >
                <span>Buy Selected Item Now</span>
                <span>→</span>
              </Link>
            ) : selectedItems.length > 1 ? (
              <Link
                to={`/app/receiver/checkout?mode=cart&selected=${selectedItems.map((i) => encodeURIComponent(i.passportId)).join(",")}`}
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#164b2d] px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:bg-[#22633e] active:scale-[0.99] dark:bg-[#1e5836] dark:hover:bg-[#2a7347]"
              >
                <span>Proceed to Checkout ({selectedItems.length} items)</span>
                <span>→</span>
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-steel-200 px-5 py-3.5 text-sm font-bold text-steel-500 cursor-not-allowed dark:bg-steel-800 dark:text-steel-400"
              >
                Select at least 1 item to checkout
              </button>
            )}

            <p className="mt-3 text-center text-[11px] text-steel-500">
              Stock rechecked at checkout. Escrow-protected transaction.
            </p>
          </aside>
        </div>
      ) : (
        <div className="mt-12 rounded-3xl border border-dashed border-steel-300 bg-white p-12 text-center dark:border-steel-700 dark:bg-[#17251d]">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-steel-100 text-2xl text-steel-400 dark:bg-steel-800">
            🛒
          </div>
          <h2 className="mt-4 font-archivo text-xl font-bold text-ink-900 dark:text-white">Your cart is empty</h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-steel-600 dark:text-steel-300">
            Browse verified circular materials ready for immediate procurement with fixed-price Quick Publish terms.
          </p>
          <div className="mt-6">
            <Link
              to="/app/receiver/overview"
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#164b2d] px-6 text-sm font-bold text-white shadow-sm transition hover:bg-[#22633e]"
            >
              Browse Marketplace
            </Link>
          </div>
        </div>
      )}
    </main>
  );
}
