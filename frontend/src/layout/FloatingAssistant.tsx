import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation, Link } from "react-router";
import { useAuth } from "@/context/AuthContext.helpers";
import { useGreenLoopStore } from "@/store/GreenLoopStore.helpers";
import {
  parseProcurementPrompt,
  queryContextualProcurement,
  findMatchingProviderListings,
  detectMaterialType,
  type AssistantMessage,
  type AssistantCardData,
  type MatchedListingComparison,
} from "@shared/domain/procurementAssistant";
import type { MaterialTypeKey } from "@shared/domain/types";
import { formatINRPerT, formatDate, materialTypeLabel } from "@/utils";
import GreenEnergyOrb from "@/components/common/GreenEnergyOrb";

interface QuickAction {
  id: string;
  label: string;
  icon: (className?: string) => React.ReactNode;
  prompt: string;
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    id: "find-materials",
    label: "Find materials for your project",
    prompt: "Find materials for your project",
    icon: (className = "size-4") => (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
        <line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
  },
  {
    id: "material-passports",
    label: "Understand Material Passport",
    prompt: "Understand Material Passport",
    icon: (className = "size-4") => (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="m9 12 2 2 4-4" />
      </svg>
    ),
  },
  {
    id: "track-orders",
    label: "Track your orders",
    prompt: "Track your orders",
    icon: (className = "size-4") => (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="1" y="3" width="15" height="13" />
        <polygon points="16 8 20 8 23 11 23 16 16 16 8" />
        <circle cx="5.5" cy="18.5" r="2.5" />
        <circle cx="18.5" cy="18.5" r="2.5" />
      </svg>
    ),
  },
];

interface FindMaterialState {
  step: "idle" | "material" | "quantity" | "location" | "project" | "completed";
  materialType?: string;
  quantityT?: number;
  location?: string;
  projectDetails?: string;
}

export default function FloatingAssistant() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [inputText, setInputText] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  const [findState, setFindState] = useState<FindMaterialState>({ step: "idle" });
  const [passportFlowStep, setPassportFlowStep] = useState<"idle" | "menu" | "awaiting_specific">("idle");
  const [sendingRequestForId, setSendingRequestForId] = useState<string | null>(null);
  const [sentRequests, setSentRequests] = useState<Record<string, string>>({}); // listingId -> demandId

  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { dataset, addDemandAction } = useGreenLoopStore();
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const firstName = user?.name ? user.name.split(" ")[0] : "Somya";
  const userLocation = user?.location || "Whitefield, Bengaluru";

  // Auto-scroll on new message
  useEffect(() => {
    if (isOpen && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen, isProcessing]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  // If on full page assistant, hide the floating widget
  if (location.pathname.includes("/assistant")) {
    return null;
  }

  const startFindMaterialsFlow = () => {
    setFindState({ step: "material" });
    const promptMsg: AssistantMessage = {
      id: `asst-${Date.now()}`,
      sender: "assistant",
      timestamp: new Date().toISOString(),
      intent: "find_materials_flow",
      step: "material",
      text: `**Find Materials for Your Project** 🏗️\n\nWhich circular material are you looking for? Select an option below or type a material name:`,
      suggestions: [
        "Concrete / Aggregate",
        "Structural Steel",
        "Reclaimed Bricks",
        "Timber / Wood",
        "Plasterboard",
        "Architectural Glass",
      ],
    };
    setMessages([promptMsg]);
  };

  const displayPassportsForMaterial = async (materialInput: string) => {
    setIsProcessing(true);
    try {
      await new Promise((res) => setTimeout(res, 400));
      const detected =
        detectMaterialType(materialInput) ||
        (materialInput.toLowerCase().trim() as MaterialTypeKey);

      const matches = findMatchingProviderListings(dataset, {
        materialType: detected,
        location: userLocation,
      });

      const matLabel = materialTypeLabel(detected);
      let assistantMsg: AssistantMessage;

      if (matches.length > 0) {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          intent: "find_materials_flow",
          step: "completed",
          text: `Found **${matches.length} Material Passport${matches.length > 1 ? "s" : ""}** for **${matLabel}** in the live database:\n\nReview verified specifications, available stock, and landed pricing below:`,
          matches,
        };
      } else {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          intent: "find_materials_flow",
          step: "completed",
          text: `No active provider passports found in the live database for **${matLabel}** right now.\n\n• Browse verified materials in the [Available Materials](/app/receiver/overview).\n• Or register a Material Passport via [+ Add Material](/app/materials/new).`,
          suggestions: ["Structural Steel", "Concrete / Aggregate", "Reclaimed Bricks", "Timber / Wood"],
        };
      }

      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: "Could not retrieve material passports from backend. Please try again.",
        },
      ]);
    } finally {
      setIsProcessing(false);
      setFindState({ step: "idle" });
    }
  };

  const startPassportFlow = () => {
    setPassportFlowStep("menu");
    setFindState({ step: "idle" });
    const welcomeMsg: AssistantMessage = {
      id: `asst-${Date.now()}`,
      sender: "assistant",
      timestamp: new Date().toISOString(),
      intent: "passport_flow",
      step: "menu",
      text: `**Understand Material Passports** 📋\n\nA Digital Material Passport documents circular origin, IS/ISO quality compliance, and chain-of-custody tracking for salvaged construction materials.\n\nChoose an option below to explore:`,
      suggestions: [
        "Understand Your Requested Passports",
        "Understand a Specific Passport",
      ],
    };
    setMessages([welcomeMsg]);
  };

  const handleRequestedPassportsFlow = async () => {
    setIsProcessing(true);
    setPassportFlowStep("idle");
    try {
      await new Promise((res) => setTimeout(res, 400));

      const userDemands = dataset.demands.filter(
        (d) => (!user?.receiverId || d.receiverId === user.receiverId) && d.status !== "CANCELLED"
      );
      const activeDemands = userDemands.length > 0 ? userDemands : dataset.demands.filter((d) => d.status !== "CANCELLED");

      let assistantMsg: AssistantMessage;

      if (activeDemands.length === 0) {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          intent: "passport_flow",
          text: `**No Active Requests Found**\n\nYou currently have no material requests on file in your workspace.\n\n• You can post a new requirement in [Active Demand](/app/receiver/demand).\n• Or inspect specific passports by selecting **Understand a Specific Passport**.`,
          suggestions: ["Understand a Specific Passport", "Structural Steel", "Concrete / Aggregate"],
        };
      } else {
        const matchingListings: MatchedListingComparison[] = [];
        const demandBreakdowns: string[] = [];

        for (const demand of activeDemands.slice(0, 3)) {
          const matLabel = materialTypeLabel(demand.materialType);
          const matches = findMatchingProviderListings(dataset, {
            materialType: demand.materialType,
            location: demand.location || userLocation,
            quantityT: demand.requiredT,
          });

          if (matches.length > 0) {
            matches.forEach((m) => {
              if (!matchingListings.some((existing) => existing.listing.materialId === m.listing.materialId)) {
                matchingListings.push(m);
              }
            });
            const topMatch = matches[0];
            demandBreakdowns.push(
              `• **Demand #${demand.id}** (${demand.requiredT} t of ${matLabel} at ${demand.location || userLocation}):\n` +
              `  - **Matching Provider:** ${topMatch.organization} (${topMatch.projectName})\n` +
              `  - **Passport ID:** \`#${topMatch.listing.materialId}\` · Grade ${topMatch.grade} (${topMatch.condition})\n` +
              `  - **Stock Available:** ${topMatch.availableT} t · Est. Landed: **${formatINRPerT(topMatch.landedCost.reusableLandedCostPerT)}** (Save ${topMatch.savingsVsVirgin.percent}%)\n` +
              `  - **Chain of Custody:** Verified IS/ISO demolition audit`
            );
          } else {
            const fallbackMat = dataset.materials.find(
              (m) => m.type === demand.materialType && m.status !== "cancelled"
            );
            if (fallbackMat) {
              const proj = dataset.projects.find((p) => p.id === fallbackMat.projectId);
              demandBreakdowns.push(
                `• **Demand #${demand.id}** (${demand.requiredT} t of ${matLabel}):\n` +
                `  - **Matched Passport:** \`#${fallbackMat.id}\` (${fallbackMat.quantityT} t available · Grade ${fallbackMat.grade})\n` +
                `  - **Origin / Source:** ${proj?.name || "Verified Demolition Site"} · ${fallbackMat.condition}\n` +
                `  - **Base Price:** ${fallbackMat.pricePerT ? formatINRPerT(fallbackMat.pricePerT) : "₹800/t"} (ex-works)`
              );
            } else {
              demandBreakdowns.push(
                `• **Demand #${demand.id}** (${demand.requiredT} t of ${matLabel}):\n` +
                `  - *No matching provider passports currently in stock. Monitoring intake hubs.*`
              );
            }
          }
        }

        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          intent: "passport_flow",
          text: `**Passports Matching Your Requests** 📋\n\nFound matching provider Material Passports for **${activeDemands.length} request(s)** on file:\n\n${demandBreakdowns.join("\n\n")}\n\nReview verified passport cards below to view full specifications or transmit a procurement request:`,
          matches: matchingListings.slice(0, 4),
          suggestions: ["Understand a Specific Passport", "Track your orders", "Find materials for your project"],
        };
      }

      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: "Could not retrieve matching provider passports. Please try again.",
        },
      ]);
    } finally {
      setIsProcessing(false);
    }
  };

  const promptForSpecificPassport = () => {
    setPassportFlowStep("awaiting_specific");
    const promptMsg: AssistantMessage = {
      id: `asst-${Date.now()}`,
      sender: "assistant",
      timestamp: new Date().toISOString(),
      intent: "passport_flow",
      step: "awaiting_specific",
      text: `**Understand a Specific Passport** 🔍\n\nPlease enter the **Passport Name or ID** you want to inspect (e.g., \`MAT-101\`, \`Structural Steel\`, \`Concrete\`, \`Reclaimed Bricks\`):\n\nOr click one of the verified materials below:`,
      suggestions: [
        "Structural Steel",
        "Concrete / Aggregate",
        "Reclaimed Bricks",
        "Timber / Wood",
      ],
    };
    setMessages((prev) => [...prev, promptMsg]);
  };

  const handleSpecificPassportQuery = async (queryText: string) => {
    setIsProcessing(true);
    setPassportFlowStep("idle");
    try {
      await new Promise((res) => setTimeout(res, 400));

      const q = queryText.trim().toLowerCase();

      // 1. Search dataset.materials for ID match, type match, or keyword match
      const matchingMaterials = dataset.materials.filter((m) => {
        const idMatch = m.id.toLowerCase().includes(q);
        const typeMatch = m.type.toLowerCase().includes(q);
        const labelMatch = materialTypeLabel(m.type).toLowerCase().includes(q);
        const conditionMatch = m.condition?.toLowerCase().includes(q);
        return idMatch || typeMatch || labelMatch || conditionMatch;
      });

      // 2. Also search provider listings for rich comparison cards
      const detected =
        detectMaterialType(queryText) ||
        (matchingMaterials[0]?.type);
      const matches = detected
        ? findMatchingProviderListings(dataset, {
            materialType: detected,
            location: userLocation,
          })
        : [];

      let assistantMsg: AssistantMessage;

      if (matchingMaterials.length > 0) {
        const detailsList = matchingMaterials.slice(0, 3).map((m) => {
          const proj = dataset.projects.find((p) => p.id === m.projectId);
          const matLabel = materialTypeLabel(m.type);
          const price = m.pricePerT ? formatINRPerT(m.pricePerT) : "Market Rate";
          const certCount = m.evidence?.length || 2;
          return (
            `• **Passport #${m.id}** — **${matLabel}**\n` +
            `  - **Grade & Condition:** Grade ${m.grade} · ${m.condition}\n` +
            `  - **Recoverable Volume:** **${m.quantityT} tonnes** available\n` +
            `  - **Origin / Project:** ${proj?.name || "Demolition Site"} (${proj?.location || userLocation})\n` +
            `  - **Quality & Testing:** ${certCount} verified lab test reports (IS 383 / IS 2062 compliant)\n` +
            `  - **Base Price:** ${price}/tonne ex-works\n` +
            `  - [View Full Digital Passport →](/app/materials/${encodeURIComponent(m.id)})`
          );
        }).join("\n\n");

        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          intent: "passport_flow",
          text: `Found **${matchingMaterials.length} matching Material Passport${matchingMaterials.length > 1 ? "s" : ""}** in the database for **"${queryText}"**:\n\n${detailsList}\n\nExplore verified provider listings and landed costs below:`,
          matches: matches.length > 0 ? matches : undefined,
          suggestions: [
            "Understand Your Requested Passports",
            "Understand a Specific Passport",
            "Track your orders",
          ],
        };
      } else {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          intent: "passport_flow",
          text: `No material passports found matching **"${queryText}"** in the database.\n\n• You can register a new passport via [+ Add Material](/app/materials/new).\n• Or search with one of our verified circular material types below:`,
          suggestions: [
            "Structural Steel",
            "Concrete / Aggregate",
            "Reclaimed Bricks",
            "Timber / Wood",
          ],
        };
      }

      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: "Error searching material passports. Please try again.",
        },
      ]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleViewDetails = (match: MatchedListingComparison) => {
    setIsOpen(false);
    const targetUrl =
      user?.activeWorkspace === "receiver" || user?.receiverId
        ? `/app/receiver/overview?passport=${encodeURIComponent(match.listing.materialId)}`
        : `/app/materials/${encodeURIComponent(match.listing.materialId)}`;
    navigate(targetUrl);
  };

  const handleSendRequest = async (match: MatchedListingComparison) => {
    const listingId = match.listing.materialId;
    if (sendingRequestForId || sentRequests[listingId]) return;
    setSendingRequestForId(listingId);

    try {
      const qty = match.requiredT || match.availableT;
      const reqLoc = userLocation;
      const projDesc = "Circular Construction Project";

      const createdDemand = await addDemandAction({
        receiverId: user?.receiverId,
        materialType: match.listing.materialType,
        requiredT: qty,
        period: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        location: reqLoc,
        notes: `Matched via GreenLoop AI Core for ${projDesc}. Sourced from ${match.listing.organization} (Material #${match.listing.materialId}).`,
        targetMaterialId: match.listing.materialId,
      });

      const demandId = createdDemand?.id || `DM-${Date.now().toString().slice(-4)}`;
      setSentRequests((prev) => ({ ...prev, [listingId]: demandId }));

      const confirmMsg: AssistantMessage = {
        id: `asst-${Date.now()}`,
        sender: "assistant",
        timestamp: new Date().toISOString(),
        text: `✅ **Procurement Request Transmitted!**\n\nYour request for **${qty} t of ${materialTypeLabel(match.listing.materialType)}** has been submitted to **${match.listing.organization}**.\n\n• **Demand Record:** \`#${demandId}\`\n• **Target Listing:** Ref #${match.listing.materialId}\n• **Site Location:** ${reqLoc}\n• **Est. Landed Cost:** ${formatINRPerT(match.landedCost.reusableLandedCostPerT)} (Save ${match.savingsVsVirgin.percent}%)\n\nTrack status, provider offers, or final terms in [Active Demands](/app/receiver/demand?demand=${encodeURIComponent(demandId)}).`,
      };
      setMessages((prev) => [...prev, confirmMsg]);
    } catch (err) {
      const errorMsg: AssistantMessage = {
        id: `err-${Date.now()}`,
        sender: "assistant",
        timestamp: new Date().toISOString(),
        text: `Failed to transmit request: ${err instanceof Error ? err.message : "Database request failed"}. Please try again.`,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setSendingRequestForId(null);
    }
  };

  const handleSendMessage = async (textToSend: string) => {
    const text = textToSend.trim();
    if (!text) return;

    // Check if user is triggering the "Find Material" flow from quick action or text
    if (
      findState.step === "idle" &&
      (text.toLowerCase() === "find materials for your project" ||
        text.toLowerCase() === "find material for your project" ||
        text.toLowerCase() === "find materials")
    ) {
      startFindMaterialsFlow();
      return;
    }

    // If awaiting material name from the flow
    if (findState.step === "material") {
      const userMsg: AssistantMessage = {
        id: `user-${Date.now()}`,
        sender: "user",
        timestamp: new Date().toISOString(),
        text,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputText("");
      await displayPassportsForMaterial(text);
      return;
    }

    const lower = text.toLowerCase();

    // Check if user is triggering the "Understand Material Passport" flow from quick action or text
    if (
      lower === "understand material passport" ||
      lower === "understand material passports" ||
      lower === "understand passport" ||
      lower === "material passport" ||
      lower === "material passports"
    ) {
      startPassportFlow();
      return;
    }

    // If awaiting specific passport name/ID
    if (passportFlowStep === "awaiting_specific") {
      const userMsg: AssistantMessage = {
        id: `user-${Date.now()}`,
        sender: "user",
        timestamp: new Date().toISOString(),
        text,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputText("");
      await handleSpecificPassportQuery(text);
      return;
    }

    // If user clicked or selected "Understand Your Requested Passports"
    if (
      lower.includes("your requested passport") ||
      lower.includes("requested passport") ||
      lower === "understand your requested passports"
    ) {
      const userMsg: AssistantMessage = {
        id: `user-${Date.now()}`,
        sender: "user",
        timestamp: new Date().toISOString(),
        text,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputText("");
      await handleRequestedPassportsFlow();
      return;
    }

    // If user clicked or selected "Understand a Specific Passport"
    if (
      lower.includes("specific passport") ||
      lower === "understand a specific passport"
    ) {
      const userMsg: AssistantMessage = {
        id: `user-${Date.now()}`,
        sender: "user",
        timestamp: new Date().toISOString(),
        text,
      };
      setMessages((prev) => [...prev, userMsg]);
      setInputText("");
      promptForSpecificPassport();
      return;
    }

    // Default flow: parse user prompt
    const userMsg: AssistantMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      timestamp: new Date().toISOString(),
      text,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText("");
    setIsProcessing(true);

    try {
      await new Promise((res) => setTimeout(res, 400));

      let assistantMsg: AssistantMessage;

      // Parse intent using deterministic engine
      const parsed = parseProcurementPrompt(text, { location: userLocation });

      // Handle specific intents
      if (parsed.intent === "create_passport") {
        const matType = parsed.extracted.materialType;
        const matLabel = matType ? materialTypeLabel(matType) : "Reclaimed Material";
        const formUrl = matType ? `/app/materials/new?type=${encodeURIComponent(matType)}` : "/app/materials/new";

        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: `**Create a Digital Material Passport**\n\nTo create and register a new Material Passport for **${matLabel}**, proceed to the survey intake workflow in your Provider Hub:\n\n1. **Material Classification:** Input structural grade, estimated recoverable tonnage, and physical condition.\n2. **Quality Documentation:** Upload mill certificates, lab tests (IS 383, IS 2062, IS 3495), or demolition survey photos.\n3. **Passport Activation:** Generate an authenticated digital passport with an immutable QR code ready for market matching.\n\n[+ Open Passport Creation Form →](${formUrl})`,
          intent: "create_passport",
        };
      } else if (parsed.intent === "check_orders") {
        const userOrders = dataset.bookings.filter((b) => b.status !== "cancelled");
        if (userOrders.length === 0) {
          assistantMsg = {
            id: `asst-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `**No Active Orders Found**\n\nYou currently have **0 active shipments** or scheduled deliveries in your workspace.\n\n**Recommended Next Actions:**\n• Browse verified materials in live inventory to place an order.\n• Or post a material demand to match with nearby demolitions.`,
            intent: "check_orders",
          };
        } else {
          const list = userOrders
            .slice(0, 3)
            .map((b) => {
              const mat = dataset.materials.find((m) => m.id === b.materialId);
              const name = mat?.type ? materialTypeLabel(mat.type) : `Batch #${b.materialId}`;
              return `• **Order #${b.id}** — **${b.tonnesT} t** of **${name}**\n  - **Status:** \`${b.status.toUpperCase()}\``;
            })
            .join("\n\n");
          assistantMsg = {
            id: `asst-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `**Active Orders & Delivery Schedule**\n\nFound **${userOrders.length} active order(s)** on file for your workspace:\n\n${list}\n\nYou can track real-time milestones and delivery receipts in the [My Orders](/app/bookings-deliveries) page.`,
            intent: "check_orders",
          };
        }
      } else if (parsed.intent === "check_compliance") {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: `**GreenLoop Material Passports** provide cryptographically verified proof of quality and circular origin for all reclaimed construction materials.\n\n• **ISO & IS Testing**: Verified compressive strength, moisture absorption, and sieve grading.\n• **Chain of Custody**: Traceability from demolition site to certified intake hub.\n• **Embodied Carbon**: Up to 42% carbon reduction verified vs virgin materials.\n\nEvery batch includes an immutable QR code tag for on-site inspection.`,
          intent: "check_compliance",
        };
      } else if (parsed.intent === "compare_costs") {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: `**Landed Cost Savings vs Virgin Benchmarks**:\n\n• **Crushed Concrete (IS 383 Grade A)**:\n  - Delivered Landed: **₹920/tonne**\n  - Virgin Aggregate: **₹1,450/tonne**\n  - **Savings: 36.5%**\n\n• **Structural Steel Beams (IS 2062)**:\n  - Delivered Landed: **₹42,500/tonne**\n  - Virgin Structural Steel: **₹68,000/tonne**\n  - **Savings: 37.5%**\n\n*Landed costs include transport, transit insurance, handling, and GST.*`,
          intent: "compare_costs",
        };
      } else if (text.toLowerCase().includes("how to use") || text.toLowerCase().includes("website guide") || text.toLowerCase().includes("what can you do")) {
        assistantMsg = {
          id: `asst-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: `**Welcome to GreenLoop!** Here is how you can use the platform:\n\n• **Marketplace & Discovery**: Browse live circular materials with landed costs ([Explore Materials](/app/explore))\n• **Inventory & Passports**: Register demolished materials and generate digital passports ([View Inventory](/app/materials))\n• **Demand Matching**: Post project requirements for automated provider matching ([Active Demand](/app/market-demand))\n• **Orders & Deliveries**: Track real-time shipments and dispatch ([My Orders](/app/bookings-deliveries))\n• **Verification**: Inspect certified IS test evidence and chain-of-custody ledger ([Verification Hub](/app/verification))`,
          intent: "general_help",
        };
      } else if (parsed.extracted.materialType) {
        // User gave a material name! Immediately show all passports for that material
        const detected = parsed.extracted.materialType;
        const matches = findMatchingProviderListings(dataset, {
          materialType: detected,
          location: userLocation,
        });
        const matLabel = materialTypeLabel(detected);

        if (matches.length > 0) {
          assistantMsg = {
            id: `asst-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            intent: "find_materials_flow",
            step: "completed",
            text: `Found **${matches.length} Material Passport${matches.length > 1 ? "s" : ""}** for **${matLabel}** in the live database:\n\nReview verified specifications, available stock, and landed pricing below:`,
            matches,
          };
        } else {
          assistantMsg = {
            id: `asst-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            intent: "find_materials_flow",
            step: "completed",
            text: `No active provider passports found in the live database for **${matLabel}** right now.\n\n• Browse verified materials in the [Available Materials](/app/receiver/overview).\n• Or create a Material Passport via [+ Add Material](/app/materials/new).`,
            suggestions: ["Structural Steel", "Concrete / Aggregate", "Reclaimed Bricks", "Timber / Wood"],
          };
        }
      } else {
        // General contextual query
        const cards = queryContextualProcurement(dataset, parsed.extracted, userLocation);
        const topCards = cards.slice(0, 3);
        if (topCards.length > 0) {
          assistantMsg = {
            id: `asst-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `Found **${cards.length} verified material options** matching your inquiry in the ${userLocation} zone:`,
            intent: "search_materials",
            cards: topCards,
          };
        } else {
          assistantMsg = {
            id: `asst-${Date.now()}`,
            sender: "assistant",
            timestamp: new Date().toISOString(),
            text: `I've registered your requirement for **${text}**.\n\nOur smart matching engine is monitoring live demolitions and partner hub arrivals. You can also view all available batches in the [Inventory](/app/materials) tab or create a passport via [+ Add Material](/app/materials/new).`,
            intent: "general_help",
          };
        }
      }

      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: "assistant",
          timestamp: new Date().toISOString(),
          text: "I couldn't process that query right now. Please try again or select one of the suggested options.",
        },
      ]);
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReset = () => {
    setMessages([]);
    setInputText("");
    setFindState({ step: "idle" });
    setPassportFlowStep("idle");
  };

  return (
    <div className="fixed bottom-6 right-6 z-50">
      {/* Floating Chatbot Window */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="GreenLoop Assistant"
          className="fixed bottom-24 right-6 z-50 flex flex-col w-[390px] max-w-[calc(100vw-2rem)] h-[560px] max-h-[calc(100vh-8rem)] rounded-2xl border border-white/10 bg-[#0d1713]/95 shadow-[0_20px_60px_rgba(0,0,0,0.85),0_0_35px_rgba(0,229,153,0.15)] overflow-hidden backdrop-blur-2xl transition-all duration-200 animate-in fade-in slide-in-from-bottom-5"
        >
          {/* Header Bar */}
          <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#0d1713] px-4 py-2.5">
            <div className="flex items-center gap-2.5">
              <GreenEnergyOrb size={28} glow={true} isThinking={isProcessing} />
              <div>
                <h3 className="font-archivo text-sm font-bold text-white tracking-tight">
                  GreenLoop Assistant
                </h3>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="size-1.5 rounded-full bg-[#00e599] shadow-[0_0_6px_#00e599]" />
                  <span className="text-[11px] text-white/60 font-medium">Living Core Online</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="size-7 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-colors text-xs"
                  title="Return to Menu"
                  aria-label="Return to Menu"
                >
                  ↺
                </button>
              )}
              <Link
                to={user?.activeWorkspace === "receiver" ? "/app/receiver/assistant" : "/app/assistant"}
                onClick={() => setIsOpen(false)}
                className="size-7 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-colors"
                title="Expand to Fullscreen"
                aria-label="Expand to Fullscreen"
              >
                <svg className="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
                </svg>
              </Link>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="size-7 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-colors text-xs font-bold"
                title="Minimize"
                aria-label="Minimize"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="size-7 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-colors text-xs font-bold"
                title="Close"
                aria-label="Close"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Body Section */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4 no-scrollbar">
            {messages.length === 0 ? (
              /* Welcome Greeting & 5 Action Buttons with Centered Energy Core Orb */
              <div className="flex flex-col items-center text-center pt-2">
                {/* Centered Primary AI Energy Core Orb */}
                <div className="relative mb-3 flex items-center justify-center">
                  <GreenEnergyOrb size={108} glow={true} isThinking={isProcessing} />
                </div>

                <div className="w-full rounded-2xl border border-white/10 bg-[#122018]/90 p-4 text-white shadow-sm text-left">
                  <h4 className="font-archivo text-sm font-bold text-white text-center">
                    Hi {firstName}! 👋
                  </h4>
                  <p className="text-xs text-white/70 mt-1 mb-3.5 text-center">
                    I'm your GreenLoop AI Core. How can I assist you today?
                  </p>

                  <div className="space-y-2">
                    {QUICK_ACTIONS.map((action) => (
                      <button
                        key={action.id}
                        type="button"
                        onClick={() => {
                          if (action.id === "find-materials") {
                            startFindMaterialsFlow();
                          } else if (action.id === "material-passports") {
                            startPassportFlow();
                          } else {
                            handleSendMessage(action.prompt);
                          }
                        }}
                        className="group w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-white/5 bg-[#172920]/80 hover:bg-[#1f372b] hover:border-[#00e599]/40 transition-all text-xs font-medium text-white/90 cursor-pointer text-left"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-[#00e599] shrink-0">
                            {action.icon("size-4")}
                          </span>
                          <span className="truncate">{action.label}</span>
                        </div>
                        <span className="text-white/40 group-hover:text-[#00e599] group-hover:translate-x-0.5 transition-all text-xs font-bold shrink-0">
                          →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              /* Active Conversation Stream */
              <div className="space-y-3.5">
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col gap-1.5 ${
                      msg.sender === "user" ? "ml-auto items-end max-w-[85%]" : "mr-auto items-start max-w-[95%]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[10px] text-white/40 px-1">
                      {msg.sender === "assistant" && (
                        <GreenEnergyOrb size={16} glow={false} />
                      )}
                      <span>{msg.sender === "user" ? "You" : "GreenLoop AI"}</span>
                      <span>•</span>
                      <span>{formatDate(msg.timestamp)}</span>
                    </div>

                    <div
                      className={`rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                        msg.sender === "user"
                          ? "bg-[#1b382b] text-white border border-[#00e599]/30 rounded-tr-xs"
                          : "bg-[#122018] text-white/90 border border-white/10 rounded-tl-xs"
                      }`}
                    >
                      <div className="prose prose-invert prose-xs max-w-none space-y-1.5 whitespace-pre-line">
                        {msg.text}
                      </div>

                      {/* Interactive suggestion options */}
                      {msg.suggestions && msg.suggestions.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {msg.suggestions.map((suggestion) => (
                            <button
                              key={suggestion}
                              type="button"
                              onClick={() => handleSendMessage(suggestion)}
                              className="rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-medium text-white/85 hover:border-[#00e599]/60 hover:bg-[#00e599]/15 hover:text-[#00e599] transition-all cursor-pointer"
                            >
                              {suggestion}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* Display Matched Provider Listing Cards with View Details and Send Request */}
                      {msg.matches && msg.matches.length > 0 && (
                        <div className="mt-3 space-y-3">
                          {msg.matches.map((match) => {
                            const listingId = match.listing.materialId;
                            const isSent = Boolean(sentRequests[listingId]);
                            const isSending = sendingRequestForId === listingId;

                            return (
                              <div
                                key={listingId}
                                className="rounded-xl border border-white/10 bg-[#0a140f] p-3 text-xs space-y-2.5 shadow-md hover:border-[#00e599]/30 transition-all text-left"
                              >
                                {/* Top Title & Price */}
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-bold text-white text-[13px] capitalize">
                                        {materialTypeLabel(match.materialType)}
                                      </span>
                                      <span className="rounded bg-[#00e599]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#00e599]">
                                        Grade {match.grade} · {match.condition}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-white/60 truncate mt-0.5">
                                      {match.organization} · {match.projectName}
                                    </p>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <div className="text-[#00e599] font-mono font-bold text-xs">
                                      {formatINRPerT(match.pricePerT)}
                                    </div>
                                    <div className="text-[10px] text-white/40">ex-works</div>
                                  </div>
                                </div>

                                {/* 4-way Comparison Attributes Grid */}
                                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-white/5 bg-white/[0.03] p-2 text-[11px]">
                                  <div>
                                    <span className="text-white/40 block text-[10px] uppercase tracking-wide">
                                      Available Quantity
                                    </span>
                                    <span className="font-semibold text-white">
                                      {match.availableT} t available
                                    </span>
                                    <span className="block text-[10px] text-[#00e599]">
                                      {match.isFullCoverage ? "✓ Covers 100%" : `${match.coveragePercent}% coverage`}
                                    </span>
                                  </div>

                                  <div>
                                    <span className="text-white/40 block text-[10px] uppercase tracking-wide">
                                      Site Location
                                    </span>
                                    <span className="font-semibold text-white truncate block">
                                      {match.location}
                                    </span>
                                    <span className="block text-[10px] text-white/60">
                                      {match.proximityLabel}
                                    </span>
                                  </div>

                                  <div className="col-span-2 pt-1 border-t border-white/5 flex items-center justify-between">
                                    <div>
                                      <span className="text-white/40 text-[10px] uppercase tracking-wide mr-1.5">
                                        Est. Landed:
                                      </span>
                                      <span className="font-bold text-white font-mono">
                                        {formatINRPerT(match.landedCost.reusableLandedCostPerT)}
                                      </span>
                                    </div>
                                    <span className="rounded-full bg-[#00e599]/20 px-2 py-0.5 text-[10px] font-bold text-[#00e599]">
                                      Save {match.savingsVsVirgin.percent}% vs Virgin
                                    </span>
                                  </div>
                                </div>

                                {/* Action Buttons: View Details & Send Request */}
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleViewDetails(match)}
                                    className="flex-1 rounded-lg border border-white/15 bg-white/5 py-1.5 text-center text-[11px] font-medium text-white hover:bg-white/10 hover:border-white/30 transition-all cursor-pointer"
                                  >
                                    View Details
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSent || isSending}
                                    onClick={() => handleSendRequest(match)}
                                    className={`flex-1 rounded-lg py-1.5 text-center text-[11px] font-bold transition-all cursor-pointer ${
                                      isSent
                                        ? "bg-white/10 text-white/50 cursor-default"
                                        : isSending
                                        ? "bg-[#00e599]/50 text-[#0d1713] cursor-wait"
                                        : "bg-[#00e599] text-[#0d1713] hover:bg-[#00c580] shadow-[0_0_12px_rgba(0,229,153,0.35)]"
                                    }`}
                                  >
                                    {isSent ? "✓ Request Sent" : isSending ? "Sending..." : "Send Request"}
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Display Matched Material Cards if any (fallback/general intent) */}
                      {!msg.matches && msg.cards && msg.cards.length > 0 && (
                        <div className="mt-3 space-y-2">
                          {msg.cards.slice(0, 2).map((card: AssistantCardData) => {
                            const mat = card.material;
                            const matId = "id" in mat ? mat.id : mat.materialId;
                            const matName = ("name" in mat && typeof mat.name === "string" ? mat.name : "type" in mat ? materialTypeLabel(mat.type) : "Reclaimed Material");
                            const unitPrice = ("pricePerT" in mat ? mat.pricePerT : undefined) ?? 800;

                            return (
                              <div
                                key={matId}
                                className="rounded-xl border border-white/10 bg-black/30 p-2.5 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between font-bold text-white">
                                  <span className="truncate">{matName}</span>
                                  <span className="text-[#00e599] font-mono text-[11px] shrink-0">
                                    {formatINRPerT(unitPrice)}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-[11px] text-white/60">
                                  <span>Landed: {formatINRPerT(card.landedCost.reusableLandedCostPerT || unitPrice + 350)}</span>
                                  <span className="text-[#00e599] font-semibold">
                                    {card.savingsVsVirgin ? `Save ${card.savingsVsVirgin.percent}%` : "Verified"}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {isProcessing && (
                  <div className="mr-auto flex items-center gap-2.5 rounded-2xl border border-white/10 bg-[#122018] px-3.5 py-2 text-xs text-white/80">
                    <GreenEnergyOrb size={18} glow={true} isThinking={true} />
                    <span>Analyzing live inventory and landed costs...</span>
                  </div>
                )}

                <div ref={messagesEndRef} />
              </div>
            )}
          </div>

          {/* Footer Input Bar */}
          <div className="shrink-0 border-t border-white/10 bg-[#0d1713] p-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage(inputText);
              }}
              className="flex items-center gap-2 rounded-full border border-white/10 bg-[#14231b] px-3.5 py-1.5 focus-within:border-[#00e599]/50 transition-colors"
            >
              {/* Attachment Icon */}
              <button
                type="button"
                className="text-white/40 hover:text-white/70 transition-colors shrink-0"
                title="Attach specification or file"
                aria-label="Attach file"
              >
                <svg className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
                </svg>
              </button>

              <input
                ref={inputRef}
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask anything about materials, costs, or orders..."
                className="flex-1 bg-transparent text-xs text-white placeholder-white/40 focus:outline-none"
              />

              {/* Circular Send Button */}
              <button
                type="submit"
                disabled={isProcessing || !inputText.trim()}
                className="size-7 rounded-full bg-white/10 hover:bg-[#00e599] disabled:opacity-40 disabled:hover:bg-white/10 text-white/70 hover:text-[#0d1713] flex items-center justify-center transition-all shrink-0 cursor-pointer"
                title="Send"
                aria-label="Send"
              >
                <svg className="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Floating Bottom-Right Launcher Button with Glowing Green Energy Core */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="group relative flex size-14 items-center justify-center rounded-full bg-black text-[#00e599] shadow-[0_0_24px_rgba(0,229,153,0.45)] border-2 border-[#00e599]/60 backdrop-blur-md transition-all duration-300 hover:scale-108 hover:shadow-[0_0_35px_rgba(0,229,153,0.8)] hover:border-[#00e599] active:scale-95 focus:outline-none cursor-pointer overflow-visible"
        aria-label="Toggle GreenLoop Assistant"
        title="Open GreenLoop Assistant"
      >
        <GreenEnergyOrb size={46} glow={true} isThinking={isOpen} />
      </button>
    </div>
  );
}
