import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createReservationController(inventoryService) {
  return {
    async create({ req, res, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      const reservation = await inventoryService.createReservation({
        user,
        passportId: body.passportId,
        quantityT: body.quantityT,
        idempotencyKey: body.idempotencyKey,
      });
      sendJson(res, 201, { reservation });
      return true;
    },

    async publish({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      const result = await inventoryService.publish({
        user,
        passportId: params.id,
        mode: body.mode,
      });
      sendJson(res, 200, result);
      return true;
    },
  };
}
