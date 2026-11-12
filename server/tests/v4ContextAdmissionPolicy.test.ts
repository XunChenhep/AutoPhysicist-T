/** Isolated byte-admission fixtures; no real provider or scientific output. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { CONTEXT_ADMISSION_BINDING, CONTEXT_ADMISSION_POLICY, validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { verifyAutomaticInput, dispatchAutomaticOnce, automaticModelBinding } from "../src/v4/automaticTransport.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4ProviderRequest } from "../src/v4/types.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
function fixture(bytes: number, stageId = "source_formula_ledger") {
  const request: V4ProviderRequest = { sessionId: "synthetic-soft", stageId, attemptId: "synthetic-probe", kind: "author", modelId: "synthetic-model",
    inputFingerprint: hash("synthetic-bound-input"), subject: { kind: "source_scope", artifactId: "synthetic-source" }, artifacts: [], requiredArtifactKinds: [],
    repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider("synthetic-model"),
    forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING },
    remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
  const prompt = "S".repeat(bytes), fields = { readArtifactIds: [], sourceReceipts: [], responseTemplate: { synthetic: true } };
  const prepare = () => {
    const recovered = recoverContextInput(request, prompt, fields);
    return { ...request.manualProvider!, protocolId: "synthetic", protocolSha256: hash("protocol"), prompt: recovered.prompt, promptSha256: hash(recovered.prompt),
      inputBytes: Buffer.byteLength(recovered.prompt), inputTokenUpperBound: Buffer.byteLength(recovered.prompt), estimateKind: "utf8_byte_upper_bound", ...recovered.fields } as V4PreparedInput;
  };
  return { request, prompt, fields, prepare };
}
test("exact byte boundaries admit only the declared single risk band without changing model capacity", () => {
  for (const [bytes, mode, valid] of [[584000, "byte_bound_within_budget", true], [584001, "bounded_risk_probe", true], [1168000, "bounded_risk_probe", true], [1168001, "bounded_risk_probe", false]] as const) {
    const f = fixture(bytes), input = f.prepare();
    assert.equal(input.prompt, f.prompt); assert.equal(input.contextAdmission!.mode, mode);
    assert.equal(validInputAdmission(input), valid); assert.equal(input.maxOutputTokens, 384000); assert.equal(input.contextTokens, 1000000);
    if (valid) verifyAutomaticInput(input); else assert.throws(() => verifyAutomaticInput(input));
  }
  assert.equal(CONTEXT_ADMISSION_POLICY.splitInputBytes, CONTEXT_ADMISSION_POLICY.softInputBytes * 2);
});
test("historical absence, unknown policy, fabricated measurements and a second risk probe cannot waive guards", () => {
  const f = fixture(700000); delete f.request.contextAdmissionPolicy;
  assert.equal(validInputAdmission(f.prepare()), false);
  f.request.contextAdmissionPolicy = { ...CONTEXT_ADMISSION_BINDING, sha256: hash("wrong") };
  assert.throws(() => f.prepare(), /Unknown context admission/);
  const used = fixture(700000); used.request.contextRiskProbeUsed = true;
  assert.equal(validInputAdmission(used.prepare()), false);
  const rejected = fixture(700000); rejected.request.contextRecoveryLimit = { stageId: rejected.request.stageId, inputBytes: 584000, attemptId: "rejected", receiptSha256: hash("receipt") };
  assert.throws(() => rejected.prepare(), /No identical provider resend/);
  const good = fixture(700000).prepare(); good.inputTokenUpperBound = 350000;
  assert.equal(validInputAdmission(good), false);
  const forged = fixture(700000).prepare(); forged.contextAdmission!.fallback = "not_needed";
  assert.equal(validInputAdmission(forged), false);
});
test("actual HTTP adapter sends the exact admitted oversized prompt and fixed output limit once", async () => {
  const f = fixture(700000), input = f.prepare(); let calls = 0;
  const model = { id: "synthetic-model", model: "synthetic-model", label: "Synthetic", provider: "openai-compatible" as const, baseUrl: "https://synthetic.invalid/v1" };
  await dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput: input, signal: new AbortController().signal,
    fetch: (async (_url, init) => { calls++; const body = JSON.parse(String(init?.body)); assert.equal(body.messages[0].content, f.prompt); assert.equal(body.max_tokens, 384000);
      return new Response(JSON.stringify({ error: { code: "context_length_exceeded" } }), { status: 400 }); }) as typeof fetch });
  assert.equal(calls, 1);
});
