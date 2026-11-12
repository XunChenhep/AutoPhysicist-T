import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { automaticModelBinding, decodeAutomaticResponse, dispatchAutomaticOnce, supportsOfficialDeepSeekJsonOutput } from "../src/v4/automaticTransport.js";
import { validateV4Result } from "../src/v4/contract.js";
import type { ModelConfig } from "../src/types.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { MODEL_CAPACITY_POLICY } from "../../shared/model-capacity.mjs";

const jsonPrompt = 'Return exactly one JSON object. RESPONSE_STRUCTURE: {"answer":"your answer"}\nOriginal evidence stays verbatim: α + β.';
const registered: ModelConfig = { id: "saved-official-api", provider: "openai-compatible", label: "Saved API",
  model: "deepseek-flash", baseUrl: "https://api.deepseek.com", temperatureOverride: 0.2 };
function prepared(prompt = jsonPrompt): V4PreparedInput {
  return { protocolId: "transport-test-only", protocolSha256: "a".repeat(64), prompt,
    promptSha256: createHash("sha256").update(prompt).digest("hex"), inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt),
    contextTokens: MODEL_CAPACITY_POLICY.contextTokens, maxOutputTokens: MODEL_CAPACITY_POLICY.maxOutputTokens, safetyTokens: MODEL_CAPACITY_POLICY.safetyTokens,
    estimateKind: "utf8_byte_upper_bound", readArtifactIds: [], sourceReceipts: [], responseTemplate: { answer: "your answer" } };
}
const providerReply = (content: string, finishReason = "stop") => JSON.stringify({ choices: [{ message: { content }, finish_reason: finishReason }],
  usage: { prompt_tokens: 11, completion_tokens: 7 } });
async function captured(model = registered, prompt = jsonPrompt, raw = providerReply('{"answer":"unchanged"}'), status = 200) {
  const preparedInput = prepared(prompt), before = structuredClone(preparedInput);
  const requests: Array<{ url: string; init: RequestInit; body: Record<string, unknown> }> = [];
  const wire = await dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput, signal: new AbortController().signal,
    fetch: (async (url, init) => {
      requests.push({ url: String(url), init: init!, body: JSON.parse(String(init!.body)) as Record<string, unknown> });
      return new Response(raw, { status, headers: { "x-request-id": "offline-json-mode-test" } });
    }) as typeof fetch });
  assert.deepEqual(preparedInput, before, "transport must not change the prepared prompt or its identity");
  assert.equal(requests.length, 1, "each transport invocation has exactly one dispatch and no retry/fallback");
  assert.equal(wire.responseText, raw, "the complete raw provider receipt must remain unchanged");
  return { wire, request: requests[0], preparedInput };
}

test("official DeepSeek JSON adapter adds only the documented response_format at root and v1 endpoints", async t => {
  for (const baseUrl of ["https://api.deepseek.com", "https://api.deepseek.com/", "https://api.deepseek.com/v1", "https://api.deepseek.com/v1/", "https://api.deepseek.com:443/v1"]) {
    await t.test(baseUrl, async () => {
      const model = { ...registered, baseUrl }, result = await captured(model);
      assert.equal(supportsOfficialDeepSeekJsonOutput(automaticModelBinding(model), jsonPrompt), true);
      assert.equal(result.request.url, `${automaticModelBinding(model).baseUrl}/chat/completions`);
      assert.deepEqual(result.request.body, { model: model.model, messages: [{ role: "user", content: jsonPrompt }], stream: false,
        max_tokens: MODEL_CAPACITY_POLICY.maxOutputTokens, temperature: 0.2, response_format: { type: "json_object" } });
      assert.deepEqual(result.request.init.headers, { "Content-Type": "application/json", Accept: "application/json" });
      assert.equal(result.request.init.redirect, "error"); assert.equal(result.request.init.credentials, "omit");
      assert.equal(decodeAutomaticResponse(result.wire, model.provider).response, '{"answer":"unchanged"}');
    });
  }
});

test("the official adapter mapping is independent of model/display names and preserves a missing temperature", async () => {
  const model = { ...registered, id: "arbitrary-id", label: "Arbitrary label", model: "documented-provider-model", temperatureOverride: undefined };
  const { request } = await captured(model, 'Return json. Example: {"answer":"value"}');
  assert.deepEqual(request.body, { model: model.model, messages: [{ role: "user", content: 'Return json. Example: {"answer":"value"}' }], stream: false,
    max_tokens: MODEL_CAPACITY_POLICY.maxOutputTokens, response_format: { type: "json_object" } });
});

test("unknown hosts, insecure origins, alternate ports, proxies and nonstandard paths get no JSON-mode parameter", async t => {
  for (const baseUrl of [
    "http://api.deepseek.com", "https://api.deepseek.com:8443/v1", "https://api.deepseek.com.evil.invalid/v1", "https://api.deepseek.com./v1",
    "https://deepseek.com/v1", "https://provider.invalid/v1", "http://127.0.0.1:9803/v1", "http://localhost:9803/v1",
    "https://proxy.invalid/api.deepseek.com/v1", "https://api.deepseek.com/proxy/v1", "https://api.deepseek.com/v2", "https://api.deepseek.com/beta",
  ]) {
    await t.test(baseUrl, async () => {
      const model = { ...registered, baseUrl }, { request } = await captured(model);
      assert.equal(supportsOfficialDeepSeekJsonOutput(automaticModelBinding(model), jsonPrompt), false);
      assert.deepEqual(request.body, { model: model.model, messages: [{ role: "user", content: jsonPrompt }], stream: false,
        max_tokens: MODEL_CAPACITY_POLICY.maxOutputTokens, temperature: 0.2 });
    });
  }
});

test("plain-text prompts, substring-only mentions and Ollama retain their existing wire bodies", async t => {
  for (const prompt of ["Write a plain-text explanation.", "Describe jsonlines and myjsonoutput in ordinary prose."]) {
    await t.test(prompt, async () => {
      const { request } = await captured(registered, prompt);
      assert.equal(supportsOfficialDeepSeekJsonOutput(automaticModelBinding(registered), prompt), false);
      assert.deepEqual(request.body, { model: registered.model, messages: [{ role: "user", content: prompt }], stream: false,
        max_tokens: MODEL_CAPACITY_POLICY.maxOutputTokens, temperature: 0.2 });
    });
  }
  const model: ModelConfig = { ...registered, provider: "ollama" }, { request } = await captured(model);
  assert.equal(supportsOfficialDeepSeekJsonOutput(automaticModelBinding(model), jsonPrompt), false);
  assert.deepEqual(request.body, { model: model.model, messages: [{ role: "user", content: jsonPrompt }], stream: false,
    options: { num_ctx: MODEL_CAPACITY_POLICY.contextTokens, num_predict: MODEL_CAPACITY_POLICY.maxOutputTokens, temperature: 0.2 } });
});

test("adapter capability rejects unbound credentials, URL decorations and malformed URLs", () => {
  const binding = automaticModelBinding(registered);
  for (const baseUrl of ["https://user:password@api.deepseek.com/v1", "https://api.deepseek.com/v1?proxy=1", "https://api.deepseek.com/v1#endpoint", "not-a-url"]) {
    assert.equal(supportsOfficialDeepSeekJsonOutput({ ...binding, baseUrl }, jsonPrompt), false);
  }
});

test("official JSON mode does not accept empty, output-limited, malformed or rejected HTTP responses or add compatibility retries", async t => {
  for (const item of [
    { name: "empty text", raw: providerReply(""), status: 200, reason: /no text answer/ },
    { name: "whitespace text", raw: providerReply("  \n"), status: 200, reason: /no text answer/ },
    { name: "output limit", raw: providerReply('{"answer":', "length"), status: 200, reason: /output limit/ },
    { name: "malformed HTTP JSON", raw: '{"choices":', status: 200, reason: /JSON/ },
    { name: "response format rejected", raw: '{"error":{"message":"response_format unavailable"}}', status: 400, reason: /complete successful response/ },
  ]) {
    await t.test(item.name, async () => {
      const { wire, request } = await captured(registered, jsonPrompt, item.raw, item.status);
      assert.deepEqual(request.body.response_format, { type: "json_object" });
      assert.equal(wire.httpStatus, item.status);
      assert.throws(() => decodeAutomaticResponse(wire, registered.provider), item.reason);
    });
  }
});

test("malformed model JSON remains verbatim and is rejected by the existing strict stage validator", async () => {
  const malformed = '{"answer":"unchanged"}}', { wire } = await captured(registered, jsonPrompt, providerReply(malformed));
  const decoded = decodeAutomaticResponse(wire, registered.provider);
  assert.equal(decoded.response, malformed);
  const request: V4ProviderRequest = { sessionId: "synthetic-only", attemptId: "synthetic-attempt", stageId: "source_formula_ledger", kind: "author",
    modelId: registered.id, inputFingerprint: "b".repeat(64), subject: { kind: "source_scope", artifactId: "synthetic-source" },
    artifacts: [], requiredArtifactKinds: ["source_formula_ledger"], repairIssues: [], signal: new AbortController().signal };
  assert.throws(() => validateV4Result(decoded.response, request), /response must be one complete JSON object/);
  assert.deepEqual(decoded.usage, { status: "provider_reported", inputTokens: 11, outputTokens: 7, cost: null });
});
