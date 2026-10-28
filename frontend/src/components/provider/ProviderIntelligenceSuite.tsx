import { useState } from "react";
import ProviderAnalyticsPanel from "./ProviderAnalyticsPanel";
import ProviderPriceAdvisor from "./ProviderPriceAdvisor";
import ProviderChatbot from "./ProviderChatbot";

const TABS = [
  { id: "analytics", label: "Analytics", description: "Live listings, demand, offers and verified transactions" },
  { id: "price", label: "Price Advisor", description: "Evidence-backed range, sources and manual override" },
  { id: "assistant", label: "Assistant", description: "Create, edit and manage listings by conversation" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export default function ProviderIntelligenceSuite() {
  const [active, setActive] = useState<TabId>("analytics");
  return (
    <section className="rounded-2xl border border-steel-200 bg-[#f8faf8] p-3 shadow-xs dark:border-steel-800 dark:bg-[#0f1a13] sm:p-4">
      <header className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="eyebrow-label text-emerald-700 dark:text-emerald-300">Provider intelligence</p>
          <h2 className="mt-0.5 font-archivo text-xl font-bold tracking-tight text-ink-900 dark:text-white sm:text-2xl">Sell smarter with your own data</h2>
          <p className="mt-1 max-w-3xl text-xs leading-5 text-steel-500 dark:text-steel-400">Analytics, pricing, and listing operations are connected to the authenticated provider database. No sample listings or invented market prices are used.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300"><span className="size-1.5 rounded-full bg-emerald-500" />Live database</span>
      </header>

      <div className="mb-3 flex gap-1 overflow-x-auto rounded-xl border border-steel-200 bg-white p-1 dark:border-steel-800 dark:bg-[#121f16] sm:w-max">
        {TABS.map(tab => <button key={tab.id} type="button" onClick={() => setActive(tab.id)} title={tab.description} className={`min-h-9 shrink-0 rounded-lg px-3.5 text-xs font-semibold transition ${active === tab.id ? "bg-[#1f422e] text-white shadow-sm" : "text-steel-600 hover:bg-steel-50 dark:text-steel-300 dark:hover:bg-white/5"}`}>{tab.label}</button>)}
      </div>

      {active === "analytics" && <ProviderAnalyticsPanel />}
      {active === "price" && <ProviderPriceAdvisor />}
      {active === "assistant" && <ProviderChatbot />}
    </section>
  );
}
