import { verifyInviteCode, createPilotToken, PILOT_TOKEN_TTL_SECONDS } from "../../lib/pilot-auth.js";
import { getContentLengthBytes } from "../../lib/validation.js";

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 5;
const attempts = new Map();

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

function cors(req, res) {
  const origin = req.headers?.origin || "";
  const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
  return !origin || allowed.includes(origin);
}

function allowAttempt(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  const key = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "") || "unknown";
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now - entry.startedAt >= WINDOW_MS) {
    attempts.set(key, { startedAt: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_ATTEMPTS;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const allowed = cors(req, res);
  if (req.method === "OPTIONS") return res.status(allowed ? 204 : 403).end();
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendError(res, 405, "METHOD_NOT_ALLOWED", "Используйте POST.");
  }
  if (!allowed) return sendError(res, 403, "ORIGIN_NOT_ALLOWED", "Источник запроса не разрешён.");
  if (!(req.headers?.["content-type"] || "").toLowerCase().includes("application/json")) {
    return sendError(res, 415, "UNSUPPORTED_MEDIA_TYPE", "Ожидается JSON.");
  }
  if (!allowAttempt(req)) return sendError(res, 429, "RATE_LIMITED", "Слишком много попыток. Попробуйте через минуту.");
  let body = req.body;
  if (typeof body === "string") {
    if (getContentLengthBytes(body) > 2_000) return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос слишком большой.");
    try { body = JSON.parse(body); } catch { return sendError(res, 400, "INVALID_JSON", "Не удалось прочитать JSON."); }
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      Object.keys(body).some(key => key !== "inviteCode") ||
      typeof body.inviteCode !== "string" || body.inviteCode.length < 8 || body.inviteCode.length > 128) {
    return sendError(res, 400, "INVALID_REQUEST", "Введите корректный код приглашения.");
  }
  if (!verifyInviteCode(body.inviteCode)) return sendError(res, 401, "INVALID_INVITE_CODE", "Код приглашения не подошёл.");
  try {
    return res.status(200).json({
      accessToken: createPilotToken(),
      tokenType: "Bearer",
      expiresIn: PILOT_TOKEN_TTL_SECONDS
    });
  } catch {
    return sendError(res, 503, "PILOT_ACCESS_NOT_CONFIGURED", "Доступ к пилоту пока не настроен.");
  }
}
