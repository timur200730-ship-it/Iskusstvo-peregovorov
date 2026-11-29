export const LIMITS = Object.freeze({
  bodyBytes: 16_000,
  messages: 12,
  messageChars: 1_500,
  totalChars: 12_000,
  sessionIdChars: 128,
  maxTurn: 12
});

export function validateRespondPayload(body, getScenario) {
  const errors = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, errors: ["Тело запроса должно быть JSON-объектом."] };
  }

  const allowedKeys = new Set(["scenarioId", "sessionId", "turn", "messages"]);
  for (const key of Object.keys(body)) {
    if (!allowedKeys.has(key)) errors.push("В запросе есть неподдерживаемые поля.");
  }

  if (typeof body.scenarioId !== "string" || !getScenario(body.scenarioId)) {
    errors.push("Неизвестный сценарий.");
  }
  if (typeof body.sessionId !== "string" || body.sessionId.length < 8 || body.sessionId.length > LIMITS.sessionIdChars) {
    errors.push("Некорректный идентификатор сессии.");
  }
  if (!Number.isInteger(body.turn) || body.turn < 1 || body.turn > LIMITS.maxTurn) {
    errors.push("Некорректный номер хода.");
  }
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > LIMITS.messages) {
    errors.push("Недопустимое количество сообщений.");
  } else {
    let total = 0;
    for (const message of body.messages) {
      if (!message || typeof message !== "object" || Array.isArray(message) ||
          Object.keys(message).some(key => !["role", "content"].includes(key)) ||
          !["user", "assistant"].includes(message.role) ||
          typeof message.content !== "string" ||
          message.content.trim().length === 0 ||
          message.content.length > LIMITS.messageChars) {
        errors.push("Одно или несколько сообщений имеют неверный формат.");
        break;
      }
      total += message.content.length;
    }
    if (total > LIMITS.totalChars) errors.push("История диалога слишком длинная.");
    if (body.messages.at(-1)?.role !== "user") errors.push("Последнее сообщение должно быть репликой пользователя.");
  }

  return { ok: errors.length === 0, errors };
}

export function getContentLengthBytes(value) {
  if (typeof value !== "string") return 0;
  return new TextEncoder().encode(value).byteLength;
}
