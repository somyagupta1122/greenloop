import { randomUUID } from "node:crypto";

export function createTransportRequestService({ now = () => new Date() } = {}) {
  return {
    createRequest({ bookingId }) {
      return {
        id: `TR-${randomUUID()}`,
        bookingId,
        status: "requested",
        createdAt: now().toISOString(),
      };
    },
  };
}
