import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useAuth } from "@/context/AuthContext.helpers";
import { api } from "@/lib/api";
import type { AssistantMessage, AssistantResponse } from "@/types/providerIntelligence";
import { formatDate } from "@/utils";

const QUICK_ACTIONS = [
  { label: "Create a listing", prompt: "Create a listing" },
  { label: "Show my listings", prompt: "Show my listings" },
  { label: "How does this work?", prompt: "Help" },
];

const storageKey = (userId: string) => `greenloop.provider.assistant.${userId}`;

export default function ProviderChatbot() {
  const { user } = useAuth();
  const [sessionId, setSessionId] = useState("");
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [preview, setPreview] = useState<AssistantResponse["preview"]>(null);
  const [createdId, setCreatedId] = useState("");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user?.id) return;
    const saved = window.localStorage.getItem(storageKey(user.id));
    if (!saved) return;
    let active = true;
    api<{ sessionId: string; messages: AssistantMessage[] }>(`/provider/assistant/${encodeURIComponent(saved)}`)
      .then(result => {
        if (!active) return;
        setSessionId(result.sessionId);
        setMessages(result.messages ?? []);
      })
      .catch(() => {
        if (active) window.localStorage.removeItem(storageKey(user.id));
      });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, preview, sending]);

  const send = async (raw: string) => {
    const body = raw.trim();
    if (!body || sending) return;
    setSending(true);
    setError("");
    setCreatedId("");
    const optimistic: AssistantMessage = { id: `local-${Date.now()}`, role: "user", body, at: new Date().toISOString() };
    setMessages(current => [...current, optimistic]);
    setInput("");
    try {
      const result = await api<AssistantResponse>("/provider/assistant", "POST", { message: body, ...(sessionId ? { sessionId } : {}) });
      setSessionId(result.sessionId);
      if (user?.id) window.localStorage.setItem(storageKey(user.id), result.sessionId);
      setMessages(result.messages);
      setPreview(result.preview);
      if (result.createdListing?.id) setCreatedId(result.createdListing.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The assistant could not respond.");
    } finally {
      setSending(false);
    }
  };

  const reset = async () => {
    if (sessionId) {
      try { await api(`/provider/assistant/${encodeURIComponent(sessionId)}`, "DELETE"); } catch { /* Start a new session even if the old one expired. */ }
    }
    if (user?.id) window.localStorage.removeItem(storageKey(user.id));
    setSessionId("");
    setMessages([]);
    setPreview(null);
    setCreatedId("");
    setError("");
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-archivo text-lg font-bold text-ink-900 dark:text-white">Provider assistant</h3>
          <p className="mt-0.5 text-xs text-steel-500 dark:text-steel-400">Create, edit, view, pause, publish, or archive your own listings by conversation. A preview is always required before a database write.</p>
        </div>
        <button type="button" onClick={() => void reset()} disabled={sending} className="rounded-lg border border-steel-300 bg-white px-3 py-1.5 text-xs font-semibold text-steel-600 hover:bg-steel-50 disabled:opacity-50 dark:border-steel-700 dark:bg-[#17251d] dark:text-steel-300">New conversation</button>
      </div>

      <div className="grid gap-3 xl:grid-cols-[1.25fr_0.75fr]">
        <section className="flex min-h-[520px] flex-col overflow-hidden rounded-2xl border border-steel-200 bg-white shadow-xs dark:border-steel-800 dark:bg-[#121f16]">
          <div className="flex items-center gap-2 border-b border-steel-100 bg-[#f8faf8] px-4 py-3 dark:border-steel-800 dark:bg-[#15251b]">
            <span className="flex size-8 items-center justify-center rounded-full bg-emerald-100 text-sm dark:bg-emerald-950/60">🤖</span>
            <div><p className="text-xs font-bold text-ink-900 dark:text-white">GreenLoop listing assistant</p><p className="text-[10px] text-steel-500 dark:text-steel-400">Server-owned session · ownership enforced on every action</p></div>
            <span className="ms-auto flex items-center gap-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"><span className="size-1.5 rounded-full bg-emerald-500" />Ready</span>
          </div>

          <div ref={scrollRef} className="custom-scrollbar flex-1 space-y-3 overflow-y-auto p-4">
            {!messages.length && (
              <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3 text-xs leading-5 text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/20 dark:text-emerald-100">
                <p className="font-bold">Tell me what you want to list.</p>
                <p className="mt-1">For example: “Create a 10 tonne Grade A concrete listing in Delhi, available from 2026-11-15, price 1200.” I will collect missing details and show a preview before writing anything.</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {QUICK_ACTIONS.map(action => <button key={action.label} type="button" onClick={() => void send(action.prompt)} className="rounded-full border border-emerald-300 bg-white px-2.5 py-1 text-[10px] font-semibold text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">{action.label}</button>)}
                </div>
              </div>
            )}

            {messages.map(item => (
              <div key={item.id} className={`flex ${item.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-5 ${item.role === "user" ? "rounded-br-sm bg-[#164b2d] text-white" : "rounded-bl-sm border border-steel-200 bg-steel-50 text-ink-900 dark:border-steel-800 dark:bg-steel-900/60 dark:text-white"}`}>
                  <p className="whitespace-pre-wrap break-words">{item.body}</p>
                  <p className={`mt-1 text-[9px] ${item.role === "user" ? "text-white/50" : "text-steel-400"}`}>{formatDate(item.at)}</p>
                </div>
              </div>
            ))}
            {sending && <div className="flex items-center gap-2 text-xs text-steel-500 dark:text-steel-400"><span className="size-2 animate-pulse rounded-full bg-emerald-500" />Checking your live listings…</div>}
            {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200">{error}</p>}
            {createdId && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-100">Listing <Link to={`/app/materials/${encodeURIComponent(createdId)}`} className="font-bold underline">{createdId}</Link> is saved in your inventory.</div>}
          </div>

          <form onSubmit={event => { event.preventDefault(); void send(input); }} className="flex items-end gap-2 border-t border-steel-100 p-3 dark:border-steel-800">
            <label className="sr-only" htmlFor="provider-assistant-input">Message the provider assistant</label>
            <textarea id="provider-assistant-input" rows={2} value={input} onChange={event => setInput(event.target.value)} maxLength={2000} placeholder="Describe a listing or ask what you can do…" className="min-h-11 flex-1 resize-y rounded-xl border border-steel-200 bg-white px-3 py-2 text-xs text-ink-900 outline-none focus:border-emerald-600 dark:border-steel-700 dark:bg-[#17251d] dark:text-white" />
            <button type="submit" disabled={sending || !input.trim()} className="inline-flex min-h-11 items-center rounded-xl bg-[#164b2d] px-4 text-xs font-bold text-white disabled:opacity-40 dark:bg-emerald-700">{sending ? "Sending…" : "Send"}</button>
          </form>
        </section>

        <aside className="space-y-3">
          {preview ? (
            <section className="rounded-2xl border-2 border-emerald-400/60 bg-white p-4 shadow-sm dark:border-emerald-700/60 dark:bg-[#121f16]">
              <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-emerald-700 dark:text-emerald-300">Database preview</p>
              <h4 className="mt-1 font-archivo text-base font-bold text-ink-900 dark:text-white">{preview.title}</h4>
              <dl className="mt-3 space-y-1.5">
                {preview.fields.map(field => <div key={field.label} className="flex items-start justify-between gap-3 border-b border-steel-100 py-1 text-[11px] last:border-0 dark:border-steel-800"><dt className="text-steel-500 dark:text-steel-400">{field.label}</dt><dd className="text-end font-semibold text-ink-900 dark:text-white">{field.value}</dd></div>)}
              </dl>
              {preview.warnings.length > 0 && <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 p-2 text-[10px] leading-4 text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">{preview.warnings.map((warning, index) => <li key={index}>• {warning}</li>)}</ul>}
              {preview.changes && preview.changes.length > 0 && <ul className="mt-2 space-y-1 text-[10px] text-steel-500 dark:text-steel-400">{preview.changes.map((change, index) => <li key={index}>• {change}</li>)}</ul>}
              {preview.note && <p className="mt-2 text-[10px] leading-4 text-steel-500 dark:text-steel-400">{preview.note}</p>}
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={sending} onClick={() => void send("confirm")} className="flex-1 rounded-lg bg-emerald-800 px-3 py-2 text-xs font-bold text-white disabled:opacity-50 dark:bg-emerald-600">{preview.confirmLabel}</button>
                <button type="button" disabled={sending} onClick={() => { setPreview(null); void send("cancel"); }} className="rounded-lg border border-steel-300 px-3 py-2 text-xs font-semibold text-steel-600 dark:border-steel-700 dark:text-steel-300">Cancel</button>
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
              <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">What the assistant can do</h4>
              <ul className="mt-2 space-y-2 text-[11px] leading-4 text-steel-600 dark:text-steel-300">
                <li><strong>Create</strong> a listing after collecting type, quantity, grade, condition, location, project, availability, and price.</li>
                <li><strong>Edit</strong> a listing you own. The server still blocks edits on order-linked passports.</li>
                <li><strong>Manage</strong> visibility: publish, pause, draft, or archive.</li>
                <li><strong>View</strong> your real inventory and open the passport.</li>
              </ul>
              <p className="mt-3 rounded-lg bg-steel-50 p-2 text-[10px] leading-4 text-steel-500 dark:bg-steel-900/60 dark:text-steel-400">The assistant never invents a price or writes before confirmation. It uses the same authenticated action service as the rest of GreenLoop.</p>
            </section>
          )}

          <section className="rounded-2xl border border-steel-200 bg-white p-4 dark:border-steel-800 dark:bg-[#121f16]">
            <h4 className="font-archivo text-sm font-bold text-ink-900 dark:text-white">Try asking</h4>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[
                "Create a listing",
                "Show my listings",
                "Edit my latest listing price",
                "Pause my latest listing",
                "What can you do?",
              ].map(prompt => <button key={prompt} type="button" onClick={() => void send(prompt)} className="rounded-full border border-steel-200 bg-steel-50 px-2.5 py-1 text-[10px] font-semibold text-steel-700 hover:border-emerald-400 dark:border-steel-700 dark:bg-steel-900 dark:text-steel-200">{prompt}</button>)}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
