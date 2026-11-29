import { hasPilotAccess } from "../../lib/pilot-auth.js";
import { getScenario } from "../../lib/scenarios.js";
import { LIMITS, validateRespondPayload, getContentLengthBytes } from "../../lib/validation.js";
import { createNegotiationReply, isProviderConfigured, AIProviderNotConfiguredError } from "../../lib/provider.js";

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 20;
const rateBuckets = new Map();

function sendError(res, status, code, message, extra = {}) {
  return res.status(status).json({ error: { code, message, ...extra } });
}

function getOrigin(req) {
  return req.headers?.origin || "";
}

function applyCors(req, res) {
  const origin = getOrigin(req);
  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",").map(value => value.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
  return !origin || allowed.includes(origin);
}

function checkRateLimit(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  const key = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "") || "unknown";
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || now - current.startedAt >= RATE_WINDOW_MS) {
    rateBuckets.set(key, { startedAt: now, count: 1 });
    return true;
  }
  current.count += 1;
  return current.count <= RATE_MAX_REQUESTS;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  const corsAllowed = applyCors(req, res);
  if (req.method === "OPTIONS") return res.status(corsAllowed ? 204 : 403).end();
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendError(res, 405, "METHOD_NOT_ALLOWED", "Используйте POST.");
  }
  if (!corsAllowed) return sendError(res, 403, "ORIGIN_NOT_ALLOWED", "Источник запроса не разрешён.");
  if (!hasPilotAccess(req)) return sendError(res, 401, "PILOT_ACCESS_REQUIRED", "Для доступа к пилоту введите код приглашения.");

  const contentType = req.headers?.["content-type"] || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return sendError(res, 415, "UNSUPPORTED_MEDIA_TYPE", "Ожидается запрос в формате JSON.");
  }

  const rawLength = Number(req.headers?.["content-length"] || 0);
  if (rawLength > LIMITS.bodyBytes) return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос слишком большой.");
  if (!checkRateLimit(req)) return sendError(res, 429, "RATE_LIMITED", "Слишком много запросов. Попробуйте позже.");

  let body = req.body;
  if (typeof body === "string") {
    if (getContentLengthBytes(body) > LIMITS.bodyBytes) return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос слишком большой.");
    try { body = JSON.parse(body); } catch { return sendError(res, 400, "INVALID_JSON", "Не удалось прочитать JSON."); }
  }
  if (!body || typeof body !== "object") return sendError(res, 400, "INVALID_REQUEST", "Проверьте данные запроса.");
  if (getContentLengthBytes(JSON.stringify(body)) > LIMITS.bodyBytes) {
    return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос слишком большой.");
  }

  const validation = validateRespondPayload(body, getScenario);
  if (!validation.ok) return sendError(res, 400, "INVALID_REQUEST", "Проверьте данные запроса.", { details: validation.errors });

  if (!isProviderConfigured()) {
    return sendError(res, 503, "AI_NOT_CONFIGURED", "ИИ-собеседник пока не подключён. Вы можете продолжить в офлайн-тренажёре.");
  }

  try {
    const scenario = getScenario(body.scenarioId);
    const result = await createNegotiationReply({ scenario, messages: body.messages, turn: body.turn });
    if (!result || typeof result.reply !== "string" || !result.reply.trim() || result.reply.length > 2_000) {
      return sendError(res, 502, "AI_INVALID_RESPONSE", "Сервис не получил корректный ответ. Попробуйте позже.");
    }
    return res.status(200).json({
      reply: result.reply.trim(),
      turn: body.turn + 1,
      scenarioState: { phase: "in_progress" },
      safety: result.safety
    });
  } catch (error) {
    if (error instanceof AIProviderNotConfiguredError) {
      return sendError(res, 503, "AI_NOT_CONFIGURED", "ИИ-собеседник пока не подключён.");
    }
    // Deliberately do not log request bodies, prompts, or conversation text.
    console.error("negotiation_ai_provider_error", { name: error?.name || "Error" });
    return sendError(res, 503, "AI_UNAVAILABLE", "ИИ-собеседник временно недоступен.");
  }
}
