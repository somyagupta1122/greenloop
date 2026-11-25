import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { requireThat } from "../validation.mjs";

const ISSUER = "greenloop";
const AUDIENCE = "greenloop-pickup";

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function invalidToken() {
  requireThat(false, "Pickup token is invalid or expired.", 401);
}

export function createPickupTokenService({
  secret,
  now = () => new Date(),
  expiresInSeconds = 7 * 24 * 60 * 60,
} = {}) {
  requireThat(typeof secret === "string" && Buffer.byteLength(secret) >= 32,
    "PICKUP_TOKEN_SECRET must contain at least 32 bytes.", 500);
  requireThat(Number.isInteger(expiresInSeconds) && expiresInSeconds > 0 && expiresInSeconds <= 30 * 24 * 60 * 60,
    "Pickup token lifetime must be between 1 second and 30 days.", 500);

  const signature = (input) => createHmac("sha256", secret).update(input).digest();

  return {
    issue({ bookingId, dealId, materialId, quantityT }) {
      requireThat(typeof bookingId === "string" && bookingId.length > 0, "Pickup token booking is required.", 500);
      requireThat(typeof dealId === "string" && dealId.length > 0, "Pickup token deal is required.", 500);
      const issuedAt = Math.floor(now().getTime() / 1000);
      const claims = {
        iss: ISSUER,
        aud: AUDIENCE,
        sub: bookingId,
        bookingId,
        dealId,
        materialId,
        quantityT,
        jti: randomUUID(),
        iat: issuedAt,
        exp: issuedAt + expiresInSeconds,
      };
      const unsigned = `${encode({ alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
      const token = `${unsigned}.${signature(unsigned).toString("base64url")}`;
      return {
        token,
        jti: claims.jti,
        issuedAt: new Date(issuedAt * 1000).toISOString(),
        expiresAt: new Date(claims.exp * 1000).toISOString(),
      };
    },

    verify(token) {
      if (typeof token !== "string" || token.length > 4096) invalidToken();
      const parts = token.split(".");
      if (parts.length !== 3 || parts.some((part) => !part)) invalidToken();

      let header;
      try {
        header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      } catch {
        invalidToken();
      }
      if (header?.alg !== "HS256" || header?.typ !== "JWT") invalidToken();

      const expected = signature(`${parts[0]}.${parts[1]}`);
      let received;
      try {
        received = Buffer.from(parts[2], "base64url");
      } catch {
        invalidToken();
      }
      if (expected.length !== received.length || !timingSafeEqual(expected, received)) invalidToken();

      let claims;
      try {
        claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      } catch {
        invalidToken();
      }
      const nowSeconds = Math.floor(now().getTime() / 1000);
      if (
        claims?.iss !== ISSUER ||
        claims?.aud !== AUDIENCE ||
        typeof claims?.bookingId !== "string" ||
        claims.sub !== claims.bookingId ||
        typeof claims?.dealId !== "string" ||
        typeof claims?.materialId !== "string" ||
        typeof claims?.quantityT !== "number" ||
        !Number.isFinite(claims.quantityT) ||
        claims.quantityT <= 0 ||
        typeof claims?.jti !== "string" ||
        !Number.isInteger(claims.iat) ||
        !Number.isInteger(claims.exp) ||
        claims.iat > nowSeconds + 60 ||
        claims.exp <= nowSeconds ||
        claims.exp <= claims.iat
      ) invalidToken();
      return claims;
    },
  };
}
