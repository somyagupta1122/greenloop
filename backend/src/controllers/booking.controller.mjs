import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createBookingController(inventoryService) {
  return {
    async confirmReservation({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      const result = await inventoryService.confirmBooking({
        user,
        reservationId: params.id,
        destination: body.destination,
        deliveryDate: body.deliveryDate,
        deliveryMode: body.deliveryMode,
      });
      sendJson(res, 201, result);
      return true;
    },
  };
}
