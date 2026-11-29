import { createHmac, timingSafeEqual } from "node:crypto";

const TOKEN_TTL_SECONDS = 12 * 60 * 60;
const TOKEN_AUDIENCE = "negotiation-pilot";

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyInviteCode(candidate, env = process.env) {
  const expected = env.PILOT_INVITE_CODE;
  if (typeof candidate !== "string" || !expected || candidate.length > 128) return false;
  return safeEqual(candidate, expected);
}

export function createPilotToken(env = process.env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const secret = env.PILOT_SESSION_SECRET;
  if (typeof secret !== "string" || secret.length < 32) throw new Error("Pilot session signing is not configured");
  const payload = Buffer.from(JSON.stringify({
    sub: "closed-pilot",
    aud: TOKEN_AUDIENCE,
    iat: nowSeconds,
    exp: nowSeconds + TOKEN_TTL_SECONDS
  })).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return payload + "." + signature;
}

export function verifyPilotToken(token, env = process.env, nowSeconds = Math.floor(Date.now() / 1000)) {
  const secret = env.PILOT_SESSION_SECRET;
  if (typeof token !== "string" || token.length > 1024 || typeof secret !== "string" || secret.length < 32) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, suppliedSignature] = parts;
  const expectedSignature = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(suppliedSignature, expectedSignature)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return claims?.sub === "closed-pilot" &&
      claims?.aud === TOKEN_AUDIENCE &&
      Number.isInteger(claims?.iat) &&
      Number.isInteger(claims?.exp) &&
      claims.iat <= nowSeconds + 60 &&
      claims.exp > nowSeconds &&
      claims.exp - claims.iat === TOKEN_TTL_SECONDS;
  } catch {
    return false;
  }
}

export function hasPilotAccess(req, env = process.env) {
  const header = req.headers?.authorization || req.headers?.Authorization || "";
  const match = typeof header === "string" ? header.match(/^Bearer ([A-Za-z0-9_.-]+)$/) : null;
  return Boolean(match && verifyPilotToken(match[1], env));
}

export const PILOT_TOKEN_TTL_SECONDS = TOKEN_TTL_SECONDS;
