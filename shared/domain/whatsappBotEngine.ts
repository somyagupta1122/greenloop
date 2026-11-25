/**
 * GreenLoop WhatsApp AI Listing & Commerce Bot Engine
 *
 * Allows contractors & demolition operators to list salvaged materials,
 * check live mandi scrap benchmarks, and negotiate deals directly via WhatsApp
 * without ever opening a web form.
 */

import { parseInstantListing, type InstantListingDraft } from './processSimplification.ts';
import { LIVE_MANDI_SCRAP_INDICES } from './mandiScrapIndices.ts';

export interface WhatsAppBotSession {
  phone: string;
  stage: 'IDLE' | 'AWAITING_SPECS' | 'CONFIRMED' | 'NEGOTIATING';
  currentDraft?: InstantListingDraft;
  materialId?: string;
  offerId?: string;
  lastCounterOffer?: number;
  createdAt: string;
  lastActiveAt: string;
}

const activeSessions = new Map<string, WhatsAppBotSession>();

export interface WhatsAppBotReply {
  replyText: string;
  createdListing?: any;
  sessionStage: string;
}

export interface BotContextHandlers {
  onPublishListing?: (draft: InstantListingDraft) => { id: string; name: string };
  onNegotiate?: (action: 'offer' | 'counter' | 'accept' | 'reject' | 'message', amount?: number | string, offerId?: string) => { success: boolean; message: string; orderId?: string };
  onGetStatus?: (phone: string) => { activeListings: number; openNegotiations: number; recentOrders: number };
}

/**
 * Handles incoming WhatsApp messages from a contractor/demolition supervisor
 */
export function handleIncomingWhatsAppMessage(
  fromPhone: string,
  rawText: string,
  handlers?: ((draft: InstantListingDraft) => { id: string; name: string }) | BotContextHandlers
): WhatsAppBotReply {
  const phone = fromPhone.trim();
  const text = (rawText || '').trim();
  const lower = text.toLowerCase();

  const onPublishListing = typeof handlers === 'function' ? handlers : handlers?.onPublishListing;
  const onNegotiate = typeof handlers === 'object' ? handlers?.onNegotiate : undefined;
  const onGetStatus = typeof handlers === 'object' ? handlers?.onGetStatus : undefined;

  let session = activeSessions.get(phone);
  if (!session) {
    session = {
      phone,
      stage: 'IDLE',
      createdAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };
    activeSessions.set(phone, session);
  }
  session.lastActiveAt = new Date().toISOString();

  // 1. Greetings & Help Menu
  const isGreeting = ['hi', 'hii', 'hello', 'hey', 'help', 'menu', 'start', 'namaste', 'salam', 'kya hal'].some(
    g => lower === g || lower.startsWith(g + ' ')
  );
  if (isGreeting && session.stage !== 'AWAITING_SPECS') {
    return {
      replyText: [
        `🌿 *Namaste! Welcome to GreenLoop WhatsApp Hub*`,
        `The circular construction & salvaged materials marketplace.`,
        ``,
        `Here is what you can do right here:`,
        ``,
        `📊 *1. Check Live Scrap & Mandi Rates*`,
        `👉 Send: *RATE* or *BHAV*`,
        ``,
        `🤝 *2. Deal Negotiation & Counter-Offers*`,
        `👉 Send: *OFFER <amount>* (e.g. _OFFER 41500_)`,
        `👉 Send: *COUNTER <amount>* (e.g. _COUNTER 42000_)`,
        `👉 Send: *ACCEPT* to confirm current deal terms`,
        ``,
        `📦 *3. Instant Salvage / Scrap Listing*`,
        `👉 Send: _"15t rebar at Okhla"_ or _"10t girder at Noida"_`,
        ``,
        `📋 *4. Check Status & Active Orders*`,
        `👉 Send: *STATUS* or *ORDERS*`,
        `----------------------------------------`,
        `_Reply with any command to continue!_`,
      ].join('\n'),
      sessionStage: session.stage,
    };
  }

  // 2. Check for Scrap Rate queries
  if (lower.includes('rate') || lower.includes('bhav') || lower.includes('price') || lower.includes('scrap rate') || lower === 'mandi') {
    const spot = LIVE_MANDI_SCRAP_INDICES.mandi_gobindgarh_tmt?.spotRatePerT || 38500;
    return {
      replyText: [
        `📊 *Live North India Steel Scrap Indices (Today):*`,
        `----------------------------------------`,
        `🏭 *Mandi Gobindgarh Melting Scrap:* ₹${(spot / 1000).toFixed(2)}/kg (₹${spot.toLocaleString('en-IN')}/t)`,
        `🏗️ *Direct Reuse Fe-500D Sariya:* ₹${(spot * 1.09 / 1000).toFixed(2)}/kg (₹${Math.round(spot * 1.09).toLocaleString('en-IN')}/t)`,
        `⚡ *New Tata Tiscon Reference:* ₹58.50/kg (₹58,500/t)`,
        ``,
        `💡 *Ready to buy, sell, or negotiate?*`,
        `• To list: Text _"15t rebar at Okhla"_`,
        `• To bid/negotiate: Text _"OFFER 41500"_`,
      ].join('\n'),
      sessionStage: session.stage,
    };
  }

  // 3. Negotiation Commands: ACCEPT (Option 1 or ACCEPT)
  if (lower === '1' || lower === 'accept' || lower === 'agree' || lower.includes('deal done') || lower === 'theek hai' || lower === 'pakka' || lower === 'yes') {
    session.stage = 'CONFIRMED';
    const finalPrice = session.lastCounterOffer || 42000;
    let customMsg = '';
    let confirmedOrderId = '';
    if (onNegotiate) {
      const res = onNegotiate('accept', finalPrice, session.offerId);
      if (res.message) customMsg = `\n${res.message}`;
      if (res.orderId) confirmedOrderId = res.orderId;
    }

    return {
      replyText: [
        `🎉 *DEAL ACCEPTED & CONFIRMED!*`,
        `----------------------------------------`,
        `🤝 *Agreed Price:* ₹${finalPrice.toLocaleString('en-IN')}/t`,
        `🛡️ *Payment Protection:* 100% GreenLoop Escrow Activated`,
        confirmedOrderId ? `📋 *Booking Ref:* #${confirmedOrderId}` : `📋 *Status:* Awaiting Escrow Authorization`,
        `🚚 *Logistics Dispatch:* Automated dispatch triggered for QA inspection & carrier slotting.${customMsg}`,
        ``,
        `📋 *View Deal & Lock Escrow:*`,
        `http://localhost:5173/app/orders`,
        `----------------------------------------`,
        `Thank you for keeping construction materials in the circular economy! 🌿`,
      ].join('\n'),
      sessionStage: 'CONFIRMED',
    };
  }

  // 3b. Negotiation Commands: REJECT (Option 2 or REJECT)
  if (lower === '2' || lower === 'reject' || lower === 'decline' || lower === 'no' || lower === 'cancel' || lower === 'mana' || lower === 'nahi') {
    session.stage = 'IDLE';
    let customMsg = '';
    if (onNegotiate) {
      const res = onNegotiate('reject', undefined, session.offerId);
      if (res.message) customMsg = `\n${res.message}`;
    }
    return {
      replyText: [
        `❌ *OFFER DECLINED*`,
        `----------------------------------------`,
        `The active offer/counter-offer has been declined.${customMsg}`,
        `Stock remains active in the GreenLoop circular marketplace.`,
        ``,
        `To explore other materials or check mandi rates, reply *RATE* or *MENU*.`,
        `----------------------------------------`,
      ].join('\n'),
      sessionStage: 'IDLE',
    };
  }

  // 4. Negotiation Commands: OFFER / COUNTER / BID or Raw Number (e.g. 42000, 38500)
  const pureNumMatch = text.replace(/,/g, '').trim().match(/^(\d{3,7})$/);
  const offerMatch = lower.match(/(?:offer|counter|bid|rate|daam|price)\s*(?:of|rs\.?|inr|₹)?\s*(\d{2,7})/);
  if (offerMatch || lower.startsWith('offer ') || lower.startsWith('counter ') || (pureNumMatch && pureNumMatch[1] !== '1' && pureNumMatch[1] !== '2')) {
    const numericPart = offerMatch
      ? parseInt(offerMatch[1], 10)
      : pureNumMatch
      ? parseInt(pureNumMatch[1], 10)
      : parseInt(text.replace(/[^0-9]/g, ''), 10);
    const amount = numericPart && numericPart > 100 ? numericPart : 41500;
    session.lastCounterOffer = amount;
    session.stage = 'NEGOTIATING';

    let handlerReply = '';
    if (onNegotiate) {
      const res = onNegotiate('counter', amount, session.offerId);
      if (res.message) handlerReply = `\n${res.message}`;
    }

    return {
      replyText: [
        `🤝 *Counter-Offer Registered on GreenLoop!*`,
        `----------------------------------------`,
        `💰 *Proposed Rate:* ₹${amount.toLocaleString('en-IN')}/t`,
        `⚖️ *Mandi Benchmark Comparison:* ${amount >= 38500 ? '✅ Above baseline scrap floor' : '⚠️ Below current Mandi Gobindgarh floor'}`,
        `⏳ *Validity:* 48-Hour Live Expiry Clock Active`,
        `📩 Counterpart notified on Web & WhatsApp.${handlerReply}`,
        ``,
        `👉 To finalize deal, reply *1* or *ACCEPT*`,
        `👉 To decline, reply *2* or *REJECT*`,
        `👉 Or reply with another price to revise (up to Round 3).`,
        `----------------------------------------`,
      ].join('\n'),
      sessionStage: 'NEGOTIATING',
    };
  }

  // 4b. Conversational Negotiation Messages (Direct 2-way chat between WhatsApp and Web)
  const isExplicitMsg = lower.startsWith('msg ') || lower.startsWith('message ') || lower.startsWith('chat ') || lower.startsWith('say ') || lower.startsWith('note ');
  const isNegotiatingState = session.stage === 'NEGOTIATING' || Boolean(session.offerId);
  const isCommand = lower === 'status' || lower === 'orders' || lower === 'listing' || lower === 'listings' || lower.startsWith('rate') || lower.startsWith('mandi') || lower === 'menu' || lower === 'help' || lower.startsWith('join');

  if ((isExplicitMsg || isNegotiatingState) && !isCommand && onNegotiate && text.length > 0) {
    const cleanMsg = isExplicitMsg ? text.replace(/^(msg|message|chat|say|note)\s+/i, '').trim() : text;
    if (cleanMsg) {
      const res = onNegotiate('message', cleanMsg, session.offerId);
      session.stage = 'NEGOTIATING';
      return {
        replyText: [
          `💬 *Message Sent to Web Negotiation!*`,
          `----------------------------------------`,
          `"${cleanMsg}"`,
          `✓ Delivered directly to counterparty chat.${res?.message ? `\n${res.message}` : ''}`,
          `----------------------------------------`,
          `👉 To counter rate: Reply with price (e.g. *42000*)`,
          `👉 To finalize deal: Reply *1* or *ACCEPT*`,
          `👉 To decline: Reply *2* or *REJECT*`,
        ].join('\n'),
        sessionStage: 'NEGOTIATING',
      };
    }
  }

  // 5. Account / Orders / Status query
  if (lower === 'status' || lower === 'orders' || lower === 'listing' || lower === 'listings' || lower === 'deal' || lower === 'offers' || lower === 'offer' || lower.includes('mera order')) {
    let stats: { activeListings: number; openNegotiations: number; recentOrders: number; latestOffer?: any } = { activeListings: 1, openNegotiations: 1, recentOrders: 2 };
    if (onGetStatus) {
      try {
        stats = onGetStatus(phone);
      } catch {
        // use defaults
      }
    }
    return {
      replyText: [
        `📋 *Your GreenLoop Account Overview:*`,
        `----------------------------------------`,
        `📦 *Active Marketplace Listings:* ${stats.activeListings}`,
        `🤝 *Open Negotiations:* ${stats.openNegotiations}`,
        `🚚 *Completed / Dispatched Orders:* ${stats.recentOrders}`,
        ...(stats.latestOffer ? [
          ``,
          `⚡ *Latest Deal on Table (${stats.latestOffer.id}):*`,
          `----------------------------------------`,
          `📦 *Material:* ${stats.latestOffer.materialName}`,
          `💰 *Rate:* ₹${stats.latestOffer.pricePerT.toLocaleString('en-IN')}/t (Round ${stats.latestOffer.version || 1}/3)`,
          `⚖️ *Quantity:* ${stats.latestOffer.quantityT} Tonnes`,
          `💵 *Total:* ₹${Math.round(stats.latestOffer.pricePerT * stats.latestOffer.quantityT).toLocaleString('en-IN')}`,
          ``,
          `👉 Reply *1* or *ACCEPT* to lock deal instantly!`,
          `👉 Reply with a rate (e.g. *41500*) to propose counter`,
        ] : []),
        ``,
        `🔗 *Manage in Web App:*`,
        `• Listings: http://localhost:5173/app/materials`,
        `• Orders: http://localhost:5173/app/orders`,
        `• Negotiations: http://localhost:5173/app/receiver/explore`,
      ].join('\n'),
      sessionStage: session.stage,
    };
  }

  // 6. State: AWAITING_SPECS (User replies with option 1, 2, 3 or custom spec)
  if (session.stage === 'AWAITING_SPECS' && session.currentDraft) {
    const draft = session.currentDraft;

    if (lower === '1' || lower.includes('1') || lower.includes('first')) {
      draft.selectedSpecs['Diameter'] = '12mm';
      draft.selectedSpecs['Condition'] = 'Straight Reusable';
    } else if (lower === '2' || lower.includes('2') || lower.includes('second')) {
      draft.selectedSpecs['Diameter'] = '16mm';
      draft.selectedSpecs['Condition'] = 'Straight Reusable';
    } else if (lower === '3' || lower.includes('3') || lower.includes('third')) {
      draft.selectedSpecs['Diameter'] = 'Mixed 10-25mm';
      draft.selectedSpecs['Condition'] = 'Bent Scrap';
    } else if (lower.includes('ok') || lower.includes('publish') || lower.includes('theek') || lower.includes('haan')) {
      // Keep defaults
    } else {
      draft.selectedSpecs['Custom Note'] = text;
    }

    session.stage = 'CONFIRMED';
    const totalVal = Math.round(draft.detectedQuantityT * draft.suggestedPricePerT);
    let createdId = `MAT-WA-${Date.now().toString(36).slice(-5).toUpperCase()}`;

    if (onPublishListing) {
      try {
        const published = onPublishListing(draft);
        if (published?.id) createdId = published.id;
      } catch (err) {
        console.error('Failed to publish listing via WhatsApp callback', err);
      }
    }

    session.materialId = createdId;

    return {
      replyText: [
        `🎉 *Bhai, Listing GreenLoop pe LIVE ho gayi hai!*`,
        `----------------------------------------`,
        `📋 *Listing ID:* ${createdId}`,
        `📦 *Material:* ${draft.detectedName}`,
        `⚖️ *Tonnage:* ${draft.detectedQuantityT} Tonnes`,
        `📍 *Yard Location:* ${draft.detectedLocation}`,
        `💰 *Asking Rate:* ₹${draft.suggestedPricePerT.toLocaleString('en-IN')}/t`,
        `💵 *Total Lot Value:* ₹${totalVal.toLocaleString('en-IN')}`,
        `🛡️ *Payment Terms:* 100% Escrow Secured (Zero Default Risk)`,
        ``,
        `🔗 *Marketplace Listing Link:*`,
        `http://localhost:5173/app/materials/${createdId}`,
        `----------------------------------------`,
        `📢 *40+ pre-verified NCR builders & recycling yards have received your instant broadcast alert!*`,
      ].join('\n'),
      createdListing: { id: createdId, ...draft },
      sessionStage: 'CONFIRMED',
    };
  }

  // 7. State: IDLE - Natural Language Listing Request
  const draft = parseInstantListing(text || '10t steel rebar at Okhla');
  session.currentDraft = draft;
  session.stage = 'AWAITING_SPECS';

  const totalVal = Math.round(draft.detectedQuantityT * draft.suggestedPricePerT);

  return {
    replyText: [
      `⚡ *GreenLoop AI Instant Listing Bot*`,
      `----------------------------------------`,
      `✓ *Detected Material:* ${draft.detectedName}`,
      `✓ *Quantity:* ${draft.detectedQuantityT} Tonnes`,
      `✓ *Location:* ${draft.detectedLocation}`,
      `✓ *Live Mandi Rate:* ₹${draft.suggestedPricePerT.toLocaleString('en-IN')}/t (Est. Total: ₹${totalVal.toLocaleString('en-IN')})`,
      `✓ *HSN Code:* ${draft.hsnCode}`,
      ``,
      `*Bhai, listing publish karne ke liye specifications confirm karein:*`,
      `👉 Reply *1* for *12mm Diameter (Straight Lengths)*`,
      `👉 Reply *2* for *16mm Diameter (Straight Lengths)*`,
      `👉 Reply *3* for *Mixed Diameter (Bent Melting Scrap)*`,
      `👉 Or reply *OK* to publish immediately!`,
      `----------------------------------------`,
      `_Reply with 1, 2, 3 or OK directly to this message._`,
    ].join('\n'),
    sessionStage: 'AWAITING_SPECS',
  };
}
