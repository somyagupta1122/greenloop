import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "@/lib/api";
import type { ProviderAnalytics } from "@/types/providerIntelligence";
import { formatDate, formatINR, formatINRPerT } from "@/utils";

function Stat({ label, value, hint, tone = "default" }: { label: string; value: string; hint: string; tone?: "default" | "good" | "warn" }) {
  return (
    <div className="rounded-xl border border-steel-200 bg-white p-3.5 dark:border-steel-800 dark:bg-[#121f16]">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-steel-500 dark:text-steel-400">{label}</p>
      <p className={`mt-1 font-archivo text-2xl font-bold tracking-tight ${tone === "good" ? "text-emerald-700 dark:text-emerald-400" : tone === "warn" ? "text-amber-700 dark:text-amber-300" : "text-ink-900 dark:text-white"}`}>{value}</p>
      <p className="mt-1 text-[11px] leading-4 text-steel-500 dark:text-steel-400">{hint}</p>
    </div>
  );
}

function MiniBar({ value, max, label }: { value: number; max: number; label: string }) {
  const width = max > 0 ? Math.max(3, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <span className="w-24 shrink-0 truncate text-[11px] text-steel-500 dark:text-steel-400">{label}</span>
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-steel-100 dark:bg-steel-800"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${width}%` }} /></span>
      <span className="w-16 shrink-0 text-end text-[11px] font-semibold text-ink-900 dark:text-white">{value.toLocaleString("en-IN")}</span>
    </div>
  );
}

export default function ProviderAnalyticsPanel() {
  const [analytics, setAnalytics] = useState<ProviderAnalytics>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ analytics: ProviderAnalytics }>("/provider/analytics");
      setAnalytics(result.analytics);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load provider analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  if (loading && !analytics) return <div className="rounded-2xl border border-steel-200 bg-white p-8 text-sm text-steel-500 dark:border-steel-800 dark:bg-[#121f16] dark:text-steel-300">Loading analytics from your live provider records…</div>;
  if (error && !analytics) return <div className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">{error}<button type="button" onClick={() => void load()} className="ms-3 font-bold underline">Retry</button></div>;
  if (!analytics) return null;

  const trendMax = Math.max(1, ...analytics.pricing.trend.map(item => item.acceptedT));
  const demandMax = Math.max(1, ...analytics.demand.byType.map(item => item.remainingT));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-archivo text-lg font-bold text-ink-900 dark:text-white">Provider analytics</h3>
          <p className="mt-0.5 text-xs text-steel-500 dark:text-steel-400">Calculated from your authenticated listings, receiver demands, offers, bookings, and verified transactions.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex min-h-8 items-center rounded-lg border border-steel-300 bg-white px-3 text-xs font-semibold text-steel-700 hover:bg-steel-50 disabled:opacity-50 dark:border-steel-700 dark:bg-[#17251d] dark:text-steel-200">
          {loading ? "Refreshing…" : "Refresh data"}
        </button>
      </div>

      {error && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">{error}</p>}

      <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <Stat label="Total listings" value={String(analytics.listings.total)} hint={`${analytics.listings.totalVolumeT.toFixed(1)} t surveyed · ${analytics.listings.availableVolumeT.toFixed(1)} t currently available`} />
        <Stat label="Active listings" value={String(analytics.listings.active)} hint="Published or unpublished listings with uncommitted stock" tone="good" />
        <Stat label="Pending listings" value={String(analytics.listings.pending)} hint="Drafts, paused passports, or compliance in review" tone="warn" />
        <Stat label="Completed listings" value={String(analytics.listings.completed)} hint="Listings with at least one verified load" />
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Receiver demand</h4>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">{analytics.demand.openDemandCount} open</span>
          </div>
          <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">{analytics.demand.remainingT.toFixed(1)} t still needed across visible open requests.</p>
          <div className="mt-3 space-y-2">
            {analytics.demand.byType.length ? analytics.demand.byType.map(item => (
              <div key={item.materialType} className="rounded-lg border border-steel-100 p-2.5 dark:border-steel-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold capitalize text-ink-900 dark:text-white">{item.materialType}</span>
                  <span className="text-[11px] text-steel-500 dark:text-steel-400">{item.demandCount} request{item.demandCount === 1 ? "" : "s"} · {item.remainingT.toFixed(1)} t remaining</span>
                </div>
                <div className="mt-1.5"><MiniBar value={item.remainingT} max={demandMax} label={item.locations[0] ?? "Location open"} /></div>
                <p className="mt-1 text-[10px] text-steel-400">{item.medianBudgetPerT ? `Median receiver budget ${formatINRPerT(item.medianBudgetPerT)}` : "No receiver budget stated"}</p>
              </div>
            )) : <p className="rounded-lg border border-dashed border-steel-200 px-3 py-5 text-center text-xs text-steel-500 dark:border-steel-800">No visible open receiver demand right now.</p>}
          </div>
        </section>

        <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
          <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Offer & reservation performance</h4>
          <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">{analytics.performance.viewsNote}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {[
              ["Offers", String(analytics.performance.offers)],
              ["Accepted offers", String(analytics.performance.acceptedOffers)],
              ["Confirmed reservations", String(analytics.performance.confirmedReservations)],
              ["Held reservations", String(analytics.performance.heldReservations)],
              ["Reserved tonnage", `${analytics.performance.reservedT.toFixed(1)} t`],
              ["Offer conversion", analytics.performance.conversionRate == null ? "No offers yet" : `${analytics.performance.conversionRate.toFixed(1)}%`],
            ].map(([label, value]) => <div key={label} className="rounded-lg bg-steel-50 p-2.5 dark:bg-steel-900/60"><p className="text-[10px] uppercase tracking-wide text-steel-500 dark:text-steel-400">{label}</p><p className="mt-0.5 font-archivo text-base font-bold text-ink-900 dark:text-white">{value}</p></div>)}
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Listing performance</h4>
          <Link to="/app/materials" className="text-xs font-semibold text-emerald-700 underline dark:text-emerald-300">Open inventory →</Link>
        </div>
        {analytics.performance.topListings.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-steel-200 text-[10px] uppercase tracking-wide text-steel-500 dark:border-steel-800 dark:text-steel-400">
                <tr><th className="py-2 pe-3">Listing</th><th className="py-2 pe-3">Available</th><th className="py-2 pe-3">Price</th><th className="py-2 pe-3">Offers</th><th className="py-2 pe-3">Reservations</th><th className="py-2">Verified</th></tr>
              </thead>
              <tbody className="divide-y divide-steel-100 dark:divide-steel-800">
                {analytics.performance.topListings.map(item => (
                  <tr key={item.id}>
                    <td className="py-2.5 pe-3"><Link to={`/app/materials/${encodeURIComponent(item.id)}`} className="font-semibold text-ink-900 hover:underline dark:text-white">{item.id}</Link><p className="text-[10px] capitalize text-steel-500">{item.type} · Grade {item.grade} · {item.listingStatus}</p></td>
                    <td className="py-2.5 pe-3">{item.availableT.toFixed(1)} t</td>
                    <td className="py-2.5 pe-3">{item.pricePerT ? formatINRPerT(item.pricePerT) : "On request"}</td>
                    <td className="py-2.5 pe-3">{item.offers} <span className="text-steel-400">({item.acceptedOffers} won)</span></td>
                    <td className="py-2.5 pe-3">{item.reservations} <span className="text-steel-400">({item.reservedT.toFixed(1)} t)</span></td>
                    <td className="py-2.5">{item.verifiedT.toFixed(1)} t</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="mt-3 rounded-lg border border-dashed border-steel-200 px-3 py-5 text-center text-xs text-steel-500 dark:border-steel-800">No listings yet. Use the Assistant to create one.</p>}
      </section>

      <div className="grid gap-3 xl:grid-cols-2">
        <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
          <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Price comparison</h4>
          <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">Your list prices against the median of other published GreenLoop listings for the same material.</p>
          <div className="mt-3 space-y-2">
            {analytics.pricing.comparisons.length ? analytics.pricing.comparisons.slice(0, 6).map(item => (
              <div key={item.materialId} className="flex items-center justify-between gap-2 rounded-lg border border-steel-100 px-3 py-2 text-xs dark:border-steel-800">
                <span className="min-w-0 truncate capitalize">{item.materialId} · {item.materialType}</span>
                <span className="shrink-0 text-end">{item.ownPricePerT ? formatINRPerT(item.ownPricePerT) : "No price"} <span className="text-steel-400">/</span> <span className="text-steel-500">{item.marketMedianPerT ? formatINRPerT(item.marketMedianPerT) : "No market median"}</span>{item.differencePercent != null && <span className={`ms-1 font-bold ${item.differencePercent > 0 ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-400"}`}>{item.differencePercent > 0 ? "+" : ""}{item.differencePercent}%</span>}</span>
              </div>
            )) : <p className="rounded-lg border border-dashed border-steel-200 px-3 py-5 text-center text-xs text-steel-500 dark:border-steel-800">Add prices to your listings to compare with the market.</p>}
          </div>
        </section>

        <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
          <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Verified transaction history</h4>
          <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">{analytics.pricing.trendNote}</p>
          {analytics.pricing.trendSufficient ? (
            <div className="mt-3 space-y-2">
              {analytics.pricing.trend.map(item => (
                <div key={item.month} className="flex items-center gap-2"><span className="w-16 text-[11px] text-steel-500">{item.month}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-steel-100 dark:bg-steel-800"><span className="block h-full rounded-full bg-emerald-600" style={{ width: `${Math.max(4, (item.acceptedT / trendMax) * 100)}%` }} /></span><span className="w-24 text-end text-[11px] font-semibold">{item.acceptedT.toFixed(1)} t · {item.averagePricePerT ? formatINRPerT(item.averagePricePerT) : "n/a"}</span></div>
              ))}
            </div>
          ) : <p className="mt-3 rounded-lg border border-dashed border-steel-200 px-3 py-5 text-center text-xs text-steel-500 dark:border-steel-800">Not enough verified months to show a historical trend.</p>}
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-steel-50 p-2 dark:bg-steel-900/60"><p className="text-[10px] uppercase text-steel-500">Completed</p><p className="font-archivo text-base font-bold">{analytics.transactions.completedCount}</p></div>
            <div className="rounded-lg bg-steel-50 p-2 dark:bg-steel-900/60"><p className="text-[10px] uppercase text-steel-500">Accepted</p><p className="font-archivo text-base font-bold">{analytics.transactions.acceptedT.toFixed(1)} t</p></div>
            <div className="rounded-lg bg-steel-50 p-2 dark:bg-steel-900/60"><p className="text-[10px] uppercase text-steel-500">Agreed value</p><p className="font-archivo text-base font-bold">{formatINR(analytics.transactions.totalValue)}</p></div>
          </div>
        </section>
      </div>

      <p className="text-[10px] text-steel-400">Source: {analytics.dataSource} · generated {formatDate(analytics.generatedAt)}. “Agreed value” is accepted tonnes × agreed or listed price for verified loads; it is not a payment-provider settlement total.</p>
    </div>
  );
}
