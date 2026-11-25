import { readJsonBody } from "../middleware/validation.middleware.mjs";
import { sendJson } from "./response.mjs";

const BODY_LIMIT = 18 * 1024 * 1024;

export function createPassportController(passportService) {
  async function handle({ req, res, user }, passportId) {
    if (!["POST", "PATCH"].includes(req.method)) return false;
    const payload = await readJsonBody(req, BODY_LIMIT);
    const result = await passportService.createOrUpdatePassport({ passportId, payload, user });
    if (result.conflicts.length) {
      sendJson(res, 409, {
        error: "Some passport fields conflict with existing provider-confirmed values.",
        conflicts: result.conflicts,
        passport: result.passport,
        fields: result.fields,
        version: result.version,
      });
      return true;
    }
    sendJson(res, passportId ? 200 : 201, result);
    return true;
  }

  return {
    async create(context) {
      if (context.req.method !== "POST") return false;
      return handle(context);
    },
    async patch(context) {
      if (context.req.method !== "PATCH") return false;
      return handle(context, context.params.id);
    },
  };
}
