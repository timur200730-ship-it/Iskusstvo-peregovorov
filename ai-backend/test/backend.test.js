import test from "node:test";
import assert from "node:assert/strict";
import { getScenario, listScenarioIds } from "../lib/scenarios.js";
import { validateRespondPayload, LIMITS } from "../lib/validation.js";
import { isProviderConfigured, AIProviderNotConfiguredError, createNegotiationReply } from "../lib/provider.js";
import respondHandler from "../api/negotiation/respond.js";
import healthHandler from "../api/health.js";

const validPayload = {
  scenarioId: "work_project_deadline_v1",
  sessionId: "session-123456",
  turn: 1,
  messages: [{ role: "user", content: "Что для вас важно к этой дате?" }]
};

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

test("respond endpoint returns stable 503 while no real provider adapter exists", async () => {
  const req = { method: "POST", headers: { origin: "", "content-type": "application/json" }, body: validPayload };
  const res = mockResponse();
  await respondHandler(req, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.error.code, "AI_NOT_CONFIGURED");
  assert.equal(JSON.stringify(res.body).includes("privateGoals"), false);
});

test("respond endpoint rejects unsupported content type", async () => {
  const req = { method: "POST", headers: { origin: "", "content-type": "text/plain" }, body: validPayload };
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
  const headers = { origin: "", "content-type": "application/json", "x-forwarded-for": "198.51.100.77" };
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
