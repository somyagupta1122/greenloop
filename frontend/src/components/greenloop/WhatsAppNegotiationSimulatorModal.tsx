import { useState, useEffect, useRef } from "react";
import { Modal } from "@/components/ui/modal";
import { api } from "@/lib/api";

interface WhatsAppSimMessage {
  id: string;
  sender: "bot" | "user";
  text: string;
  time: string;
}

interface WhatsAppNegotiationSimulatorModalProps {
  isOpen: boolean;
  onClose: () => void;
  offerId: string;
  materialName: string;
  currentPrice: number;
  currentQuantity: number;
  unit: string;
  currentRound: number;
  onTermsUpdated?: () => void;
}

export default function WhatsAppNegotiationSimulatorModal({
  isOpen,
  onClose,
  offerId,
  materialName,
  currentPrice,
  currentQuantity,
  unit,
  currentRound,
  onTermsUpdated,
}: WhatsAppNegotiationSimulatorModalProps) {
  const [inputText, setInputText] = useState("");
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<WhatsAppSimMessage[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Initial bot alert message
  useEffect(() => {
    if (isOpen) {
      const total = Math.round(currentPrice * currentQuantity);
      const isPlastics = unit.toLowerCase().includes("unit") || unit.toLowerCase().includes("piece");
      const unitRate = isPlastics ? "Unit" : "t";

      const initialAlertText = [
        `🌿 *GreenLoop Offer Alert — Round ${currentRound}/3*`,
        `----------------------------------------`,
        `📦 *Material:* ${materialName}`,
        `⚖️ *Quantity:* ${currentQuantity} ${unit} (Fixed)`,
        `💰 *Proposed Rate:* ₹${currentPrice.toLocaleString("en-IN")}/${unitRate}`,
        `💵 *Total Lot Value:* ₹${total.toLocaleString("en-IN")}`,
        `⏳ *Validity:* 48-Hour Live Expiry Clock Active`,
        ``,
        `👉 *Reply 1 or ACCEPT* to lock deal into contract`,
        `👉 *Reply 2 or REJECT* to decline`,
        currentRound < 3
          ? `👉 *Reply with your rate* (e.g. _${Math.round(currentPrice * 0.95)}_) to counter-offer`
          : `⚠️ *Round 3 is the Best & Final Offer.*`,
        `----------------------------------------`,
        `_Secured by GreenLoop Escrow · Zero direct contact_`,
      ].join("\n");

      setMessages([
        {
          id: "init-bot",
          sender: "bot",
          text: initialAlertText,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    }
  }, [isOpen, offerId, materialName, currentPrice, currentQuantity, unit, currentRound]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  if (!isOpen) return null;

  const handleSendReply = async (customMessage?: string) => {
    const textToSend = (customMessage || inputText).trim();
    if (!textToSend || sending) return;

    const userMsg: WhatsAppSimMessage = {
      id: `usr-${Date.now()}`,
      sender: "user",
      text: textToSend,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputText("");
    setSending(true);

    try {
      const response = await api<{ replyText: string }>(
        "/whatsapp/webhook",
        "POST",
        {
          from: "buyer_sim",
          body: textToSend,
        }
      );

      const botReply: WhatsAppSimMessage = {
        id: `bot-${Date.now()}`,
        sender: "bot",
        text: response.replyText,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, botReply]);

      if (onTermsUpdated) {
        onTermsUpdated();
      }
    } catch {
      const botReply: WhatsAppSimMessage = {
        id: `bot-${Date.now()}`,
        sender: "bot",
        text: "⚠️ System was unable to process message. Please try again.",
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
      setMessages((prev) => [...prev, botReply]);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} className="mx-4 max-w-lg p-0 overflow-hidden" showCloseButton={false}>
      {/* WhatsApp Header */}
      <div className="bg-[#075e54] px-4 py-3 text-white flex items-center justify-between shadow-md">
        <div className="flex items-center gap-3">
          <div className="relative">
            <div className="flex size-10 items-center justify-center rounded-full bg-[#128c7e] text-white font-bold text-sm">
              GL
            </div>
            <span className="absolute bottom-0 end-0 size-2.5 rounded-full bg-emerald-400 border-2 border-[#075e54]" />
          </div>
          <div>
            <h2 className="font-archivo text-sm font-bold flex items-center gap-1.5">
              GreenLoop WhatsApp Hub
              <span className="text-[10px] bg-[#25d366]/20 text-[#25d366] px-1.5 py-0.2 rounded-full font-normal">
                Verified Bot
              </span>
            </h2>
            <p className="text-[10px] text-emerald-100/80">Online · Structured Anti-Disintermediation Bot</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="rounded-full p-1 text-emerald-100 hover:bg-white/10 hover:text-white"
        >
          ✕
        </button>
      </div>

      {/* WhatsApp Messages Feed */}
      <div
        ref={scrollRef}
        className="h-96 overflow-y-auto p-4 space-y-3 bg-[#efeae2] dark:bg-[#0b141a]"
        style={{
          backgroundImage: "radial-gradient(#d1d7db 0.75px, transparent 0.75px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div className="text-center">
          <span className="rounded-lg bg-white/80 dark:bg-black/40 px-2.5 py-1 text-[10px] text-gray-500 shadow-2xs">
            TODAY · END-TO-END ESCROW SECURED
          </span>
        </div>

        {messages.map((m) => {
          const isUser = m.sender === "user";
          return (
            <div key={m.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs shadow-xs leading-relaxed ${
                  isUser
                    ? "bg-[#d9fdd3] text-[#111b21] rounded-tr-none dark:bg-[#005c4b] dark:text-white"
                    : "bg-white text-[#111b21] rounded-tl-none dark:bg-[#202c33] dark:text-white"
                }`}
              >
                <div className="whitespace-pre-wrap font-sans">{m.text}</div>
                <div className="mt-1 text-end text-[9px] text-gray-500 dark:text-gray-400">
                  {m.time} {isUser && "✓✓"}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Quick Interactive Chips */}
      <div className="bg-gray-100 p-2.5 border-t border-gray-200 dark:bg-[#111b21] dark:border-gray-800">
        <div className="flex flex-wrap gap-1.5 justify-center">
          <button
            type="button"
            disabled={sending}
            onClick={() => void handleSendReply("1")}
            className="rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-emerald-700 shadow-xs transition"
          >
            ⚡ 1 (Accept Deal)
          </button>
          {currentRound < 3 && (
            <>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleSendReply(String(Math.round(currentPrice * 0.95)))}
                className="rounded-full bg-white border border-gray-300 px-3 py-1 text-[11px] font-semibold text-gray-800 hover:bg-gray-50 shadow-xs dark:bg-[#202c33] dark:text-white dark:border-gray-700"
              >
                Counter ₹{Math.round(currentPrice * 0.95).toLocaleString("en-IN")}
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => void handleSendReply(String(Math.round(currentPrice * 1.05)))}
                className="rounded-full bg-white border border-gray-300 px-3 py-1 text-[11px] font-semibold text-gray-800 hover:bg-gray-50 shadow-xs dark:bg-[#202c33] dark:text-white dark:border-gray-700"
              >
                Counter ₹{Math.round(currentPrice * 1.05).toLocaleString("en-IN")}
              </button>
            </>
          )}
          <button
            type="button"
            disabled={sending}
            onClick={() => void handleSendReply("2")}
            className="rounded-full bg-red-100 border border-red-300 px-3 py-1 text-[11px] font-bold text-red-800 hover:bg-red-200 shadow-xs dark:bg-red-950/50 dark:text-red-300"
          >
            ❌ 2 (Reject)
          </button>
        </div>
      </div>

      {/* WhatsApp Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSendReply();
        }}
        className="p-3 bg-[#f0f2f5] dark:bg-[#202c33] flex items-center gap-2"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Reply 1, 2, or type counter rate (e.g. 40000)..."
          className="flex-1 rounded-full border border-gray-300 bg-white px-4 py-2 text-xs text-gray-900 outline-none focus:border-[#00a884] dark:bg-[#2a3942] dark:border-gray-700 dark:text-white"
        />
        <button
          type="submit"
          disabled={sending || !inputText.trim()}
          className="flex size-9 items-center justify-center rounded-full bg-[#00a884] text-white hover:bg-[#008f72] disabled:opacity-40 transition shadow-xs"
        >
          {sending ? "…" : "➤"}
        </button>
      </form>
    </Modal>
  );
}

