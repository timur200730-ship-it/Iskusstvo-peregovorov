import test from "node:test";
import assert from "node:assert/strict";
import { getScenario, listScenarioIds } from "../lib/scenarios.js";
import { validateRespondPayload, LIMITS } from "../lib/validation.js";
import { isProviderConfigured, AIProviderNotConfiguredError, createNegotiationReply } from "../lib/provider.js";

const validPayload = {
  scenarioId: "work_project_deadline_v1",
  sessionId: "session-123456",
  turn: 1,
  messages: [{ role: "user", content: "Что для вас важно к этой дате?" }]
};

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

test("provider is explicitly unavailable until configured", async () => {
  assert.equal(isProviderConfigured({}), false);
  await assert.rejects(() => createNegotiationReply(), AIProviderNotConfiguredError);
});
