import { Link, useLocation } from "react-router";
import PageMeta from "@/components/common/PageMeta";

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

interface ConfirmationState {
  checkout?: CheckoutResult;
  fulfillment?: {
    mode: "delivery" | "pickup";
    address?: string;
    contactPerson?: string;
    date?: string;
  };
  paymentMethod?: string;
  totalQuantity?: number;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

export default function ReceiverCheckoutConfirmation() {
  const location = useLocation();
  const state = (location.state as ConfirmationState | null) || {};
  const checkout = state.checkout;
  const fulfillment = state.fulfillment;
  const paymentMethod = state.paymentMethod;
  const totalQuantity = state.totalQuantity ?? (checkout?.orders.reduce((acc, o) => acc + (o.tonnesT || 0), 0) || 0);

  // Formatted display ID
  const primaryOrderId = checkout?.orders?.[0]?.id;
  const displayId = primaryOrderId ? `#GL-${primaryOrderId.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}` : `#GL-${checkout?.checkoutId.slice(0, 8).toUpperCase() || "2024-00128"}`;

  const paymentLabel =
    paymentMethod === "upi"
      ? "UPI (Google Pay / PhonePe)"
      : paymentMethod === "bank_transfer"
      ? "Bank Transfer (NEFT / RTGS)"
      : paymentMethod === "card"
      ? "Credit / Debit Card"
      : "UPI (Escrow)";

  return (
    <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
      <PageMeta title="Order Placed | GreenLoop" description="Your material order has been placed successfully." />

      <section className="rounded-3xl border border-steel-200 bg-white p-8 text-center shadow-sm dark:border-steel-800 dark:bg-[#17251d] sm:p-10">
        {/* Success Icon */}
        <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950/60" aria-hidden="true">
          <svg className="size-8 text-[#164b2d] dark:text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </div>

        <h1 className="mt-5 font-archivo text-2xl font-bold text-ink-900 dark:text-white sm:text-3xl">
          Order Placed Successfully!
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-steel-600 dark:text-steel-300">
          Your order has been created and the provider has been notified.
        </p>

        {/* Order Details Card */}
        <div className="mt-8 rounded-2xl border border-steel-200 bg-steel-50/70 p-6 text-left dark:border-steel-800 dark:bg-[#121f17]">
          <h2 className="font-archivo text-sm font-bold uppercase tracking-wider text-steel-500 dark:text-steel-400">
            Order Details
          </h2>

          <div className="mt-4 space-y-3.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-steel-500 dark:text-steel-400">Order ID</span>
              <span className="font-mono font-bold text-ink-900 dark:text-white">{displayId}</span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-steel-500 dark:text-steel-400">Total Amount</span>
              <span className="font-archivo font-bold text-[#164b2d] dark:text-emerald-400">
                {checkout ? formatCurrency(checkout.totalAmount) : "₹ 3,39,000"}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-steel-500 dark:text-steel-400">Total Quantity</span>
              <span className="font-semibold text-ink-900 dark:text-white">
                {totalQuantity ? `${totalQuantity.toLocaleString("en-IN")} Tons` : "8 Tons"}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-steel-500 dark:text-steel-400">Payment Method</span>
              <span className="font-semibold text-ink-900 dark:text-white">{paymentLabel}</span>
            </div>

            {fulfillment && (
              <div className="flex items-center justify-between border-t border-steel-200 pt-3 dark:border-steel-800">
                <span className="text-steel-500 dark:text-steel-400">Fulfillment</span>
                <span className="font-semibold text-ink-900 dark:text-white capitalize">
                  {fulfillment.mode === "delivery" ? "Delivery to Site" : "Pickup from Provider"}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Link
            to="/app/orders"
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-[#164b2d] px-6 text-sm font-bold text-white shadow-md transition hover:bg-[#22633e] dark:bg-[#1e5836] dark:hover:bg-[#2a7347]"
          >
            View My Orders
          </Link>
          <Link
            to="/app/receiver/overview"
            className="flex min-h-12 flex-1 items-center justify-center rounded-xl border border-steel-300 bg-white px-6 text-sm font-bold text-steel-700 shadow-xs transition hover:bg-steel-50 dark:border-steel-700 dark:bg-[#17251d] dark:text-steel-200 dark:hover:bg-steel-800"
          >
            Continue Shopping
          </Link>
        </div>
      </section>
    </main>
  );
}
