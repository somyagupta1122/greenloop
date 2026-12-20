import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router";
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

export default function CartDrawer() {
  const [isOpen, setIsOpen] = useState(false);
  const [cart, setCart] = useState<Cart | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const navigate = useNavigate();

  const loadCart = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api<{ cart: Cart }>("/cart", "GET", undefined, { skipEtag: true });
      setCart(res.cart);
    } catch {
      // silently ignore if unauthenticated or not receiver
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const handleOpen = (e: CustomEvent<{ message?: string; autoOpenDrawer?: boolean }>) => {
      void loadCart();
      if (e.detail?.autoOpenDrawer !== false) {
        setIsOpen(true);
      }
    };

    const handleUpdate = () => {
      void loadCart();
    };

    window.addEventListener("greenloop:open-cart-drawer" as any, handleOpen as any);
    window.addEventListener("greenloop:cart-updated" as any, handleUpdate as any);

    return () => {
      window.removeEventListener("greenloop:open-cart-drawer" as any, handleOpen as any);
      window.removeEventListener("greenloop:cart-updated" as any, handleUpdate as any);
    };
  }, [loadCart]);

  async function updateQuantity(item: CartItem, nextQty: number) {
    if (nextQty <= 0 || nextQty > item.availableT) return;
    setUpdatingId(item.passportId);
    try {
      const res = await api<{ cart: Cart }>("/cart/items", "PUT", {
        passportId: item.passportId,
        quantityT: nextQty,
      });
      setCart(res.cart);
      window.dispatchEvent(new Event("greenloop:cart-updated"));
    } catch {
      // ignore
    } finally {
      setUpdatingId(null);
    }
  }

  async function removeItem(passportId: string) {
    setUpdatingId(passportId);
    try {
      const res = await api<{ cart: Cart }>(`/cart/items/${encodeURIComponent(passportId)}`, "DELETE");
      setCart(res.cart);
      window.dispatchEvent(new Event("greenloop:cart-updated"));
    } catch {
      // ignore
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <>
      {/* Cart Preview Drawer */}
      {isOpen && (
        <div className="fixed inset-0 z-[99998] flex justify-end">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs transition-opacity"
            onClick={() => setIsOpen(false)}
          />

          {/* Drawer Pane */}
          <aside className="relative z-10 flex h-full w-full max-w-md flex-col bg-white shadow-2xl transition-transform duration-300 dark:bg-[#14231a] dark:text-white">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-steel-200 px-6 py-4 dark:border-steel-800">
              <div className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-emerald-500 animate-pulse" />
                <h2 className="font-archivo text-base font-bold text-ink-900 dark:text-white">
                  Your Cart {cart ? `(${cart.itemCount} ${cart.itemCount === 1 ? "item" : "items"})` : ""}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="flex size-8 items-center justify-center rounded-lg text-steel-500 hover:bg-steel-100 dark:text-steel-400 dark:hover:bg-steel-800"
                aria-label="Close cart preview"
              >
                ✕
              </button>
            </div>

            {/* Cart Items List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {loading && !cart ? (
                <div className="flex h-32 items-center justify-center text-xs text-steel-500">
                  Loading cart items…
                </div>
              ) : !cart || cart.items.length === 0 ? (
                <div className="py-12 text-center">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-steel-100 text-xl text-steel-400 dark:bg-steel-800">
                    🛒
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-ink-900 dark:text-white">Your cart is empty</h3>
                  <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">
                    Browse Quick Publish materials to purchase directly.
                  </p>
                </div>
              ) : (
                cart.items.map((item) => (
                  <article
                    key={item.passportId}
                    className="relative flex gap-3 rounded-2xl border border-steel-200 bg-white p-3 shadow-xs dark:border-steel-800 dark:bg-[#192b20]"
                  >
                    <div
                      onClick={() => {
                        setIsOpen(false);
                        navigate(`/app/receiver/providers/${encodeURIComponent(item.passportId)}`);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          setIsOpen(false);
                          navigate(`/app/receiver/providers/${encodeURIComponent(item.passportId)}`);
                        }
                      }}
                      className="size-16 shrink-0 overflow-hidden rounded-xl bg-steel-100 cursor-pointer hover:opacity-90 transition dark:bg-steel-800"
                      role="button"
                      tabIndex={0}
                      title="View Material Passport Details"
                    >
                      <MaterialCoverImage
                        material={item}
                        alt={item.name}
                        className="size-full object-cover"
                      />
                    </div>

                    <div className="flex-1 min-w-0 pr-6">
                      <button
                        type="button"
                        onClick={() => {
                          setIsOpen(false);
                          navigate(`/app/receiver/providers/${encodeURIComponent(item.passportId)}`);
                        }}
                        className="text-left group block w-full truncate"
                        title="View Material Passport Details"
                      >
                        <h4 className="truncate font-archivo text-xs font-bold text-ink-900 group-hover:text-emerald-700 transition dark:text-white dark:group-hover:text-emerald-300">
                          {item.name || materialTypeLabel(item.materialType)}
                        </h4>
                      </button>
                      <p className="mt-0.5 text-[11px] text-steel-500 dark:text-steel-400 truncate">
                        {item.providerName}
                      </p>
                      <p className="mt-1 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                        {formatCurrency(item.pricePerT)} / Ton
                      </p>

                      <div className="mt-2.5 flex items-center justify-between gap-1.5 flex-wrap">
                        {/* Stepper */}
                        <div className="flex items-center rounded-lg border border-steel-300 bg-steel-50 dark:border-steel-700 dark:bg-[#121f17]">
                          <button
                            type="button"
                            disabled={item.quantityT <= 1 || updatingId === item.passportId}
                            onClick={() => void updateQuantity(item, Math.max(1, item.quantityT - 1))}
                            className="flex size-6 items-center justify-center text-xs font-bold text-steel-700 transition hover:bg-steel-200 disabled:opacity-30 dark:text-steel-300"
                            aria-label="Decrease quantity"
                          >
                            −
                          </button>
                          <span className="w-8 text-center text-xs font-bold text-ink-900 dark:text-white">
                            {item.quantityT}
                          </span>
                          <button
                            type="button"
                            disabled={item.quantityT >= item.availableT || updatingId === item.passportId}
                            onClick={() => void updateQuantity(item, Math.min(item.availableT, item.quantityT + 1))}
                            className="flex size-6 items-center justify-center text-xs font-bold text-steel-700 transition hover:bg-steel-200 disabled:opacity-30 dark:text-steel-300"
                            aria-label="Increase quantity"
                          >
                            +
                          </button>
                        </div>

                        {/* Direct Buy Now for this single item */}
                        <button
                          type="button"
                          onClick={() => {
                            setIsOpen(false);
                            navigate(`/app/receiver/checkout?mode=buy_now&passportId=${encodeURIComponent(item.passportId)}&quantityT=${item.quantityT}`);
                          }}
                          className="inline-flex items-center rounded-lg bg-emerald-700 px-2 py-1 text-[11px] font-bold text-white shadow-xs hover:bg-emerald-800 transition dark:bg-emerald-600 dark:hover:bg-emerald-500"
                          title="Buy only this item directly"
                        >
                          Buy Now
                        </button>

                        {/* Item line total */}
                        <span className="font-archivo text-xs font-bold text-ink-900 dark:text-white ml-auto">
                          {formatCurrency(item.quantityT * item.pricePerT)}
                        </span>
                      </div>
                    </div>

                    {/* Delete Icon */}
                    <button
                      type="button"
                      disabled={updatingId === item.passportId}
                      onClick={() => void removeItem(item.passportId)}
                      className="absolute top-3 right-3 text-steel-400 hover:text-red-600 transition dark:hover:text-red-400"
                      title="Remove item"
                      aria-label="Remove item"
                    >
                      <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                      </svg>
                    </button>
                  </article>
                ))
              )}
            </div>

            {/* Footer Summary & Actions */}
            {cart && cart.items.length > 0 && (
              <div className="border-t border-steel-200 p-6 bg-steel-50/60 dark:border-steel-800 dark:bg-[#16271c]">
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs font-medium text-steel-600 dark:text-steel-300">
                    Total ({cart.itemCount} {cart.itemCount === 1 ? "item" : "items"}):
                  </span>
                  <span className="font-archivo text-lg font-black text-[#164e2a] dark:text-[#22c55e]">
                    {formatCurrency(cart.subtotal)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="flex min-h-10 items-center justify-center rounded-xl border border-steel-300 bg-white px-3 text-xs font-bold text-steel-700 transition hover:bg-steel-100 dark:border-steel-700 dark:bg-transparent dark:text-steel-200 dark:hover:bg-steel-800"
                  >
                    Continue Shopping
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      navigate("/app/receiver/checkout?mode=cart");
                    }}
                    className="flex min-h-10 items-center justify-center rounded-xl bg-[#164e2a] px-3 text-xs font-bold text-white shadow-md transition hover:bg-[#103a1f] dark:bg-[#16733d] dark:hover:bg-[#1f8e4e]"
                  >
                    Buy Now
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}

