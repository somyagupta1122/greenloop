import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

export function createOfferController(offerService) {
  return {
    async create({ req, res, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 201, await offerService.create({ user, input: body }));
      return true;
    },

    async createReceiverOffer({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 201, await offerService.createReceiverOffer({
        user,
        input: { ...body, passportId: params.id },
      }));
      return true;
    },

    async get({ req, res, params, user }) {
      if (req.method !== "GET") return false;
      sendJson(res, 200, await offerService.get({ offerId: params.id, user }));
      return true;
    },

    async update({ req, res, params, user }) {
      if (req.method !== "PATCH") return false;
      const body = await readJsonBody(req);
      sendJson(res, 200, await offerService.update({ offerId: params.id, user, input: body }));
      return true;
    },

    async accept({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 200, await offerService.accept({
        offerId: params.id,
        user,
        versionNumber: body.version,
      }));
      return true;
    },

    async reject({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      await readJsonBody(req);
      sendJson(res, 200, await offerService.reject({ offerId: params.id, user }));
      return true;
    },

    async checkout({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 201, await offerService.checkout({ offerId: params.id, user, input: body }));
      return true;
    },

    async addMessage({ req, res, params, user }) {
      if (req.method !== "POST") return false;
      const body = await readJsonBody(req);
      sendJson(res, 201, await offerService.addMessage({
        offerId: params.id,
        user,
        body: body.body || body.message || "",
      }));
      return true;
    },
  };
}
