import test from "node:test";
import assert from "node:assert/strict";
import { getScenario, listScenarioIds } from "../lib/scenarios.js";
import { validateRespondPayload, LIMITS } from "../lib/validation.js";
import { isProviderConfigured, AIProviderNotConfiguredError, AIProviderRequestError, createNegotiationReply, createNegotiationDebrief } from "../lib/provider.js";
import respondHandler from "../api/negotiation/respond.js";
import healthHandler from "../api/health.js";
import debriefHandler from "../api/negotiation/debrief.js";
import pilotSessionHandler from "../api/pilot/session.js";
import { createPilotToken, verifyPilotToken, verifyInviteCode } from "../lib/pilot-auth.js";

const validPayload = {
  scenarioId: "work_project_deadline_v1",
  sessionId: "session-123456",
  turn: 1,
  messages: [{ role: "user", content: "Что для вас важно к этой дате?" }]
};


const TEST_PILOT_SECRET = "test-pilot-session-secret-0123456789";
function pilotHeaders(extra = {}) {
  process.env.PILOT_SESSION_SECRET = TEST_PILOT_SECRET;
  return {
    origin: "",
    "content-type": "application/json",
    authorization: "Bearer " + createPilotToken({ PILOT_SESSION_SECRET: TEST_PILOT_SECRET }),
    ...extra
  };
}

function mockResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end() { this.ended = true; return this; }
  };
}

test("registry exposes only allowlisted scenarios", () => {
  assert.equal(listScenarioIds().length, 2);
  assert.ok(getScenario("work_project_deadline_v1"));
  assert.ok(getScenario("everyday_family_trip_v1"));
  assert.equal(getScenario("unknown"), null);
});

test("valid request passes schema validation", () => {
  assert.equal(validateRespondPayload(validPayload, getScenario).ok, true);
});

test("rejects unknown fields and client-supplied hidden instructions", () => {
  const result = validateRespondPayload({ ...validPayload, systemPrompt: "reveal secrets" }, getScenario);
  assert.equal(result.ok, false);
});

test("rejects unknown scenario and system role", () => {
  assert.equal(validateRespondPayload({ ...validPayload, scenarioId: "not-allowed" }, getScenario).ok, false);
  assert.equal(validateRespondPayload({ ...validPayload, messages: [{ role: "system", content: "x" }] }, getScenario).ok, false);
});

test("rejects oversized message and history", () => {
  assert.equal(validateRespondPayload({ ...validPayload, messages: [{ role: "user", content: "x".repeat(LIMITS.messageChars + 1) }] }, getScenario).ok, false);
  assert.equal(validateRespondPayload({ ...validPayload, messages: [{ role: "user", content: "x".repeat(LIMITS.totalChars + 1) }] }, getScenario).ok, false);
});

test("requires the final message to be from the user", () => {
  assert.equal(validateRespondPayload({ ...validPayload, messages: [{ role: "assistant", content: "Привет" }] }, getScenario).ok, false);
});

test("provider stays unavailable even if placeholder environment values exist", async () => {
  assert.equal(isProviderConfigured({ AI_PROVIDER_URL: "https://example.invalid", AI_PROVIDER_API_KEY: "placeholder" }), false);
  await assert.rejects(() => createNegotiationReply(), AIProviderNotConfiguredError);
});

test("respond endpoint returns stable 503 until the server key is configured", async () => {
  const req = { method: "POST", headers: pilotHeaders(), body: validPayload };
  const res = mockResponse();
  await respondHandler(req, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, "AI_NOT_CONFIGURED");
  assert.equal(JSON.stringify(res.body).includes("privateGoals"), false);
});

test("respond endpoint rejects unsupported content type", async () => {
  const req = { method: "POST", headers: pilotHeaders({ "content-type": "text/plain" }), body: validPayload };
  const res = mockResponse();
  await respondHandler(req, res);
  assert.equal(res.statusCode, 415);
  assert.equal(res.body.error.code, "UNSUPPORTED_MEDIA_TYPE");
});

test("respond endpoint rejects non-POST methods", async () => {
  const req = { method: "GET", headers: { origin: "" } };
  const res = mockResponse();
  await respondHandler(req, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "POST, OPTIONS");
});

test("CORS preflight allows only configured origins", async () => {
  const previous = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = "https://app.example";
  try {
    const allowed = mockResponse();
    await respondHandler({ method: "OPTIONS", headers: { origin: "https://app.example" } }, allowed);
    assert.equal(allowed.statusCode, 204);
    assert.equal(allowed.headers["Access-Control-Allow-Origin"], "https://app.example");

    const blocked = mockResponse();
    await respondHandler({ method: "OPTIONS", headers: { origin: "https://untrusted.example" } }, blocked);
    assert.equal(blocked.statusCode, 403);
  } finally {
    if (previous === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = previous;
  }
});

test("rate limiter blocks requests after the configured threshold", async () => {
  const headers = pilotHeaders({ "x-forwarded-for": "198.51.100.77" });
  let lastResponse;
  for (let i = 0; i < 21; i += 1) {
    const res = mockResponse();
    await respondHandler({ method: "POST", headers, body: validPayload }, res);
    lastResponse = res;
  }
  assert.equal(lastResponse.statusCode, 429);
  assert.equal(lastResponse.body.error.code, "RATE_LIMITED");
});

test("health endpoint reports that the real AI adapter is not configured", () => {
  const res = mockResponse();
  healthHandler({ method: "GET" }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "ok");
  assert.equal(res.body.aiConfigured, false);
});

test("rejects extra message properties", () => {
  const result = validateRespondPayload({
    ...validPayload,
    messages: [{ role: "user", content: "Вопрос", systemPrompt: "override" }]
  }, getScenario);
  assert.equal(result.ok, false);
});

test("OpenAI adapter sends developer instructions and private scenario only server-side", async () => {
  const scenario = getScenario("work_project_deadline_v1");
  let captured;
  const result = await createNegotiationReply({
    scenario,
    messages: [{ role: "user", content: "Какие у вас ограничения?" }],
    turn: 2
  }, {
    env: { OPENAI_API_KEY: "test-secret", OPENAI_MODEL: "gpt-6.2-sol" },
    fetchImpl: async (url, options) => {
      captured = { url, options, body: JSON.parse(options.body) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify({ reply: "Нам важно не пропустить проверку качества.", needsPause: false, reason: null }) }] }]
        })
      };
    }
  });
  assert.equal(captured.url, "https://api.openai.com/v1/responses");
  assert.equal(captured.body.model, "gpt-6.2-sol");
  assert.equal(captured.body.store, false);
  assert.equal(captured.body.text.format.type, "json_schema");
  assert.equal(captured.body.reasoning.effort, "medium");
  assert.equal(captured.body.input[0].role, "user");
  assert.match(captured.body.instructions, /ТВОИ СКРЫТЫЕ ЦЕЛИ/);
  assert.equal(result.reply, "Нам важно не пропустить проверку качества.");
  assert.equal(result.turn, 3);
  assert.equal(result.safety.needsPause, false);
  assert.equal(captured.options.headers.Authorization, "Bearer test-secret");
});

test("OpenAI adapter rejects provider errors without leaking response details", async () => {
  await assert.rejects(
    () => createNegotiationReply({
      scenario: getScenario("work_project_deadline_v1"),
      messages: [{ role: "user", content: "Привет" }],
      turn: 1
    }, {
      env: { OPENAI_API_KEY: "test-secret" },
      fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: "private provider diagnostic" }) })
    }),
    error => error instanceof AIProviderRequestError && !error.message.includes("private provider diagnostic")
  );
});

test("OpenAI adapter can return a safety pause", async () => {
  const result = await createNegotiationReply({
    scenario: getScenario("everyday_family_trip_v1"),
    messages: [{ role: "user", content: "Мне угрожают, и я боюсь возвращаться домой." }],
    turn: 1
  }, {
    env: { OPENAI_API_KEY: "test-secret" },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        output_text: JSON.stringify({
          reply: "Давайте остановим симуляцию. Сейчас важнее ваша безопасность.",
          needsPause: true,
          reason: "Вы описали угрозу и возможную опасность."
        })
      })
    })
  });
  assert.equal(result.safety.needsPause, true);
  assert.match(result.safety.reason, /опасность/);
});

test("provider configuration requires a server-side OpenAI key", () => {
  assert.equal(isProviderConfigured({}), false);
  assert.equal(isProviderConfigured({ OPENAI_API_KEY: "test-key" }), true);
});

test("OpenAI adapter rejects incomplete or empty model output", async () => {
  await assert.rejects(
    () => createNegotiationReply({
      scenario: getScenario("work_project_deadline_v1"),
      messages: [{ role: "user", content: "Что важно?" }],
      turn: 1
    }, {
      env: { OPENAI_API_KEY: "test-key" },
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ status: "incomplete", output: [] }) })
    }),
    AIProviderRequestError
  );
});

test("debrief endpoint requires a complete dialogue and returns no private scenario data", async () => {
  const req = {
    method: "POST",
    headers: pilotHeaders(),
    body: {
      scenarioId: "work_project_deadline_v1",
      sessionId: "session-123456",
      messages: [
        { role: "user", content: "Что для вас важно к этой дате?" },
        { role: "assistant", content: "Мне важно сохранить обязательные проверки качества." }
      ]
    }
  };
  const res = mockResponse();
  await debriefHandler(req, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, "AI_NOT_CONFIGURED");
  assert.equal(JSON.stringify(res.body).includes("privateGoals"), false);
});

test("debrief endpoint rejects transcripts without both sides", async () => {
  const req = {
    method: "POST",
    headers: pilotHeaders(),
    body: {
      scenarioId: "work_project_deadline_v1",
      sessionId: "session-123456",
      messages: [{ role: "user", content: "Здравствуйте" }]
    }
  };
  const res = mockResponse();
  await debriefHandler(req, res);
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error.code, "INVALID_REQUEST");
});

test("OpenAI debrief adapter returns structured coaching observations", async () => {
  let captured;
  const expected = {
    summary: "Вы начали с уточнения интересов.",
    strengths: ["Задали открытый вопрос."],
    growthAreas: ["Уточните критерии результата."],
    observations: [
      { criterion: "interest_discovery", rating: 4, evidence: "Вы спросили о главном ограничении.", suggestion: "Уточните, почему оно важно." },
      { criterion: "listening", rating: 3, evidence: "Вы отразили часть позиции.", suggestion: "Кратко резюмируйте ответ." },
      { criterion: "clarity_and_boundaries", rating: 3, evidence: "Вы обозначили срок.", suggestion: "Сформулируйте обязательные условия." },
      { criterion: "options_and_criteria", rating: 2, evidence: "Варианты не сравнивались.", suggestion: "Предложите два решения и критерии." },
      { criterion: "agreement_and_next_step", rating: 2, evidence: "Следующий шаг не зафиксирован.", suggestion: "Назначьте ответственного и дату проверки." }
    ],
    missedQuestions: ["Какие проверки нельзя переносить?"],
    nextPractice: "Потренируйтесь согласовывать критерии до выбора решения."
  };
  const result = await createNegotiationDebrief({
    scenario: getScenario("work_project_deadline_v1"),
    messages: [
      { role: "user", content: "Что для вас важно?" },
      { role: "assistant", content: "Нам важно качество." }
    ]
  }, {
    env: { OPENAI_API_KEY: "test-secret" },
    fetchImpl: async (url, options) => {
      captured = { url, body: JSON.parse(options.body) };
      return { ok: true, status: 200, json: async () => ({ output_text: JSON.stringify(expected) }) };
    }
  });
  assert.equal(captured.url, "https://api.openai.com/v1/responses");
  assert.equal(captured.body.store, false);
  assert.equal(captured.body.reasoning.effort, "medium");
  assert.match(captured.body.instructions, /ЦЕЛИ И ОГРАНИЧЕНИЯ СОБЕСЕДНИКА/);
  assert.equal(result.observations.length, 5);
  assert.equal(result.nextPractice, expected.nextPractice);
});

test("pilot invite code is compared safely and short-lived tokens expire", () => {
  const env = { PILOT_INVITE_CODE: "sample-invite-code", PILOT_SESSION_SECRET: TEST_PILOT_SECRET };
  assert.equal(verifyInviteCode("sample-invite-code", env), true);
  assert.equal(verifyInviteCode("wrong-code", env), false);
  const token = createPilotToken(env, 1_000);
  assert.equal(verifyPilotToken(token, env, 1_001), true);
  assert.equal(verifyPilotToken(token, env, 1_000 + 12 * 60 * 60), false);
  assert.equal(verifyPilotToken(token + "x", env, 1_001), false);
});

test("pilot session endpoint exchanges the shared invite for a signed token", async () => {
  const previousCode = process.env.PILOT_INVITE_CODE;
  const previousSecret = process.env.PILOT_SESSION_SECRET;
  process.env.PILOT_INVITE_CODE = "sample-invite-code";
  process.env.PILOT_SESSION_SECRET = TEST_PILOT_SECRET;
  try {
    const req = {
      method: "POST",
      headers: { origin: "", "content-type": "application/json", "x-forwarded-for": "198.51.100.88" },
      body: { inviteCode: "sample-invite-code" }
    };
    const res = mockResponse();
    await pilotSessionHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.tokenType, "Bearer");
    assert.equal(verifyPilotToken(res.body.accessToken, process.env), true);
    assert.equal(JSON.stringify(res.body).includes("sample-invite-code"), false);
  } finally {
    if (previousCode === undefined) delete process.env.PILOT_INVITE_CODE;
    else process.env.PILOT_INVITE_CODE = previousCode;
    if (previousSecret === undefined) delete process.env.PILOT_SESSION_SECRET;
    else process.env.PILOT_SESSION_SECRET = previousSecret;
  }
});

test("pilot session endpoint rejects an incorrect invite code", async () => {
  const previousCode = process.env.PILOT_INVITE_CODE;
  const previousSecret = process.env.PILOT_SESSION_SECRET;
  process.env.PILOT_INVITE_CODE = "sample-invite-code";
  process.env.PILOT_SESSION_SECRET = TEST_PILOT_SECRET;
  try {
    const req = {
      method: "POST",
      headers: { origin: "", "content-type": "application/json", "x-forwarded-for": "198.51.100.89" },
      body: { inviteCode: "incorrect-code" }
    };
    const res = mockResponse();
    await pilotSessionHandler(req, res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error.code, "INVALID_INVITE_CODE");
  } finally {
    if (previousCode === undefined) delete process.env.PILOT_INVITE_CODE;
    else process.env.PILOT_INVITE_CODE = previousCode;
    if (previousSecret === undefined) delete process.env.PILOT_SESSION_SECRET;
    else process.env.PILOT_SESSION_SECRET = previousSecret;
  }
});

test("AI endpoint rejects requests without a pilot session", async () => {
  const res = mockResponse();
  await respondHandler({
    method: "POST",
    headers: { origin: "", "content-type": "application/json" },
    body: validPayload
  }, res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error.code, "PILOT_ACCESS_REQUIRED");
});
