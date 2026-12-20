import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createMarketPricingController(pricingService) {
  return {
    async getPassportPricing({ req, res, params, user }) {
      if (req.method !== "GET") return false;
      const pricing = await pricingService.getPassportPricing({ passportId: params.id, user });
      sendJson(res, 200, pricing);
      return true;
    },

    async previewPassportPricing({ req, res, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      const pricing = await pricingService.previewPassportPricing({
        passport: body.passport,
        location: body.location,
        user,
      });
      sendJson(res, 200, pricing);
      return true;
    },
  };
}
