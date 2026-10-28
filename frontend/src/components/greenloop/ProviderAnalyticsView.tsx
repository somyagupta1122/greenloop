import { useMemo } from "react";
import { Link } from "react-router";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { formatINR, formatDate, materialTypeLabel } from "@/utils";
import {
  computeFullProviderAnalytics,
  type FullProviderAnalytics,
} from "@shared/domain/providerAnalytics";

interface ProviderAnalyticsViewProps {
  onOpenPriceAdvisor?: (materialId?: string) => void;
}

export default function ProviderAnalyticsView({ onOpenPriceAdvisor }: ProviderAnalyticsViewProps) {
  const { dataset } = useGreenLoopStore();

  const analytics: FullProviderAnalytics = useMemo(() => {
    return computeFullProviderAnalytics(dataset);
  }, [dataset]);

  const { listings, demand, pricing, settlement } = analytics;

  return (
    <div className="space-y-6">
      {/* 4 Core Operational & Commercial KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* KPI 1: Surveyed Assets */}
        <div className="rounded-2xl border border-steel-200 bg-white p-4 shadow-2xs dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:text-steel-400">
              Total Surveyed Assets
            </span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              {listings.totalMaterials} passports
            </span>
          </div>
          <p className="mt-2 font-archivo text-2xl font-bold tracking-tight text-ink-900 dark:text-white sm:text-3xl">
            {listings.totalSurveyedTonnes.toLocaleString("en-IN")}{" "}
            <span className="text-sm font-normal text-steel-400">t</span>
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-steel-500 dark:text-steel-400">
            <span>Asset Valuation:</span>
            <strong className="text-ink-900 dark:text-white">{formatINR(listings.totalEstimatedAssetValueINR)}</strong>
          </div>
        </div>

        {/* KPI 2: Available Surplus */}
        <div className="rounded-2xl border border-steel-200 bg-white p-4 shadow-2xs dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:text-steel-400">
              Unreserved Surplus
            </span>
            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
              Market Ready
            </span>
          </div>
          <p className="mt-2 font-archivo text-2xl font-bold tracking-tight text-blue-600 dark:text-blue-400 sm:text-3xl">
            {listings.availableSurplusTonnes.toLocaleString("en-IN")}{" "}
            <span className="text-sm font-normal text-steel-400">t</span>
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-steel-500 dark:text-steel-400">
            <span>Market Surplus Value:</span>
            <strong className="text-blue-700 dark:text-blue-300">{formatINR(listings.surplusEstimatedValueINR)}</strong>
          </div>
        </div>

        {/* KPI 3: Buyer Market Demand */}
        <div className="rounded-2xl border border-steel-200 bg-white p-4 shadow-2xs dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:text-steel-400">
              Active Buyer Demand
            </span>
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
              {demand.totalActiveDemands} requisitions
            </span>
          </div>
          <p className="mt-2 font-archivo text-2xl font-bold tracking-tight text-amber-600 dark:text-amber-400 sm:text-3xl">
            {demand.totalDemandedTonnes.toLocaleString("en-IN")}{" "}
            <span className="text-sm font-normal text-steel-400">t</span>
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-steel-500 dark:text-steel-400">
            <span>Avg Buyer Budget:</span>
            <strong className="text-ink-900 dark:text-white">
              {demand.averageBuyerBudgetPerT ? `₹${demand.averageBuyerBudgetPerT.toLocaleString("en-IN")}/t` : "Flexible"}
            </strong>
          </div>
        </div>

        {/* KPI 4: Settled Revenue */}
        <div className="rounded-2xl border border-steel-200 bg-white p-4 shadow-2xs dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:text-steel-400">
              Verified Intake Settlement
            </span>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              {settlement.verifiedDeliveriesCount} verified loads
            </span>
          </div>
          <p className="mt-2 font-archivo text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400 sm:text-3xl">
            {formatINR(settlement.totalSettledRevenueINR)}
          </p>
          <div className="mt-2 flex items-center justify-between text-xs text-steel-500 dark:text-steel-400">
            <span>Gross Verified:</span>
            <strong className="text-ink-900 dark:text-white">{settlement.totalVerifiedTonnes} tonnes</strong>
          </div>
        </div>
      </div>

      {/* Section 1: Listings Performance & Inventory Breakdown */}
      <section className="overflow-hidden rounded-2xl border border-steel-200 bg-white shadow-xs dark:border-steel-800 dark:bg-[#121f16]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-steel-100 bg-[#f8faf8] px-5 py-3.5 dark:border-steel-800 dark:bg-[#15251b]">
          <div>
            <h3 className="font-archivo text-sm font-bold uppercase tracking-wider text-ink-900 dark:text-white">
              📦 Listing Performance &amp; Material Breakdown
            </h3>
            <p className="text-xs text-steel-500 dark:text-steel-400">
              Real inventory distribution, order commitment status, and commercial asset turnover
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-steel-600 dark:text-steel-300">
              Turnover Rate: <strong className="text-emerald-600 dark:text-emerald-400">{listings.inventoryTurnoverPercent}%</strong>
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-steel-200 bg-steel-50/50 text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:border-steel-800 dark:bg-[#15251b] dark:text-steel-400">
                <th className="py-3 px-4">Material Type</th>
                <th className="py-3 px-4">Total Tonnes</th>
                <th className="py-3 px-4">Committed in Orders</th>
                <th className="py-3 px-4">Available Surplus</th>
                <th className="py-3 px-4">Avg Unit Price</th>
                <th className="py-3 px-4">Est. Value (INR)</th>
                <th className="py-3 px-4">Listing Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100 dark:divide-steel-800">
              {listings.byType.map((item) => (
                <tr key={item.type} className="hover:bg-steel-50/50 dark:hover:bg-steel-800/20">
                  <td className="py-3 px-4 font-semibold text-ink-900 dark:text-white capitalize">
                    {materialTypeLabel(item.type)} ({item.passportCount})
                  </td>
                  <td className="py-3 px-4 font-mono font-bold text-ink-900 dark:text-white">
                    {item.totalTonnes} t
                  </td>
                  <td className="py-3 px-4 text-blue-600 dark:text-blue-400 font-semibold">
                    {item.committedTonnes} t
                  </td>
                  <td className="py-3 px-4 text-emerald-600 dark:text-emerald-400 font-semibold">
                    {item.availableTonnes} t
                  </td>
                  <td className="py-3 px-4 font-mono">
                    {item.averagePricePerT ? `₹${item.averagePricePerT.toLocaleString("en-IN")}/t` : "—"}
                  </td>
                  <td className="py-3 px-4 font-mono font-bold text-ink-900 dark:text-white">
                    {formatINR(item.estimatedValueINR)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-1.5">
                      {item.statusCounts.published > 0 && (
                        <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          {item.statusCounts.published} live
                        </span>
                      )}
                      {item.statusCounts.draft > 0 && (
                        <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                          {item.statusCounts.draft} draft
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Pricing Insights & Competitiveness */}
      <section className="overflow-hidden rounded-2xl border border-steel-200 bg-white shadow-xs dark:border-steel-800 dark:bg-[#121f16]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-steel-100 bg-[#f8faf8] px-5 py-3.5 dark:border-steel-800 dark:bg-[#15251b]">
          <div>
            <h3 className="font-archivo text-sm font-bold uppercase tracking-wider text-ink-900 dark:text-white">
              💡 Pricing Competitiveness vs. Virgin Benchmarks &amp; Buyer Budgets
            </h3>
            <p className="text-xs text-steel-500 dark:text-steel-400">
              Transparent evaluation of your inventory pricing against virgin replacement costs and live buyer willingness
            </p>
          </div>
          {onOpenPriceAdvisor && (
            <button
              type="button"
              onClick={() => onOpenPriceAdvisor()}
              className="rounded-xl border border-emerald-500/30 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 shadow-2xs hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              Open Full Price Advisor →
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-steel-200 bg-steel-50/50 text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:border-steel-800 dark:bg-[#15251b] dark:text-steel-400">
                <th className="py-3 px-4">Material Listing</th>
                <th className="py-3 px-4">Your Unit Price</th>
                <th className="py-3 px-4">Virgin Benchmark</th>
                <th className="py-3 px-4">Virgin Savings</th>
                <th className="py-3 px-4">Buyer Avg Budget</th>
                <th className="py-3 px-4">Competitiveness</th>
                <th className="py-3 px-4">Recommendation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-steel-100 dark:divide-steel-800">
              {pricing.map((item) => (
                <tr key={item.materialId} className="hover:bg-steel-50/50 dark:hover:bg-steel-800/20">
                  <td className="py-3 px-4 font-semibold text-ink-900 dark:text-white">
                    {item.materialName}
                    <span className="block text-[11px] text-steel-400 font-normal">Grade {item.grade} · {item.condition}</span>
                  </td>
                  <td className="py-3 px-4 font-mono font-bold text-ink-900 dark:text-white">
                    {item.providerPricePerT ? `₹${item.providerPricePerT.toLocaleString("en-IN")}/t` : "Unpriced"}
                  </td>
                  <td className="py-3 px-4 font-mono text-steel-600 dark:text-steel-400">
                    {item.virginBenchmarkPerT ? `₹${item.virginBenchmarkPerT.toLocaleString("en-IN")}/t` : "—"}
                  </td>
                  <td className="py-3 px-4">
                    {item.discountVsVirginPercent !== null ? (
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {item.discountVsVirginPercent}% savings
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-steel-600 dark:text-steel-400">
                    {item.buyerBudgetAvgPerT ? `₹${item.buyerBudgetAvgPerT.toLocaleString("en-IN")}/t` : "Flexible"}
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        item.competitiveness === "HIGHLY_COMPETITIVE"
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                          : item.competitiveness === "MARKET_FAIR_VALUE"
                          ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                          : item.competitiveness === "PREMIUM"
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          : "bg-steel-100 text-steel-700 dark:bg-steel-800 dark:text-steel-300"
                      }`}
                    >
                      {item.competitiveness.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-[11px] text-steel-600 dark:text-steel-400 max-w-xs">
                    {item.recommendation}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: Buyer Demand Matching & Opportunities */}
      <section className="rounded-2xl border border-steel-200 bg-white p-5 shadow-xs dark:border-steel-800 dark:bg-[#121f16]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-archivo text-sm font-bold uppercase tracking-wider text-ink-900 dark:text-white">
              🎯 Active Buyer Requisition Matches ({demand.opportunities.length})
            </h3>
            <p className="text-xs text-steel-500 dark:text-steel-400">
              Direct matches between your surplus material inventory and active buyer procurement requests
            </p>
          </div>
          <Link
            to="/app/market-demand"
            className="text-xs font-bold text-loop-700 underline hover:text-loop-800 dark:text-[#B7F34A]"
          >
            Browse All Buyer Demands →
          </Link>
        </div>

        {demand.opportunities.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {demand.opportunities.map((opp) => (
              <div
                key={opp.demandId}
                className="flex flex-col justify-between rounded-xl border border-steel-200 bg-[#fbfbf9] p-4 shadow-2xs dark:border-steel-800 dark:bg-[#16251c]"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-archivo text-xs font-bold capitalize text-ink-900 dark:text-white">
                      {materialTypeLabel(opp.materialType)}
                    </span>
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800 dark:bg-blue-950 dark:text-blue-300">
                      {opp.coveragePercent}% coverage
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-steel-600 dark:text-steel-300">
                    Buyer needs <strong className="text-ink-900 dark:text-white">{opp.requiredT} tonnes</strong> at {opp.location}
                  </p>
                  <p className="mt-0.5 text-[11px] text-steel-500 dark:text-steel-400">
                    Your Available Surplus: {opp.providerSurplusT} tonnes
                  </p>
                </div>

                <div className="mt-3 border-t border-steel-100 pt-3 dark:border-steel-800">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-steel-500">Est. Opportunity:</span>
                    <strong className="font-archivo text-emerald-700 dark:text-emerald-400">
                      {formatINR(opp.potentialRevenueINR)}
                    </strong>
                  </div>
                  <Link
                    to={`/app/market-demand?view=demands&selected=${opp.demandId}`}
                    className="mt-2.5 inline-flex w-full items-center justify-center rounded-lg bg-[#1a3827] px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-white shadow-2xs hover:bg-[#254f38] dark:bg-[#1f422e]"
                  >
                    Send Commercial Offer →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-xs text-steel-500 dark:text-steel-400">
            No active buyer demands found in the database matching current inventory.
          </p>
        )}
      </section>

      {/* Section 4: Completed Transactions & Gate Verification Settlement */}
      <section className="overflow-hidden rounded-2xl border border-steel-200 bg-white shadow-xs dark:border-steel-800 dark:bg-[#121f16]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-steel-100 bg-[#f8faf8] px-5 py-3.5 dark:border-steel-800 dark:bg-[#15251b]">
          <div>
            <h3 className="font-archivo text-sm font-bold uppercase tracking-wider text-ink-900 dark:text-white">
              ⚖️ Completed Deliveries &amp; Weighbridge Verification Settlement
            </h3>
            <p className="text-xs text-steel-500 dark:text-steel-400">
              Audit log of verified intake certificates, gross delivered weight, and settled commercial funds
            </p>
          </div>
          <span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">
            Total Settled: {formatINR(settlement.totalSettledRevenueINR)}
          </span>
        </div>

        {settlement.recentDeliveries.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-steel-200 bg-steel-50/50 text-[11px] font-bold uppercase tracking-wider text-steel-500 dark:border-steel-800 dark:bg-[#15251b] dark:text-steel-400">
                  <th className="py-3 px-4">Ticket / Load Ref</th>
                  <th className="py-3 px-4">Booking Ref</th>
                  <th className="py-3 px-4">Material</th>
                  <th className="py-3 px-4">Weighed Gross</th>
                  <th className="py-3 px-4">Accepted Net</th>
                  <th className="py-3 px-4">Rejected Variance</th>
                  <th className="py-3 px-4">Settled Amount (INR)</th>
                  <th className="py-3 px-4">Verification Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-steel-100 dark:divide-steel-800">
                {settlement.recentDeliveries.map((del) => (
                  <tr key={del.id} className="hover:bg-steel-50/50 dark:hover:bg-steel-800/20">
                    <td className="py-3 px-4 font-mono font-bold text-ink-900 dark:text-white">
                      {del.ticketRef}
                    </td>
                    <td className="py-3 px-4 font-mono text-steel-500">
                      <Link to={`/app/orders/${del.bookingId}`} className="hover:underline">
                        {del.bookingId}
                      </Link>
                    </td>
                    <td className="py-3 px-4 capitalize font-semibold text-ink-900 dark:text-white">
                      {materialTypeLabel(del.materialType)}
                    </td>
                    <td className="py-3 px-4 font-mono">{del.actualT} t</td>
                    <td className="py-3 px-4 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {del.acceptedT} t
                    </td>
                    <td className="py-3 px-4 font-mono text-rose-600">
                      {del.rejectedT > 0 ? `${del.rejectedT} t` : "0 t"}
                    </td>
                    <td className="py-3 px-4 font-mono font-bold text-ink-900 dark:text-white">
                      {formatINR(del.settledAmountINR)}
                    </td>
                    <td className="py-3 px-4 text-steel-500">
                      {formatDate(del.verifiedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-8 text-center text-xs text-steel-500 dark:text-steel-400">
            No gate weighbridge verification records logged yet.
          </p>
        )}
      </section>
    </div>
  );
}
