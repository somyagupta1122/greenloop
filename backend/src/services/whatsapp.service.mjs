/**
 * Automated WhatsApp Service (Twilio Sandbox & Inbound Listing Webhook)
 */

import { handleIncomingWhatsAppMessage } from '../../../shared/domain/whatsappBotEngine.ts';

export function createWhatsAppService({ datasetModel, offerService, userModel, database } = {}) {
  const recentMessages = [];

  return {
    getRecentMessages() {
      return [...recentMessages].slice(-50);
    },

    handleIncomingWebhook({ from, body }) {
      const fromPhone = from || 'contractor';
      recentMessages.push({
        id: `in-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fromPhone,
        messageText: body,
        direction: 'inbound',
        timestamp: new Date().toISOString(),
      });

      const result = handleIncomingWhatsAppMessage(fromPhone, body, {
        onPublishListing: (draft) => {
          if (!datasetModel) {
            return {
              id: `MAT-WA-${Date.now().toString(36).slice(-5).toUpperCase()}`,
              name: draft.detectedName,
            };
          }
          return datasetModel.transaction(() => {
            const dataset = datasetModel.load();
            const cleanId = `MAT-WA-${Date.now().toString(36).slice(-5).toUpperCase()}`;
            const newMaterial = {
              id: cleanId,
              projectId: dataset.projects?.[0]?.id || 'project-1',
              type: draft.detectedType || 'steel',
              name: draft.detectedName,
              quantityT: draft.detectedQuantityT,
              quantityRangeT: [draft.detectedQuantityT, draft.detectedQuantityT],
              condition: 'good',
              grade: 'A',
              confidence: 0.95,
              pricePerT: draft.suggestedPricePerT,
              status: 'passport-ready',
              listingStatus: 'active',
              surveyedAt: new Date().toISOString(),
              specifications: draft.selectedSpecs,
              specificationBadges: Object.values(draft.selectedSpecs || {}),
              surveyNotes: `Created via GreenLoop WhatsApp Bot by ${fromPhone}`,
              evidence: [],
            };
            datasetModel.save({
              ...dataset,
              materials: [newMaterial, ...(dataset.materials || [])],
            });
            return { id: cleanId, name: newMaterial.name };
          });
        },
        onNegotiate: (action, amount, offerId) => {
          if (!datasetModel) return { success: true, message: '' };
          try {
            const dataset = datasetModel.load();
            let targetOffer = offerId
              ? dataset.offers?.find(o => o.id === offerId)
              : dataset.offers?.find(o => o.status === 'pending');
            if (!targetOffer && dataset.offers?.length) {
              targetOffer = dataset.offers[0];
            }
            if (!targetOffer) return { success: false, message: 'No active offers found.' };

            const demand = dataset.demands?.find(d => d.id === targetOffer.demandId);
            const material = dataset.materials?.find(m => m.id === targetOffer.passportId);
            const providerId = datasetModel.ownerId(material?.id);
            const buyerId = datasetModel.ownerId(demand?.receiverId);

            let user;
            if (userModel && database) {
              try {
                const allUsers = database.prepare("SELECT * FROM users").all();
                for (const u of allUsers) {
                  const prof = JSON.parse(u.profile || '{}');
                  const cleanUserPhone = String(prof.phone || '').replace(/[^0-9]/g, '');
                  const cleanFrom = String(fromPhone || '').replace(/[^0-9]/g, '');
                  if (cleanUserPhone && cleanFrom && (cleanUserPhone.includes(cleanFrom) || cleanFrom.includes(cleanUserPhone))) {
                    user = userModel.toProfile(u);
                    break;
                  }
                }
              } catch {}
            }

            if (!user) {
              const versions = database ? database.prepare("SELECT * FROM offer_versions WHERE offer_id=? ORDER BY version DESC").all(targetOffer.id) : [];
              const latest = versions[0];
              const actorId = (latest && latest.proposed_by === 'receiver') ? providerId : (buyerId || providerId);
              const actorRole = (latest && latest.proposed_by === 'receiver') ? 'provider' : 'receiver';
              user = userModel?.findProfileById(actorId) || {
                id: actorId,
                activeWorkspace: actorRole,
                workspaces: ['provider', 'receiver'],
              };
            }

            if (user && !user.activeWorkspace) {
              user.activeWorkspace = user.id === providerId ? 'provider' : 'receiver';
              user.workspaces = ['provider', 'receiver'];
            }

            if (offerService) {
              if (action === 'accept') {
                const versions = database ? database.prepare("SELECT * FROM offer_versions WHERE offer_id=? ORDER BY version DESC").all(targetOffer.id) : [];
                const latest = versions[0];
                const res = offerService.accept({
                  offerId: targetOffer.id,
                  user,
                  versionNumber: Number(latest?.version || 1),
                });
                return {
                  success: true,
                  message: `Offer #${targetOffer.id} accepted. Booking #${res.deal?.bookingId || 'BK-CONFIRMED'} generated in My Orders.`,
                  orderId: res.deal?.bookingId,
                };
              }
              if (action === 'reject') {
                offerService.reject({ offerId: targetOffer.id, user });
                return {
                  success: true,
                  message: `Offer #${targetOffer.id} was declined and closed.`,
                };
              }
              if (action === 'counter' && amount) {
                const res = offerService.update({
                  offerId: targetOffer.id,
                  user,
                  input: { pricePerT: amount },
                });
                return {
                  success: true,
                  message: `Counter-offer of ₹${amount.toLocaleString('en-IN')}/t recorded for Round ${res.version.version} of 3.`,
                };
              }
              if (action === 'message' && amount) {
                const textMsg = String(amount).trim();
                offerService.addMessage({ offerId: targetOffer.id, user, body: textMsg });
                const isProvider = user.id === providerId;
                const counterpartyId = isProvider ? buyerId : providerId;
                const counterparty = userModel?.findProfileById(counterpartyId);
                const toPhone = counterparty?.phone || (isProvider ? process.env.USER_PHONE : process.env.DEFAULT_NOTIFY_PHONE);
                if (toPhone && whatsAppService?.sendWhatsAppMessage) {
                  whatsAppService.sendWhatsAppMessage({
                    toPhone,
                    messageText: `💬 *New Message on Offer #${targetOffer.id}* from ${user.name || (isProvider ? "Provider" : "Buyer")}:\n"${textMsg}"\n\n👉 Reply directly to respond on WhatsApp!`,
                  }).catch(() => {});
                }
                return {
                  success: true,
                  message: `Message delivered to Web negotiation chat for Offer #${targetOffer.id}.`,
                };
              }
            }

            return { success: true, message: `Deal terms updated for Offer #${targetOffer.id}.` };
          } catch (e) {
            return { success: false, message: e instanceof Error ? e.message : 'Negotiation action failed' };
          }
        },
        onGetStatus: (phone) => {
          if (!datasetModel) return { activeListings: 1, openNegotiations: 1, recentOrders: 1, latestOffer: null };
          try {
            const dataset = datasetModel.load();
            const pendingOffers = (dataset.offers || []).filter(o => o.status === 'pending');
            const latestOffer = pendingOffers[pendingOffers.length - 1] || dataset.offers?.[0];
            let latestOfferDetail = null;
            if (latestOffer) {
              const mat = dataset.materials?.find(m => m.id === latestOffer.passportId);
              let latestVersion = null;
              if (database) {
                try {
                  const rows = database.prepare("SELECT * FROM offer_versions WHERE offer_id=? ORDER BY version DESC").all(latestOffer.id);
                  latestVersion = rows[0];
                } catch {}
              }
              latestOfferDetail = {
                id: latestOffer.id,
                materialName: mat?.name || mat?.type || 'Salvaged Material',
                pricePerT: latestVersion?.price_per_t || latestOffer.pricePerT || 42000,
                quantityT: latestVersion?.quantity_t || latestOffer.offeredQuantityT || 1,
                version: latestVersion?.version || 1,
              };
            }
            return {
              activeListings: (dataset.materials || []).filter(m => m.listingStatus === 'active').length,
              openNegotiations: pendingOffers.length,
              recentOrders: (dataset.bookings || []).length,
              latestOffer: latestOfferDetail,
            };
          } catch {
            return { activeListings: 1, openNegotiations: 1, recentOrders: 1, latestOffer: null };
          }
        },
      });

      recentMessages.push({
        id: `reply-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        toPhone: fromPhone,
        messageText: result.replyText,
        direction: 'outbound',
        timestamp: new Date().toISOString(),
      });

      const escapedReply = result.replyText
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

      const twiml = `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Message>${escapedReply}</Message>\n</Response>`;

      return {
        replyText: result.replyText,
        twiml,
        createdListing: result.createdListing,
        sessionStage: result.sessionStage,
      };
    },

    async sendWhatsAppMessage({ toPhone, messageText }) {
      const accountSid = process.env.TWILIO_ACCOUNT_SID;
      const authToken = process.env.TWILIO_AUTH_TOKEN;
      const fromNumber = process.env.TWILIO_WHATSAPP_FROM || '+17372508034';

      let cleanTo = String(toPhone || '').replace(/[^0-9]/g, '');
      if (cleanTo.length === 10) cleanTo = `91${cleanTo}`;
      if (!cleanTo.startsWith('+')) cleanTo = `+${cleanTo}`;

      recentMessages.push({
        id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        toPhone: cleanTo,
        messageText,
        direction: 'outbound',
        timestamp: new Date().toISOString(),
        mode: accountSid && authToken ? 'twilio' : 'simulated',
      });

      if (!accountSid || !authToken) {
        return {
          success: true,
          mode: 'simulated',
          note: 'Saved to simulated WhatsApp registry for testing',
        };
      }

      // Format recipient phone number with country code
      const twilioFrom = fromNumber.startsWith('whatsapp:') ? fromNumber : `whatsapp:${fromNumber}`;
      const twilioTo = cleanTo.startsWith('whatsapp:') ? cleanTo : `whatsapp:${cleanTo}`;

      try {
        const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
        const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;

        const params = new URLSearchParams();
        params.append('From', twilioFrom);
        params.append('To', twilioTo);
        params.append('Body', messageText);

        const response = await fetch(url, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        });

        const data = await response.json();

        if (!response.ok) {
          console.warn(`[Twilio WhatsApp] API Outbound failed (${response.status}):`, data.message);
          return {
            success: false,
            mode: 'twilio',
            error: data.code === 21654
              ? `Twilio Sandbox active session needed: Reply to the bot from your phone (+1 415 523 8886) to open the 24h window.`
              : data.message || `Twilio API error: ${response.status}`,
            data,
          };
        }

        return {
          success: true,
          mode: 'twilio',
          sid: data.sid,
          status: data.status,
          to: cleanTo,
        };
      } catch (err) {
        return {
          success: false,
          mode: 'twilio',
          error: err instanceof Error ? err.message : 'Failed to call Twilio API',
        };
      }
    },
  };
}
