import { hasPilotAccess } from "../../lib/pilot-auth.js";
import { getScenario } from "../../lib/scenarios.js";
import { LIMITS, getContentLengthBytes } from "../../lib/validation.js";
import { createNegotiationDebrief, isProviderConfigured, AIProviderNotConfiguredError } from "../../lib/provider.js";

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 5;
const buckets = new Map();

function sendError(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

function applyCors(req, res) {
  const origin = req.headers?.origin || "";
  const allowed = (process.env.ALLOWED_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
  return !origin || allowed.includes(origin);
}

function rateAllowed(req) {
  const forwarded = req.headers?.["x-forwarded-for"];
  const key = (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : "") || "unknown";
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.startedAt >= WINDOW_MS) {
    buckets.set(key, { startedAt: now, count: 1 });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= MAX_REQUESTS;
}

function validatePayload(body) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false };
  if (Object.keys(body).some(key => !["scenarioId", "sessionId", "messages"].includes(key))) errors.push("unexpected_fields");
  if (typeof body.scenarioId !== "string" || !getScenario(body.scenarioId)) errors.push("unknown_scenario");
  if (typeof body.sessionId !== "string" || body.sessionId.length < 8 || body.sessionId.length > LIMITS.sessionIdChars) errors.push("invalid_session");
  if (!Array.isArray(body.messages) || body.messages.length < 2 || body.messages.length > LIMITS.messages) errors.push("invalid_messages");
  else {
    let total = 0, hasUser = false, hasAssistant = false;
    for (const message of body.messages) {
      if (!message || typeof message !== "object" || Array.isArray(message) ||
          Object.keys(message).some(key => !["role", "content"].includes(key)) ||
          !["user", "assistant"].includes(message.role) ||
          typeof message.content !== "string" || !message.content.trim() ||
          message.content.length > LIMITS.messageChars) {
        errors.push("invalid_message");
        break;
      }
      total += message.content.length;
      if (message.role === "user") hasUser = true;
      if (message.role === "assistant") hasAssistant = true;
    }
    if (total > LIMITS.totalChars) errors.push("history_too_long");
    if (!hasUser || !hasAssistant) errors.push("incomplete_dialogue");
  }
  return { ok: errors.length === 0, errors };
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
  if (!(req.headers?.["content-type"] || "").toLowerCase().includes("application/json")) {
    return sendError(res, 415, "UNSUPPORTED_MEDIA_TYPE", "Ожидается JSON.");
  }
  if (Number(req.headers?.["content-length"] || 0) > LIMITS.bodyBytes) {
    return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос слишком большой.");
  }
  if (!rateAllowed(req)) return sendError(res, 429, "RATE_LIMITED", "Слишком много запросов. Попробуйте позже.");

  let body = req.body;
  if (typeof body === "string") {
    if (getContentLengthBytes(body) > LIMITS.bodyBytes) return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос слишком большой.");
    try { body = JSON.parse(body); } catch { return sendError(res, 400, "INVALID_JSON", "Не удалось прочитать JSON."); }
  }
  if (!body || typeof body !== "object" || getContentLengthBytes(JSON.stringify(body)) > LIMITS.bodyBytes) {
    return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Запрос пустой или слишком большой.");
  }
  const validation = validatePayload(body);
  if (!validation.ok) return sendError(res, 400, "INVALID_REQUEST", "Проверьте историю диалога.");

  if (!isProviderConfigured()) return sendError(res, 503, "AI_NOT_CONFIGURED", "ИИ-собеседник пока не подключён.");
  try {
    const result = await createNegotiationDebrief({
      scenario: getScenario(body.scenarioId),
      messages: body.messages
    });
    return res.status(200).json({ debrief: result });
  } catch (error) {
    if (error instanceof AIProviderNotConfiguredError) return sendError(res, 503, "AI_NOT_CONFIGURED", "ИИ-собеседник пока не подключён.");
    console.error("negotiation_ai_debrief_error", { name: error?.name || "Error" });
    return sendError(res, 503, "AI_UNAVAILABLE", "Разбор временно недоступен. Попробуйте позже.");
  }
}
