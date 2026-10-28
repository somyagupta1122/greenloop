import { readJsonBody } from '../middleware/validation.middleware.mjs';
import { sendJson } from './response.mjs';

export function createProviderIntelligenceController({ intelligenceService, assistantService }) {
  return {
    async analytics({ req, res, user }) {
      if (req.method !== 'GET') return false;
      sendJson(res, 200, { analytics: await intelligenceService.analytics(user) });
      return true;
    },
    async priceAdvice({ req, res, user }) {
      if (req.method !== 'POST') return false;
      const input = await readJsonBody(req);
      sendJson(res, 200, { advice: await intelligenceService.priceAdvice(user, input) });
      return true;
    },
    async assistant({ req, res, user }) {
      if (req.method !== 'POST') return false;
      sendJson(res, 200, await assistantService.message(user, await readJsonBody(req)));
      return true;
    },
    async session({ req, res, params, user }) {
      if (req.method !== 'GET') return false;
      sendJson(res, 200, await assistantService.get(user, params.sessionId));
      return true;
    },
    async resetSession({ req, res, params, user }) {
      if (req.method !== 'DELETE') return false;
      sendJson(res, 200, await assistantService.reset(user, params.sessionId));
      return true;
    },
  };
}
