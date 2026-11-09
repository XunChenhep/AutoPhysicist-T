import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import test from "node:test";
import { humanRelayCompletion } from "../../tools/live-relay-response.mjs";
import { automaticReportedUsage, decodeAutomaticResponse, type V4AutomaticWireResponse } from "../src/v4/automaticTransport.js";

const wire = (response: unknown): V4AutomaticWireResponse => ({ httpStatus: 200, responseText: JSON.stringify(response),
  complete: true, failure: null, providerRequestId: null });

test("human relay completion preserves exact authored text and reports unmeasured usage as unknown", () => {
  const text = " {\"note\":\"Synthetic response with Unicode 公式 and \\\\alpha\"}\r\n";
  const response = humanRelayCompletion({ id: "chatcmpl-test-000001", model: "synthetic-human-relay", text, nowMs: 1234567 });
  assert.deepEqual(response, { id: "chatcmpl-test-000001", object: "chat.completion", created: 1234, model: "synthetic-human-relay",
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] });
  assert.equal(Object.hasOwn(response, "usage"), false);
  const raw = wire(response), before = JSON.stringify(raw);
  const expected = { status: "unknown", inputTokens: null, outputTokens: null, cost: null };
  assert.deepEqual(automaticReportedUsage(raw, "openai-compatible"), expected);
  assert.deepEqual(decodeAutomaticResponse(raw, "openai-compatible").usage, expected);
  assert.equal(decodeAutomaticResponse(raw, "openai-compatible").response, text);
  assert.equal(JSON.stringify(raw), before, "read-only decoding does not rewrite a saved transport receipt");
});

test("real provider zero counts and historical relay zero receipts are preserved, not globally reinterpreted", () => {
  const response = { ...humanRelayCompletion({ id: "historical-fixture", model: "synthetic-provider", text: "{}", nowMs: 1234567 }),
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  const raw = wire(response), before = JSON.stringify(raw);
  const expected = { status: "provider_reported", inputTokens: 0, outputTokens: 0, cost: null };
  assert.deepEqual(automaticReportedUsage(raw, "openai-compatible"), expected);
  assert.deepEqual(decodeAutomaticResponse(raw, "openai-compatible").usage, expected);
  assert.equal(JSON.stringify(raw), before);
});

test("the actual relay success path uses the unmeasured completion builder without manufacturing usage", async () => {
  const source = await fs.readFile(new URL("../../tools/live-api-relay.mjs", import.meta.url), "utf8");
  assert.match(source, /import \{ humanRelayCompletion \} from "\.\/live-relay-response\.mjs"/);
  assert.match(source, /endLongJsonResponse\(response, humanRelayCompletion\(\{/);
  assert.doesNotMatch(source, /\busage\s*:/);
  assert.doesNotMatch(source, /\b(?:prompt_tokens|completion_tokens|total_tokens|input_tokens|output_tokens)\s*:/);
});
