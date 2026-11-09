/** Offline admission/transport regressions. Every fetch is a local test double. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { CONTEXT_ADMISSION_BINDING, validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { PROVIDER_INPUT_ADMISSION_BINDING } from "../src/v4/providerInputAdmission.js";
import { recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { automaticModelBinding, dispatchAutomaticOnce, prepareAutomaticDispatch, verifyAutomaticInput } from "../src/v4/automaticTransport.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const model = { id: "synthetic-provider-input", model: "synthetic-provider-input", label: "Offline test double",
  provider: "openai-compatible" as const, baseUrl: "https://provider.invalid/v1" };
function fixture(prompt: string, providerEnforced = true) {
  const request: V4ProviderRequest = { sessionId: "synthetic-provider-input", stageId: "source_formula_ledger",
    attemptId: "synthetic-attempt", kind: "author", modelId: model.id, inputFingerprint: hash("complete input"),
    subject: { kind: "source_scope", artifactId: "synthetic-source" }, artifacts: [], requiredArtifactKinds: [], repairIssues: [],
    signal: new AbortController().signal, manualProvider: fixedManualProvider(model.id),
    forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING },
    contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
    ...(providerEnforced ? { providerInputAdmissionPolicy: { ...PROVIDER_INPUT_ADMISSION_BINDING } } : {}),
    remainingReadingBudget: { requests: 7, artifactAccess: 2 } };
  const fields = { readArtifactIds: [], sourceReceipts: [], responseTemplate: { synthetic: true } };
  const prepare = (): V4PreparedInput => {
    const result = recoverContextInput(request, prompt, fields), bytes = Buffer.byteLength(result.prompt);
    return { ...request.manualProvider!, protocolId: "synthetic", protocolSha256: hash("synthetic protocol"),
      prompt: result.prompt, promptSha256: hash(result.prompt), inputBytes: bytes, inputTokenUpperBound: bytes,
      estimateKind: "utf8_byte_upper_bound", ...result.fields };
  };
  return { request, prompt, prepare };
}

test("provider admission sends complete inputs beyond both former byte cutoffs once with the existing output setting", async () => {
  for (const bytes of [584_001, 1_168_001]) {
    const prompt = `BEGIN ${"x".repeat(bytes - 10)} END`, f = fixture(prompt), prepared = f.prepare();
    assert.equal(prepared.inputBytes, bytes); assert.equal(prepared.prompt, prompt);
    assert.equal(prepared.contextAdmission?.mode, "provider_enforced_input");
    assert.deepEqual(prepared.contextAdmission?.policy, PROVIDER_INPUT_ADMISSION_BINDING);
    assert.equal(prepared.contextAdmission?.fallback, "not_needed");
    assert.equal(prepared.contextAdmission?.fallbackRequests, 0); assert.equal(prepared.contextAdmission?.fallbackMaterialAccess, 0);
    assert.equal(prepared.inputTokenUpperBound, bytes, "The retained legacy field is byte accounting, not measured tokens.");
    assert(validInputAdmission(prepared)); verifyAutomaticInput(prepared);
    let calls = 0;
    const wire = await dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput: prepared,
      signal: new AbortController().signal, fetch: async (_url, init) => {
        calls++; const body = JSON.parse(String(init?.body));
        assert.equal(body.messages[0].content, prompt); assert.equal(body.max_tokens, 384_000);
        assert.equal(body.stream, false);
        return new Response(JSON.stringify({ choices: [{ message: { content: "synthetic reply" }, finish_reason: "stop" }] }), { status: 200 });
      } });
    assert.equal(calls, 1); assert.equal(wire.httpStatus, 200);
    assert.deepEqual(f.request.remainingReadingBudget, { requests: 7, artifactAccess: 2 });
  }
});

test("an exhausted old risk probe and new evidence identity cannot reinstate byte-as-token rejection", () => {
  const prompt = `COMPLETE NEW MATERIAL\n${"new material; ".repeat(100_000)}`, f = fixture(prompt);
  f.request.contextRiskProbeUsed = true;
  f.request.kind = "scientific_repair";
  f.request.inputFingerprint = hash("changed frozen input with required new evidence");
  f.request.stageContinuation = undefined;
  const prepared = f.prepare();
  assert(prepared.inputBytes > 1_168_000); assert.equal(prepared.prompt, prompt);
  assert.equal(prepared.contextAdmission?.mode, "provider_enforced_input");
  assert.equal(prepared.contextAdmission?.inputFingerprint, f.request.inputFingerprint);
  assert.equal(prepared.contextAdmission?.stageContinuation, undefined);
  verifyAutomaticInput(prepared);
});

test("provider admission still refuses forged proof, byte accounting, prompt hash and output configuration before sending", async () => {
  const original = fixture("synthetic complete input ".repeat(60_000)).prepare();
  const mutations: Array<(input: V4PreparedInput) => void> = [
    input => { input.contextAdmission!.policy.sha256 = hash("forged policy"); },
    input => { input.contextAdmission!.promptSha256 = hash("other prompt"); },
    input => { input.contextAdmission!.inputFingerprint = "not-a-fingerprint"; },
    input => { input.contextAdmission!.attemptId = ""; },
    input => { input.contextAdmission!.fallbackRequests = 1; },
    input => { input.contextAdmission!.fallback = "forward_limited_report"; },
    input => { input.inputBytes--; },
    input => { input.inputTokenUpperBound = Math.floor(input.inputBytes / 4); },
    input => { input.prompt += " altered"; },
    input => { input.maxOutputTokens++; },
  ];
  let calls = 0;
  for (const mutate of mutations) {
    const forged = structuredClone(original); mutate(forged);
    await assert.rejects(dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput: forged,
      signal: new AbortController().signal, fetch: async () => { calls++; throw new Error("Forged input reached the mock network."); } }));
  }
  assert.equal(calls, 0);
  const unknown = fixture("synthetic"); unknown.request.providerInputAdmissionPolicy!.sha256 = hash("unknown binding");
  assert.throws(() => unknown.prepare(), /policy|admission|binding/i);
});

test("historical prepared risk requests remain valid without acquiring provider-enforced admission", () => {
  const historical = fixture("H".repeat(700_000), false), prepared = historical.prepare();
  const saved = structuredClone(prepared);
  assert.equal(prepared.contextAdmission?.mode, "bounded_risk_probe"); verifyAutomaticInput(prepared);
  assert.deepEqual(prepared, saved); assert.equal(historical.request.providerInputAdmissionPolicy, undefined);
  historical.request.contextRiskProbeUsed = true;
  assert.equal(validInputAdmission(historical.prepare()), false);
  const larger = fixture("L".repeat(1_168_001), false).prepare();
  assert.equal(validInputAdmission(larger), false);
});

test("local preflight captures the exact wire body and its send capability cannot be reused", async () => {
  const prompt = "Complete synthetic request", prepared = fixture(prompt).prepare();
  let calls = 0;
  const dispatch = prepareAutomaticDispatch({ model, binding: automaticModelBinding(model), preparedInput: prepared,
    signal: new AbortController().signal, fetch: async (_url, init) => {
      calls++; assert.equal(JSON.parse(String(init?.body)).messages[0].content, prompt);
      return new Response("{}", { status: 200 });
    } });
  assert.equal(calls, 0);
  prepared.prompt = "Caller changed its mutable input after preflight.";
  await dispatch(); assert.equal(calls, 1);
  await assert.rejects(dispatch(), /already been used|duplicate/); assert.equal(calls, 1);
});
