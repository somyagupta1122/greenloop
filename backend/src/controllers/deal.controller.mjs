import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createDealController(dealService) {
  return {
    async get({ req, res, params, user }) {
      if (req.method !== "GET") return false;
      sendJson(res, 200, await dealService.getForUser({ dealId: params.id, user }));
      return true;
    },

    async createAmendment({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 201, await dealService.createAmendment({
        dealId: params.id,
        user,
        input: body,
      }));
      return true;
    },

    async approveAmendment({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 200, await dealService.approveAmendment({
        dealId: params.id,
        amendmentId: params.amendmentId,
        user,
        version: body.version,
      }));
      return true;
    },

    async initiatePayment({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 201, await dealService.initiatePayment({
        dealId: params.id,
        user,
        method: body.method,
        simulateOutcome: body.simulateOutcome,
      }));
      return true;
    },
  };
}
