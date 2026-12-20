import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { api } from "@/lib/api";
import { useAuth } from "@/context/AuthContext.helpers";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import type { PriceAdvice } from "@/types/providerIntelligence";
import type { MaterialPassport } from "@shared/domain/types";
import { formatDate, formatINR, formatINRPerT, materialTypeLabel } from "@/utils";

const CONFIDENCE_STYLE: Record<string, string> = {
  high: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200",
  medium: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
  low: "bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-200",
  unavailable: "bg-steel-100 text-steel-700 dark:bg-steel-800 dark:text-steel-200",
};

const field = "mt-1 min-h-10 w-full rounded-lg border border-steel-300 bg-white px-3 text-sm text-ink-900 outline-none focus:border-emerald-600 dark:border-steel-700 dark:bg-[#17251d] dark:text-white";
const dateText = (value: string | null) => !value ? "date unavailable" : /^\d{4}-\d{2}-\d{2}/.test(value) ? formatDate(value) : value;

export default function ProviderPriceAdvisor() {
  const { user } = useAuth();
  const { dataset, updateMaterialAction } = useGreenLoopStore();
  const ownListings = useMemo(() => dataset.materials.filter(material => !material.archivedAt), [dataset.materials]);
  const [materialId, setMaterialId] = useState("");
  const [materialType, setMaterialType] = useState("concrete");
  const [quantityT, setQuantityT] = useState("10");
  const [grade, setGrade] = useState<"A" | "B" | "C">("A");
  const [condition, setCondition] = useState<"good" | "fair" | "poor">("good");
  const [location, setLocation] = useState(user?.location || user?.organization || "");
  const [availableFrom, setAvailableFrom] = useState("");
  const [advice, setAdvice] = useState<PriceAdvice>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [manualPrice, setManualPrice] = useState("");
  const [applyMessage, setApplyMessage] = useState("");
  const requestId = useRef(0);

  const selectedListing: MaterialPassport | undefined = ownListings.find(material => material.id === materialId);

  useEffect(() => {
    if (!selectedListing) return;
    setMaterialType(selectedListing.type);
    setQuantityT(String(selectedListing.quantityT));
    setGrade(selectedListing.grade);
    setCondition(selectedListing.condition);
    setAvailableFrom(selectedListing.availableFrom || "");
    setManualPrice(selectedListing.pricePerT != null ? String(selectedListing.pricePerT) : "");
  }, [selectedListing]);

  const calculate = useCallback(async () => {
    if (!materialType.trim() || !Number(quantityT) || !location.trim()) {
      setError("Enter a material type, a positive quantity, and the listing location.");
      return;
    }
    const current = ++requestId.current;
    setLoading(true);
    setError("");
    setApplyMessage("");
    try {
      const result = await api<{ advice: PriceAdvice }>("/provider/price-advice", "POST", {
        materialType,
        quantityT: Number(quantityT),
        grade,
        condition,
        location: location.trim(),
        ...(availableFrom ? { availableFrom } : {}),
        ...(materialId ? { materialId } : {}),
      });
      if (current !== requestId.current) return;
      setAdvice(result.advice);
      if (result.advice.range) setManualPrice(previous => previous.trim() ? previous : String(result.advice.range!.median));
    } catch (cause) {
      if (current !== requestId.current) return;
      setError(cause instanceof Error ? cause.message : "Could not calculate a price recommendation.");
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [availableFrom, condition, grade, location, materialId, materialType, quantityT]);

  useEffect(() => {
    if (!location.trim() || !materialType.trim() || !Number(quantityT)) return;
    const timer = window.setTimeout(() => { void calculate(); }, 600);
    return () => window.clearTimeout(timer);
    // The setter intentionally recalculates whenever a material field changes.
  }, [availableFrom, condition, grade, location, materialId, materialType, quantityT, calculate]);

  const applyPrice = async () => {
    setApplyMessage("");
    if (!selectedListing) {
      setApplyMessage("Select one of your saved listings to apply this price. For a new listing, use the Assistant or the New Survey form with this price.");
      return;
    }
    const price = Number(manualPrice);
    if (!Number.isFinite(price) || price <= 0) {
      setApplyMessage("Enter a positive asking price first.");
      return;
    }
    const ok = await updateMaterialAction(selectedListing.id, {
      type: selectedListing.type,
      quantityT: selectedListing.quantityT,
      condition: selectedListing.condition,
      grade: selectedListing.grade,
      surveyNotes: selectedListing.surveyNotes ?? "",
      pricePerT: price,
      availableFrom: selectedListing.availableFrom ?? null,
    });
    setApplyMessage(ok ? `Updated ${selectedListing.id} to ${formatINRPerT(price)}.` : "The price could not be applied. The listing may be linked to an order or an auction.");
  };

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-archivo text-lg font-bold text-ink-900 dark:text-white">Smart price advisor</h3>
        <p className="mt-0.5 text-xs text-steel-500 dark:text-steel-400">Uses live GreenLoop listings, receiver budgets, optional public market quotes, and the selected quality, quantity, and location. It never fills missing prices with invented values.</p>
      </div>

      <div className="grid gap-3 xl:grid-cols-[0.9fr_1.1fr]">
        <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Listing details</h4>
            <span className="rounded-full bg-steel-100 px-2 py-0.5 text-[10px] font-semibold text-steel-600 dark:bg-steel-800 dark:text-steel-300">Recalculates on change</span>
          </div>
          <div className="mt-3 space-y-2.5">
            <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Saved listing (optional)
              <select className={field} value={materialId} onChange={event => setMaterialId(event.target.value)}>
                <option value="">New listing / ad hoc estimate</option>
                {ownListings.map(material => <option key={material.id} value={material.id}>{material.id} · {materialTypeLabel(material.type)} · {material.quantityT} t</option>)}
              </select>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Material type
                <input className={field} value={materialType} maxLength={40} onChange={event => setMaterialType(event.target.value)} placeholder="e.g. concrete" />
              </label>
              <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Quantity (tonnes)
                <input className={field} type="number" min="0.1" step="0.1" value={quantityT} onChange={event => setQuantityT(event.target.value)} />
              </label>
              <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Grade
                <select className={field} value={grade} onChange={event => setGrade(event.target.value as "A" | "B" | "C")}><option>A</option><option>B</option><option>C</option></select>
              </label>
              <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Condition
                <select className={field} value={condition} onChange={event => setCondition(event.target.value as "good" | "fair" | "poor")}><option value="good">Good</option><option value="fair">Fair</option><option value="poor">Poor</option></select>
              </label>
            </div>
            <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Location
              <input className={field} value={location} maxLength={250} onChange={event => setLocation(event.target.value)} placeholder="City or site" />
            </label>
            <label className="block text-xs font-semibold text-steel-700 dark:text-steel-300">Available from (optional)
              <input className={field} type="date" value={availableFrom} onChange={event => setAvailableFrom(event.target.value)} />
            </label>
            <button type="button" onClick={() => void calculate()} disabled={loading} className="inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#164b2d] px-4 text-xs font-bold text-white transition hover:bg-[#22633e] disabled:opacity-50 dark:bg-emerald-700 dark:hover:bg-emerald-600">
              {loading ? "Calculating from live records…" : "Recalculate recommendation"}
            </button>
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
          </div>
        </section>

        <section className="space-y-3">
          <div className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Recommended selling range</h4>
              <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${CONFIDENCE_STYLE[advice?.confidence ?? "unavailable"]}`}>{advice?.confidence ?? "waiting"}</span>
            </div>
            {advice?.range ? (
              <>
                <p className="mt-2 font-archivo text-2xl font-bold text-ink-900 dark:text-white">{formatINRPerT(advice.range.low)} <span className="text-sm font-medium text-steel-400">to</span> {formatINRPerT(advice.range.high)}</p>
                <p className="mt-1 text-xs text-steel-500 dark:text-steel-400">Median {formatINRPerT(advice.range.median)} · {advice.sourceCount} source{advice.sourceCount === 1 ? "" : "s"} · ex-works, INR per tonne</p>
              </>
            ) : (
              <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-100">
                <p className="font-bold">No reliable price range is available for these filters.</p>
                <p className="mt-1">No explicit listing, demand-budget, or public quote currently supports a number. Enter your own price below after reviewing the demand and evidence.</p>
              </div>
            )}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div className="rounded-lg bg-steel-50 p-2.5 dark:bg-steel-900/60"><p className="text-[10px] uppercase tracking-wide text-steel-500">Open receiver demand</p><p className="mt-0.5 font-archivo text-base font-bold">{advice?.demand.openDemandT.toFixed(1) ?? "—"} t</p><p className="text-[10px] text-steel-400">{advice?.demand.openDemandCount ?? 0} request(s)</p></div>
              <div className="rounded-lg bg-steel-50 p-2.5 dark:bg-steel-900/60"><p className="text-[10px] uppercase tracking-wide text-steel-500">Receiver budget median</p><p className="mt-0.5 font-archivo text-base font-bold">{advice?.demand.medianBudgetPerT ? formatINRPerT(advice.demand.medianBudgetPerT) : "Not stated"}</p><p className="text-[10px] text-steel-400">Real open demand records</p></div>
            </div>
            {advice?.transport && (
              <div className="mt-2 rounded-lg border border-steel-100 bg-steel-50/60 p-2.5 text-[11px] text-steel-600 dark:border-steel-800 dark:bg-steel-900/40 dark:text-steel-300">
                {advice.transport.status === "estimated" ? <>Estimated freight to the nearest receiver with coordinates: <strong>{formatINRPerT(advice.transport.freightPerT ?? 0)}</strong> over {advice.transport.distanceKm} km. {advice.transport.note}</> : advice.transport.reason}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20">
            <h4 className="font-archivo text-sm font-bold text-emerald-950 dark:text-emerald-100">Your asking price</h4>
            <p className="mt-0.5 text-[11px] text-emerald-900/70 dark:text-emerald-200/80">Use the suggested price, edit it, or enter your own. The recommendation is not saved until you apply it.</p>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="min-w-40 flex-1 text-xs font-semibold text-emerald-950 dark:text-emerald-100">₹ per tonne
                <input className={field} type="number" min="0" step="10" value={manualPrice} onChange={event => setManualPrice(event.target.value)} placeholder="Enter your price" />
              </label>
              <button type="button" disabled={!advice?.range} onClick={() => advice?.range && setManualPrice(String(advice.range.median))} className="min-h-10 rounded-lg border border-emerald-300 bg-white px-3 text-xs font-semibold text-emerald-900 disabled:opacity-40 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">Use median</button>
              <button type="button" onClick={() => void applyPrice()} disabled={!manualPrice} className="min-h-10 rounded-lg bg-emerald-800 px-3 text-xs font-bold text-white disabled:opacity-40 dark:bg-emerald-600">Apply to listing</button>
            </div>
            {applyMessage && <p className="mt-2 text-xs text-emerald-900 dark:text-emerald-200">{applyMessage}</p>}
            {!selectedListing && <p className="mt-1.5 text-[10px] text-emerald-900/70 dark:text-emerald-200/70">Select a saved listing to apply the price directly, or use this number in the Assistant / New Survey form.</p>}
          </div>
        </section>
      </div>

      {advice && (
        <div className="grid gap-3 xl:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
            <div className="flex items-center justify-between gap-2"><h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Evidence & sources</h4><span className="text-[10px] text-steel-400">{advice.sources.length} records</span></div>
            <p className="mt-1 text-[11px] text-steel-500 dark:text-steel-400">Only explicit prices with a currency and weight unit are used. Internal rows link to the actual GreenLoop record; external rows open the cited page.</p>
            <div className="mt-3 space-y-2">
              {advice.sources.length ? advice.sources.map((source, index) => {
                const content = <><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs font-semibold text-ink-900 dark:text-white">{source.title}</span><span className="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">{formatINRPerT(source.pricePerT)}</span></div><p className="mt-0.5 text-[10px] text-steel-500 dark:text-steel-400">{source.type === "external_market" ? "External market quote" : source.type === "greenloop_demand" ? "GreenLoop receiver budget" : "GreenLoop listing"} · {source.originalUnit !== "tonne" ? `${formatINR(source.originalPrice)}/${source.originalUnit} → ` : ""}{dateText(source.date)} · {source.dateBasis ?? "date basis not supplied"}</p>{source.location && <p className="text-[10px] text-steel-400">{source.location}</p>}{source.note && <p className="text-[10px] text-amber-700 dark:text-amber-300">{source.note}</p>}</>;
                if (!source.url) return <div key={`${source.title}-${index}`} className="rounded-lg border border-steel-100 p-2.5 dark:border-steel-800">{content}</div>;
                if (source.type === "external_market") return <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noreferrer" className="block rounded-lg border border-steel-100 p-2.5 transition hover:border-emerald-400 dark:border-steel-800">{content}</a>;
                return <Link key={`${source.url}-${index}`} to={source.url} className="block rounded-lg border border-steel-100 p-2.5 transition hover:border-emerald-400 dark:border-steel-800">{content}</Link>;
              }) : <p className="rounded-lg border border-dashed border-steel-200 px-3 py-5 text-center text-xs text-steel-500 dark:border-steel-800">No priced source qualified. Manual pricing remains available.</p>}
            </div>
          </section>

          <section className="rounded-xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
            <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">How this was calculated</h4>
            <ul className="mt-2 list-disc space-y-1.5 ps-4 text-[11px] leading-5 text-steel-600 dark:text-steel-300">{advice.reasoning.map((item, index) => <li key={index}>{item}</li>)}</ul>
            <div className="mt-3 border-t border-steel-100 pt-2 dark:border-steel-800">
              <p className="text-[10px] font-bold uppercase tracking-wide text-steel-500">Limits</p>
              <ul className="mt-1 list-disc space-y-1 ps-4 text-[10px] leading-4 text-steel-500 dark:text-steel-400">{advice.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </div>
            <div className="mt-3 rounded-lg bg-steel-50 p-2 text-[10px] leading-4 text-steel-500 dark:bg-steel-900/60 dark:text-steel-400">
              External search: {advice.external.status}. {advice.external.reason ?? "Quotes were parsed only when a currency and supported unit appeared in the result."}<br />Retrieved {formatDate(advice.external.retrievedAt)} · query “{advice.external.query}”.
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
