import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createReceiverCartController(cartService) {
  return {
    async get({ req, res, user }) {
      if (req.method !== "GET") return false;
      sendJson(res, 200, { cart: await cartService.buildCart(user) });
      return true;
    },

    async addItem({ req, res, user }) {
      if (req.method !== "POST") return false;
      sendJson(res, 200, { cart: await cartService.addItem(user, await readJsonBody(req)) });
      return true;
    },

    async setItem({ req, res, user }) {
      if (req.method !== "PUT") return false;
      sendJson(res, 200, { cart: await cartService.setItem(user, await readJsonBody(req)) });
      return true;
    },

    async removeItem({ req, res, params, user }) {
      if (req.method !== "DELETE") return false;
      sendJson(res, 200, { cart: await cartService.removeItem(user, params.passportId) });
      return true;
    },

    async clear({ req, res, user }) {
      if (req.method !== "DELETE") return false;
      await cartService.clearCart(user);
      sendJson(res, 200, { cart: await cartService.buildCart(user) });
      return true;
    },

    async checkout({ req, res, user }) {
      if (req.method !== "POST") return false;
      sendJson(res, 201, await cartService.checkout(user, await readJsonBody(req)));
      return true;
    },
  };
}
