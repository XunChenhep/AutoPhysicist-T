/** Synthetic request preparation only. No real provider, scientific execution or session mutation. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { CONTEXT_ADMISSION_BINDING, validInputAdmission } from "../src/v4/contextAdmissionPolicy.js";
import { CONTEXT_READING_VERSION, recoverContextInput } from "../src/v4/contextEvidenceReading.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { RESPONSE_RECOVERY_BINDING, RESPONSE_RECOVERY_POLICY } from "../src/v4/responseRecoveryPolicy.js";
import { responseCorrectionGuidance } from "../src/v4/responseRecoveryGuidance.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256,
  sameStageCorrectionAdmission, validSameStageCorrectionAdmission } from "../src/v4/sameStageCorrection.js";
import { automaticModelBinding, dispatchAutomaticOnce, verifyAutomaticInput } from "../src/v4/automaticTransport.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { encodeResearchPromptSections } from "../src/v4/losslessPromptSections.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchFixtureArtifact as artifact } from "./helpers/v4ResearchFixture.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function fixture(bytes = 737163, response = JSON.stringify({ scientificFinding: "Synthetic negative finding retained, not an accepted review.", disposition: "advance" })) {
  const request: V4ProviderRequest = { sessionId: "synthetic-correction", attemptId: "synthetic-format-1", stageId: "computation_review", kind: "format_repair",
    modelId: "synthetic-model", inputFingerprint: hash("immutable synthetic authority"),
    subject: { kind: "source_scope", artifactId: "synthetic-source" }, artifacts: [], requiredArtifactKinds: [],
    repairIssues: ["A nonpass scientific result requires the explicitly authored close disposition."], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("synthetic-model"), forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING },
    contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, contextAdmissionPolicy: { ...CONTEXT_ADMISSION_BINDING }, contextRiskProbeUsed: true,
    responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING }, remainingReadingBudget: { requests: 7, artifactAccess: 2 } };
  const originalPrompt = "Synthetic immutable full authorities. ".padEnd(bytes, "S");
  request.responseCorrection = { sourceAttemptId: "synthetic-author-1", sourcePromptSha256: hash(originalPrompt), sourceInputBytes: Buffer.byteLength(originalPrompt),
    sourceResponseSha256: hash(response), sourceResponse: response, inputFingerprint: request.inputFingerprint, stageId: request.stageId,
    modelId: request.modelId, authoritySha256: correctionAuthoritiesSha256(request.artifacts), providerSha256: correctionProviderSha256(request.manualProvider!),
    repairIssuesSha256: correctionFeedbackSha256(request.repairIssues) };
  const prompt = `${responseCorrectionGuidance(request).join("\n\n")}\n\n${originalPrompt}`;
  const fields = { readArtifactIds: [] as string[], sourceReceipts: [], responseTemplate: { synthetic: true } };
  const prepare = (value = originalPrompt): V4PreparedInput => {
    const prepared = recoverContextInput(request, value, fields);
    return { ...request.manualProvider!, protocolId: "synthetic", protocolSha256: hash("synthetic-protocol"), ...prepared.fields,
      prompt: prepared.prompt, promptSha256: hash(prepared.prompt), inputBytes: Buffer.byteLength(prepared.prompt),
      inputTokenUpperBound: Buffer.byteLength(prepared.prompt), estimateKind: "utf8_byte_upper_bound" };
  };
  return { request, originalPrompt, prompt, fields, prepare };
}

test("700-800 KB rejected-answer corrections preserve the complete new packet and fixed model envelope", () => {
  for (const bytes of [700000, 737163, 741368, 799000]) {
    const f = fixture(bytes), prepared = f.prepare();
    assert.equal(prepared.prompt, f.prompt); assert.equal(prepared.contextAdmission?.mode, "bounded_same_stage_correction");
    assert.equal(prepared.contextAdmission?.responseRecovery?.sourceResponseSha256, hash(f.request.responseCorrection!.sourceResponse));
    assert.equal(prepared.contextAdmission?.fallback, "forward_limited_report");
    assert.equal(prepared.contextTokens, 1000000); assert.equal(prepared.maxOutputTokens, 384000); assert.equal(prepared.safetyTokens, 32000);
    assert.equal(validInputAdmission(prepared), true); verifyAutomaticInput(prepared);
    assert.deepEqual(f.request.remainingReadingBudget, { requests: 7, artifactAccess: 2 });
    assert.match(prepared.contextAdmission!.notice, /not measured tokens or proof of provider fit/);
  }
});

test("historical policy absence and a missing eligible response retain the old single-probe behavior", () => {
  for (const historical of [false, true]) {
    const f = fixture(); delete f.request.responseCorrection;
    if (historical) delete f.request.responseRecoveryPolicy;
    const prepared = f.prepare();
    assert.equal(prepared.contextAdmission?.mode, "bounded_risk_probe");
    assert.equal(validInputAdmission(prepared), false);
  }
  const missing = fixture(); delete missing.request.responseRecoveryPolicy;
  assert.throws(() => missing.prepare(), /exact new-session policy/);
  const unknown = fixture(); unknown.request.responseRecoveryPolicy!.sha256 = hash("unknown");
  assert.throws(() => unknown.prepare(), /Unknown response recovery policy/);
});

test("rejected-answer admission refuses malformed proofs, altered authorities, model changes and another call category", () => {
  const mutations: Array<(request: V4ProviderRequest) => void> = [
    r => { r.responseCorrection!.sourceResponse += "silently changed"; },
    r => { r.responseCorrection!.sourcePromptSha256 = "not a hash"; },
    r => { r.responseCorrection!.sourceInputBytes = 1.5; },
    r => { r.responseCorrection!.sourceAttemptId = r.attemptId; },
    r => { r.responseCorrection!.stageId = "evidence_synthesis"; },
    r => { r.responseCorrection!.inputFingerprint = hash("another authority"); },
    r => { r.responseCorrection!.authoritySha256 = hash("different evidence"); },
    r => { r.responseCorrection!.providerSha256 = hash("different provider"); },
    r => { r.modelId = "another-model"; },
    r => { r.manualProvider!.maxOutputTokens--; },
    r => { r.repairIssues.push("another unsaved error"); },
    r => { r.kind = "scientific_repair"; },
    r => { (r.responseCorrection as unknown as Record<string, unknown>).claimedProviderFit = true; },
  ];
  for (const mutate of mutations) { const f = fixture(); mutate(f.request); assert.throws(() => f.prepare(), /Same-stage correction/); }
});

test("a correction cannot omit, truncate or replace the complete rejected response and feedback", () => {
  const f = fixture();
  assert.throws(() => sameStageCorrectionAdmission(f.request, f.originalPrompt), /complete rejected response and exact repair feedback/);
  assert.throws(() => sameStageCorrectionAdmission(f.request, `${f.originalPrompt}\n${JSON.stringify(f.request.repairIssues)}`), /complete rejected response/);
  assert.throws(() => sameStageCorrectionAdmission(f.request, `${f.originalPrompt}\n${JSON.stringify(f.request.responseCorrection!.sourceResponse)}`), /exact repair feedback/);
  assert.equal(f.prepare(f.prompt).prompt, f.prompt, "canonical correction guidance is not duplicated during recursive preparation");
});

test("the growth allowance excludes the complete encoded answer but remains bounded with exact split boundaries", () => {
  const f = fixture(737163, JSON.stringify({ finding: "Q".repeat(90000), adverse: true }));
  assert(f.prepare().inputBytes > f.request.responseCorrection!.sourceInputBytes + RESPONSE_RECOVERY_POLICY.maximumCorrectionAddedBytes);
  const source = f.request.responseCorrection!, responseBytes = Buffer.byteLength(JSON.stringify(source.sourceResponse));
  const overhead = RESPONSE_RECOVERY_POLICY.maximumCorrectionAddedBytes;
  const boundaryBytes = source.sourceInputBytes + responseBytes + overhead;
  assert(sameStageCorrectionAdmission(f.request, f.prompt.padEnd(boundaryBytes, "X")));
  assert.equal(sameStageCorrectionAdmission(f.request, f.prompt.padEnd(boundaryBytes + 1, "X")), null);
  const split = fixture(1100000);
  assert(sameStageCorrectionAdmission(split.request, split.prompt.padEnd(1168000, "X")) === null,
    "the independent growth bound is not bypassed by a still-small global packet");
  const large = fixture(1105000);
  assert(sameStageCorrectionAdmission(large.request, large.prompt.padEnd(1168000, "X")));
  assert.equal(sameStageCorrectionAdmission(large.request, large.prompt.padEnd(1168001, "X")), null);
});

test("known provider length failure never borrows an older rejected answer for another oversized send", () => {
  const f = fixture(); f.request.contextRecoveryLimit = { stageId: f.request.stageId, inputBytes: 584000,
    attemptId: "length-failed", receiptSha256: hash("durable length rejection") };
  assert.equal(sameStageCorrectionAdmission(f.request, f.prompt), null);
  assert.throws(() => f.prepare(), /No identical provider resend/);
});

test("a bounded correction still rejects corrupt complete execution evidence instead of waiving its integrity checks", () => {
  for (const failure of ["hash", "bytes", "identity"] as const) {
    const f = fixture(), programPackage = { files: [{ path: "synthetic.py", content: "# Not executed.\n" }], entryPoint: "synthetic.py",
      arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] };
    const pkg = artifact("program_data_preparation", { programPackage });
    const text = "Synthetic output, not real scientific evidence.";
    const output = { outputId: failure === "identity" ? 42 : "O1", text, sha256: failure === "hash" ? hash("wrong") : hash(text),
      bytes: Buffer.byteLength(text) + (failure === "bytes" ? 1 : 0) };
    const receipt = { ...artifact("external_evidence", { admission: "engine_observed", record: {
      schemaVersion: "v4-execution-receipt-v1", packageArtifactId: pkg.id, packageArtifactSha256: pkg.sha256,
      packageSha256: executionHash(executionCanonical(programPackage)), outputs: [output],
      codeFiles: programPackage.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: hash(file.content) })) } },
    "program_execution", "external:synthetic-receipt"), author: "local_mechanical" as const };
    f.request.artifacts = [pkg, receipt];
    f.request.responseCorrection!.authoritySha256 = correctionAuthoritiesSha256(f.request.artifacts);
    const prompt = `${f.originalPrompt}\n\n${encodeResearchPromptSections({ AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: f.request.artifacts,
      READ_MANIFEST: [], OMITTED_IDENTITIES_NOT_READ: [], RESPONSE_STRUCTURE: f.fields.responseTemplate })}`;
    assert.throws(() => f.prepare(prompt), failure === "hash" ? /immutable execution hash/ : failure === "bytes" ? /immutable execution byte length/ : /invalid execution output identity/);
  }
});

test("a genuine complete-output reading fallback retains its full rejected-answer diagnostic inside the batch budget", () => {
  const f = fixture();
  const programPackage = { files: [{ path: "synthetic.py", content: "# Not executed.\n" }], entryPoint: "synthetic.py",
    arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] };
  const pkg = artifact("program_data_preparation", { programPackage });
  const outputs = [0, 1].map(index => {
    const text = Array.from({ length: 620 }, (_, row) => hash(`synthetic:${index}:${row}`)).join("\n");
    return { outputId: `O${index}`, text, sha256: hash(text), bytes: Buffer.byteLength(text) };
  });
  const receipt = { ...artifact("external_evidence", { admission: "engine_observed", record: {
    schemaVersion: "v4-execution-receipt-v1", packageArtifactId: pkg.id, packageArtifactSha256: pkg.sha256,
    packageSha256: executionHash(executionCanonical(programPackage)), outputs,
    codeFiles: programPackage.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: hash(file.content) })) } },
  "program_execution", "external:synthetic-receipt"), author: "local_mechanical" as const };
  f.request.artifacts = [pkg, receipt]; f.request.remainingReadingBudget!.artifactAccess = 4;
  f.request.contextRecoveryLimit = { stageId: f.request.stageId, inputBytes: 70000,
    attemptId: "synthetic-explicit-length-rejection", receiptSha256: hash("synthetic-length-receipt") };
  f.request.responseCorrection!.authoritySha256 = correctionAuthoritiesSha256(f.request.artifacts);
  f.fields.readArtifactIds.push(pkg.id, receipt.id);
  const original = `Synthetic original full assessment request.\n\n${encodeResearchPromptSections({
    AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: f.request.artifacts,
    READ_MANIFEST: f.fields.readArtifactIds.map(id => ({ id, representation: "complete_json" })),
    OMITTED_IDENTITIES_NOT_READ: [], RESPONSE_STRUCTURE: f.fields.responseTemplate })}`;
  const source = f.request.responseCorrection!; source.sourceInputBytes = Buffer.byteLength(original); source.sourcePromptSha256 = hash(original);
  assert(source.sourceInputBytes > 70000 && source.sourceInputBytes <= 584000);
  const complete = `${responseCorrectionGuidance(f.request).join("\n\n")}\n\n${original}`;
  assert(Buffer.byteLength(complete) > 70000);
  const prepared = f.prepare(original);
  assert.equal(prepared.responseTemplate.templateKind, CONTEXT_READING_VERSION);
  assert.equal(prepared.contextAdmission?.mode, "byte_bound_within_budget");
  assert(prepared.inputBytes <= 70000); assert(prepared.prompt.includes(JSON.stringify(source.sourceResponse)));
  assert(prepared.prompt.includes(JSON.stringify(f.request.repairIssues)));
  assert.equal(prepared.prompt.split("REJECTED_RESPONSE_UNVALIDATED ").length - 1, 1);
});

test("wire metadata requires the exact policy, truthful byte arithmetic and a correction-only binding", () => {
  const f = fixture(), prepared = f.prepare(), good = prepared.contextAdmission!.responseRecovery!;
  assert(validSameStageCorrectionAdmission(good, prepared.inputBytes));
  for (const bad of [
    { ...good, addedInputBytes: good.addedInputBytes + 1 },
    { ...good, sourceResponseEncodedBytes: Number.MAX_SAFE_INTEGER },
    { ...good, sourceInputBytes: 0 }, { ...good, sourceResponseSha256: "false" },
    { ...good, policy: { ...good.policy, sha256: hash("unknown") } }, { ...good, measuredTokens: 100 },
  ]) assert.equal(validSameStageCorrectionAdmission(bad, prepared.inputBytes), false);
  const wrongMode = structuredClone(prepared); wrongMode.contextAdmission!.mode = "bounded_risk_probe";
  assert.equal(validInputAdmission(wrongMode), false);
  const absent = structuredClone(prepared); delete absent.contextAdmission!.responseRecovery;
  assert.equal(validInputAdmission(absent), false);
  const enlarged = structuredClone(prepared); enlarged.contextTokens++;
  assert.equal(validInputAdmission(enlarged), false);
});

test("a synthetic HTTP correction dispatch sends the exact complete prompt once without hidden retry", async () => {
  const f = fixture(), prepared = f.prepare(); let calls = 0;
  const model = { id: "synthetic-model", model: "synthetic-model", label: "Synthetic", provider: "openai-compatible" as const, baseUrl: "https://synthetic.invalid/v1" };
  const wire = await dispatchAutomaticOnce({ model, binding: automaticModelBinding(model), preparedInput: prepared, signal: new AbortController().signal,
    fetch: (async (_url, init) => { calls++; const body = JSON.parse(String(init?.body));
      assert.equal(body.messages[0].content, f.prompt); assert.equal(body.max_tokens, 384000);
      return new Response(JSON.stringify({ error: { code: "context_length_exceeded" } }), { status: 400 }); }) as typeof fetch });
  assert.equal(calls, 1); assert.equal(wire.httpStatus, 400); assert.equal(wire.complete, true);
});
