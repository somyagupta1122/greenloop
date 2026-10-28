import { useState, useRef, useEffect } from "react";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import { useAuth } from "@/context/AuthContext.helpers";
import {
  generateProviderAssistantResponse,
  type ProviderAssistantMessage,
  type ExtractedListingInput,
} from "@shared/domain/providerAssistant";
import { formatINRPerT, materialTypeLabel } from "@/utils";
import type { MaterialPassport } from "@shared/domain/types";
import { Link } from "react-router";

interface ProviderSmartChatbotProps {
  initialPrompt?: string;
  onOpenPriceAdvisor?: (materialId?: string) => void;
  fullScreen?: boolean;
}

export default function ProviderSmartChatbot({
  initialPrompt,
  onOpenPriceAdvisor,
  fullScreen = false,
}: ProviderSmartChatbotProps) {
  const { dataset, addMaterialAction, updateMaterialAction, setMaterialListingStatusAction } = useGreenLoopStore();
  const { user } = useAuth();

  const [inputMessage, setInputMessage] = useState(initialPrompt || "");
  const [messages, setMessages] = useState<ProviderAssistantMessage[]>(() => {
    const greeting = generateProviderAssistantResponse("hello", dataset, user ? { id: user.id, name: user.name, email: user.email } : undefined);
    return [greeting];
  });
  const [isProcessing, setIsProcessing] = useState(false);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isProcessing]);

  // Handle sending a message
  const handleSendMessage = (textToSend?: string) => {
    const text = (textToSend || inputMessage).trim();
    if (!text || isProcessing) return;

    const userMsg: ProviderAssistantMessage = {
      id: `usr-${Date.now()}`,
      sender: "user",
      text,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputMessage("");
    setIsProcessing(true);

    setTimeout(() => {
      const response = generateProviderAssistantResponse(
        text,
        dataset,
        user ? { id: user.id, name: user.name, email: user.email } : undefined
      );
      setMessages((prev) => [...prev, response]);
      setIsProcessing(false);
    }, 250);
  };

  // Execute direct listing creation from card
  const handleCreateListing = async (draft: ExtractedListingInput) => {
    setIsProcessing(true);
    try {
      const projects = dataset.projects || [];
      const project = projects.find((p) => p.id === draft.projectId) || projects[0];

      if (!project) {
        setActionSuccess("Please ensure at least one active project exists first.");
        return;
      }

      const qty = draft.quantityT || 10;
      const res = await addMaterialAction({
        projectId: project.id,
        name: draft.name || `Grade ${draft.grade || "A"} ${materialTypeLabel(draft.materialType || "concrete")}`,
        type: (draft.materialType || "concrete") as any,
        quantityT: qty,
        quantityRangeT: [Math.round(qty * 0.9 * 10) / 10, Math.round(qty * 1.1 * 10) / 10],
        confidence: 0.95,
        grade: draft.grade || "A",
        condition: draft.condition || "good",
        pricePerT: draft.pricePerT ?? 1000,
        listingStatus: draft.listingStatus || "published",
        allowNegotiation: draft.allowNegotiation ?? true,
        isQuickPublished: draft.isQuickPublished ?? false,
        evidence: [],
      });

      if (res && typeof res === "object" && "id" in res) {
        const createdMat = res as MaterialPassport;
        setActionSuccess(`Listing created successfully for ${createdMat.name || createdMat.type} (#${createdMat.id})!`);
        // Append confirmation assistant message
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `✅ **Listing Published Successfully!**\n\nYour listing for **${createdMat.quantityT} tonnes of ${createdMat.name || createdMat.type}** is now live in the GreenLoop circular marketplace at **₹${(createdMat.pricePerT ?? 0).toLocaleString("en-IN")}/t**.\n\n• **Passport ID**: \`${createdMat.id}\`\n• **Status**: ${createdMat.listingStatus || "published"}\n• **Project**: ${project.name}`,
            card: {
              type: "listing_item",
              material: createdMat,
            },
            quickReplies: [
              "Create another listing",
              "Check matching buyer demands",
              "View inventory summary",
            ],
          },
        ]);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  // Execute listing status update (publish / archive)
  const handleUpdateStatus = async (materialId: string, status: "draft" | "published" | "paused" | "archived") => {
    setIsProcessing(true);
    try {
      const ok = await setMaterialListingStatusAction(materialId, status);
      if (ok !== false) {
        const label = status === "published" ? "published live" : status === "archived" ? "archived" : status;
        setActionSuccess(`Material #${materialId} has been ${label}!`);
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `✅ **Status Updated**: Material listing \`${materialId}\` is now **${status.toUpperCase()}**.`,
            quickReplies: ["View my inventory", "Check buyer demand", "Price advisor"],
          },
        ]);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  // Execute price update
  const handleUpdatePrice = async (materialId: string, pricePerT: number) => {
    const targetMat = dataset.materials.find((m) => m.id === materialId);
    if (!targetMat) return;
    setIsProcessing(true);
    try {
      const ok = await updateMaterialAction(materialId, {
        type: targetMat.type,
        quantityT: targetMat.quantityT,
        condition: targetMat.condition,
        grade: targetMat.grade,
        surveyNotes: targetMat.surveyNotes || "",
        pricePerT,
        availableFrom: targetMat.availableFrom || null,
        allowNegotiation: targetMat.allowNegotiation,
        isQuickPublished: targetMat.isQuickPublished,
      });
      if (ok !== false) {
        setActionSuccess(`Price updated to ₹${pricePerT.toLocaleString("en-IN")}/t on material #${materialId}!`);
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `✅ **Price Updated**: Unit price for listing \`${materialId}\` has been set to **₹${pricePerT.toLocaleString("en-IN")}/tonne**.`,
            quickReplies: ["View my inventory", "Show buyer demands"],
          },
        ]);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className={`flex flex-col rounded-2xl border border-steel-200 bg-white shadow-xs dark:border-steel-800 dark:bg-[#121f16] ${fullScreen ? "h-[700px]" : "h-[620px]"}`}>
      {/* Chat Header */}
      <div className="flex items-center justify-between border-b border-steel-100 bg-[#f8faf8] px-5 py-3.5 dark:border-steel-800 dark:bg-[#15251b] rounded-t-2xl">
        <div className="flex items-center gap-3">
          <span className="flex size-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400 font-bold text-base">
            🤖
          </span>
          <div>
            <h3 className="font-archivo text-sm font-bold uppercase tracking-wider text-ink-900 dark:text-white">
              GreenLoop Provider Smart Assistant
            </h3>
            <p className="text-[11px] text-steel-500 dark:text-steel-400">
              Conversational listing creator, price advisor, and inventory manager connected to live APIs
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
            <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Live Database Connected
          </span>
        </div>
      </div>

      {/* Action Notification */}
      {actionSuccess && (
        <div className="flex items-center justify-between bg-emerald-500 px-4 py-2 text-xs font-semibold text-white">
          <span>{actionSuccess}</span>
          <button type="button" onClick={() => setActionSuccess(null)} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* Messages Stream */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.sender === "user" ? "items-end" : "items-start"}`}
          >
            {/* Bubble */}
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed sm:max-w-[75%] ${
                msg.sender === "user"
                  ? "bg-[#1f422e] text-white shadow-2xs rounded-br-none"
                  : "border border-steel-200 bg-[#fbfbf9] text-ink-900 shadow-2xs dark:border-steel-800 dark:bg-[#15241b] dark:text-white rounded-bl-none"
              }`}
            >
              <div className="whitespace-pre-wrap">{msg.text}</div>
            </div>

            {/* Embedded Action Card */}
            {msg.card && (
              <div className="mt-3 w-full max-w-[90%] sm:max-w-[80%]">
                {/* 1. Listing Draft Card */}
                {msg.card.type === "listing_draft" && msg.card.draftData && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/50 p-4 shadow-sm dark:border-emerald-500/20 dark:bg-emerald-950/20">
                    <div className="flex items-center justify-between border-b border-emerald-500/20 pb-2.5">
                      <span className="font-archivo text-xs font-bold uppercase tracking-wider text-emerald-950 dark:text-emerald-200">
                        📋 Proposed Listing Draft
                      </span>
                      {msg.card.draftData.isQuickPublished && (
                        <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-black text-amber-700 dark:text-amber-300">
                          ⚡ Fixed Price
                        </span>
                      )}
                    </div>

                    <div className="my-3 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-[11px] text-steel-500 dark:text-steel-400">Material:</span>
                        <p className="font-semibold text-ink-900 dark:text-white">
                          {msg.card.draftData.name || materialTypeLabel(msg.card.draftData.materialType || "concrete")}
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-steel-500 dark:text-steel-400">Quantity:</span>
                        <p className="font-semibold text-ink-900 dark:text-white">
                          {msg.card.draftData.quantityT} tonnes (Grade {msg.card.draftData.grade})
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-steel-500 dark:text-steel-400">Target Price:</span>
                        <p className="font-archivo text-sm font-bold text-emerald-700 dark:text-emerald-400">
                          ₹{(msg.card.draftData.pricePerT ?? 1000).toLocaleString("en-IN")}/tonne
                        </p>
                      </div>
                      <div>
                        <span className="text-[11px] text-steel-500 dark:text-steel-400">Total Est. Value:</span>
                        <p className="font-semibold text-ink-900 dark:text-white">
                          ₹{((msg.card.draftData.quantityT || 10) * (msg.card.draftData.pricePerT || 1000)).toLocaleString("en-IN")}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleCreateListing(msg.card!.draftData!)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1a3827] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white shadow-sm transition hover:bg-[#254f38] dark:bg-[#1f422e] dark:hover:bg-[#28573d]"
                      >
                        ✓ Confirm &amp; Create Listing
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCreateListing({ ...msg.card!.draftData!, isQuickPublished: true, allowNegotiation: false })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-white px-3 py-2 text-xs font-bold text-emerald-800 shadow-2xs transition hover:bg-emerald-50 dark:bg-[#132218] dark:text-emerald-300"
                      >
                        ⚡ Quick Publish (Fixed Price)
                      </button>
                    </div>
                  </div>
                )}

                {/* 2. Listing Item Card */}
                {msg.card.type === "listing_item" && msg.card.material && (
                  <div className="rounded-xl border border-steel-200 bg-white p-4 shadow-sm dark:border-steel-800 dark:bg-[#16251c]">
                    <div className="flex items-center justify-between border-b border-steel-100 pb-2 dark:border-steel-800">
                      <span className="font-archivo text-xs font-bold text-ink-900 dark:text-white">
                        {msg.card.material.name || materialTypeLabel(msg.card.material.type)}
                      </span>
                      <span className="rounded-full bg-steel-100 px-2 py-0.5 text-[10px] font-bold text-steel-700 dark:bg-steel-800 dark:text-steel-300">
                        {msg.card.material.listingStatus || "published"}
                      </span>
                    </div>

                    <div className="my-2.5 flex items-center justify-between text-xs">
                      <span className="text-steel-500 dark:text-steel-400">
                        {msg.card.material.quantityT} tonnes · Grade {msg.card.material.grade} · {msg.card.material.condition}
                      </span>
                      <span className="font-archivo font-bold text-emerald-700 dark:text-emerald-400">
                        ₹{(msg.card.material.pricePerT ?? 0).toLocaleString("en-IN")}/t
                      </span>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2">
                      <Link
                        to={`/app/passport/${msg.card.material.id}`}
                        className="rounded-lg border border-steel-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-steel-700 shadow-2xs hover:bg-steel-50 dark:border-steel-700 dark:bg-[#111e16] dark:text-white"
                      >
                        View Passport →
                      </Link>
                      {onOpenPriceAdvisor && (
                        <button
                          type="button"
                          onClick={() => onOpenPriceAdvisor(msg.card!.material!.id)}
                          className="rounded-lg border border-emerald-500/40 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300"
                        >
                          💡 Smart Price Advisor
                        </button>
                      )}
                      {msg.card.draftData?.pricePerT && msg.card.draftData.pricePerT !== msg.card.material.pricePerT && (
                        <button
                          type="button"
                          onClick={() => handleUpdatePrice(msg.card!.material!.id, msg.card!.draftData!.pricePerT!)}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                        >
                          Apply New Price (₹{msg.card.draftData.pricePerT.toLocaleString("en-IN")}/t)
                        </button>
                      )}
                      {msg.card.material.listingStatus !== "published" && (
                        <button
                          type="button"
                          onClick={() => handleUpdateStatus(msg.card!.material!.id, "published")}
                          className="rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800"
                        >
                          Publish Live
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* 3. Price Advisor Card */}
                {msg.card.type === "price_advisor" && msg.card.priceAdvice && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/40 p-4 text-white shadow-md">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                        💡 Price Recommendation
                      </span>
                      <span className="font-mono text-[11px] text-white/60">
                        {msg.card.priceAdvice.virginBenchmark?.source || "CPWD DSR Index"}
                      </span>
                    </div>

                    <div className="my-3 flex items-baseline gap-3">
                      <p className="font-archivo text-2xl font-extrabold text-[#00e599]">
                        ₹{msg.card.priceAdvice.recommendedRange.optimalPricePerT.toLocaleString("en-IN")}/t
                      </p>
                      <span className="text-xs text-white/70">
                        Range: ₹{msg.card.priceAdvice.recommendedRange.minPricePerT.toLocaleString("en-IN")} – ₹{msg.card.priceAdvice.recommendedRange.maxPricePerT.toLocaleString("en-IN")}/t
                      </span>
                    </div>

                    {onOpenPriceAdvisor && (
                      <button
                        type="button"
                        onClick={() => onOpenPriceAdvisor()}
                        className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/20"
                      >
                        Open Full Advisor Breakdown →
                      </button>
                    )}
                  </div>
                )}

                {/* 4. Demand Match Card */}
                {msg.card.type === "demand_match" && msg.card.matchingDemands && (
                  <div className="space-y-2">
                    {msg.card.matchingDemands.map((d) => (
                      <div key={d.id} className="flex items-center justify-between rounded-xl border border-steel-200 bg-white p-3 shadow-2xs dark:border-steel-800 dark:bg-[#16251c]">
                        <div>
                          <p className="text-xs font-semibold text-ink-900 dark:text-white">
                            {d.requiredT} tonnes {materialTypeLabel(d.materialType)}
                          </p>
                          <p className="text-[11px] text-steel-500 dark:text-steel-400">
                            Location: {d.location} · Budget: {d.budgetPerT ? formatINRPerT(d.budgetPerT) : "Negotiable"}
                          </p>
                        </div>
                        <Link
                          to={`/app/market-demand?view=demands&selected=${d.id}`}
                          className="rounded-lg bg-[#1a3827] px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-white hover:bg-[#254f38] dark:bg-[#1f422e]"
                        >
                          Send Offer →
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Quick Replies */}
            {msg.quickReplies && msg.quickReplies.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {msg.quickReplies.map((qr, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSendMessage(qr)}
                    className="rounded-full border border-steel-200 bg-white px-3 py-1 text-[11px] font-medium text-steel-700 shadow-2xs transition hover:border-emerald-500 hover:text-emerald-800 dark:border-steel-700 dark:bg-[#14231a] dark:text-steel-300 dark:hover:border-emerald-500 dark:hover:text-emerald-300"
                  >
                    {qr}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}

        {isProcessing && (
          <div className="flex items-center gap-2 text-xs text-steel-500 dark:text-steel-400">
            <span className="size-2 rounded-full bg-emerald-500 animate-ping" />
            Analyzing inventory and market benchmarks...
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="flex items-center gap-2 border-t border-steel-100 bg-[#f8faf8] p-3 dark:border-steel-800 dark:bg-[#15251b] rounded-b-2xl"
      >
        <input
          ref={inputRef}
          type="text"
          value={inputMessage}
          onChange={(e) => setInputMessage(e.target.value)}
          placeholder="e.g. 'Create listing for 20t concrete at ₹2,200', 'Price advice for steel'..."
          className="flex-1 rounded-xl border border-steel-300 bg-white px-3.5 py-2.5 text-xs text-ink-900 shadow-2xs focus:border-emerald-500 focus:outline-none dark:border-steel-700 dark:bg-[#111e16] dark:text-white"
        />
        <button
          type="submit"
          disabled={!inputMessage.trim() || isProcessing}
          className="rounded-xl bg-[#1a3827] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white shadow-sm transition hover:bg-[#254f38] disabled:opacity-50 dark:bg-[#1f422e] dark:hover:bg-[#28573d]"
        >
          Send
        </button>
      </form>
    </div>
  );
}
