import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createOrderLogisticsController(orderLogisticsService) {
  return {
    async getOrder({ req, res, params, user }) {
      if (req.method !== "GET") return false;
      sendJson(res, 200, await orderLogisticsService.getOrder({ orderId: params.id, user }));
      return true;
    },

    async createTransportRequest({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      await readJsonBody(req);
      sendJson(res, 201, await orderLogisticsService.requestTransport({ orderId: params.id, user }));
      return true;
    },

    async verifyPickup({ req, res }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 200, await orderLogisticsService.verifyPickup(body.pickupToken));
      return true;
    },
  };
}
