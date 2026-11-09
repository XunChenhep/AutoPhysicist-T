/** Synthetic transport fixtures only. No scientific execution, API or production journal. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { recoverContextInput, materializeContextReading, CONTEXT_READING_KIND, CONTEXT_READING_VERSION, limitedReportReadingHistory, reuseLimitedReportReading } from "../src/v4/contextEvidenceReading.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { CONTEXT_ADMISSION_BINDING } from "../src/v4/contextAdmissionPolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchFixtureArtifact as artifact } from "./helpers/v4ResearchFixture.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { encodeResearchPromptSections, readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import type { V4ProviderRequest, V4Artifact, V4Attempt, V4Session } from "../src/v4/types.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import { workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
function fixture(stageId = "program_execution", size = 130000) {
  const programPackage = { files: [{ path: "fixture.py", content: "# Synthetic fixture; never executed.\n" }], entryPoint: "fixture.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] };
  const pkg = artifact("program_data_preparation", { programPackage });
  const contract = artifact("research_contract_bundle", { question: "Synthetic transport only; not scientific evidence." }, "research_target_contract");
  const outputs = Array.from({ length: 3 }, (_, i) => {
    const text = Array.from({ length: Math.ceil(size / 65) }, (_, j) => hash(`${i}:${j}:synthetic irreversible hashes`)).join("\n");
    return { outputId: `O${i}`, text, contentBase64: Buffer.from(text).toString("base64"), sha256: hash(text), bytes: Buffer.byteLength(text) };
  });
  const receipt: V4Artifact = { ...artifact("external_evidence", { admission: "engine_observed", record: {
    schemaVersion: "v4-execution-receipt-v1", packageArtifactId: pkg.id, packageArtifactSha256: pkg.sha256,
    packageSha256: executionHash(executionCanonical(programPackage)), outputs,
    codeFiles: programPackage.files.map(f => ({ relativePath: f.path, bytes: Buffer.byteLength(f.content), sha256: hash(f.content) })) } }, "program_execution", "external:synthetic-receipt"), author: "local_mechanical" };
  const request: V4ProviderRequest = { sessionId: "v4-synthetic", attemptId: "synthetic-attempt-1", stageId, kind: "author", modelId: "synthetic-model",
    inputFingerprint: hash("synthetic checkpoint"), subject: { kind: "research_target", artifactId: contract.id }, artifacts: [contract, pkg, receipt],
    requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider("synthetic-model"),
    contextRecoveryPolicy: { ...CONTEXT_RECOVERY_BINDING }, contextRecoveryLimit: { stageId, inputBytes: 300000, attemptId: "prior-rejected-request", receiptSha256: hash("rejection") },
    remainingReadingBudget: { requests: 8, artifactAccess: 2 } };
  const selected = request.artifacts.map(evidenceTextRepresentation);
  const fields = { readArtifactIds: selected.map(a => a.id), sourceReceipts: [], responseTemplate: { normalStage: stageId } };
  const prompt = `Synthetic normal stage instructions.\n\n${encodeResearchPromptSections({ AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: selected,
    READ_MANIFEST: selected.map(a => ({ id: a.id, sha256: a.sha256, representation: "complete_json" })), OMITTED_IDENTITIES_NOT_READ: [], RESPONSE_STRUCTURE: fields.responseTemplate })}`;
  return { request, fields, prompt, outputs, receipt };
}
test("context reading: task retrieval balance remains a separate fact from reading allowance", () => {
  const f = fixture(); f.request.workspaceRetrievalBudget = workspaceRetrievalBudget(4);
  const result = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal(result.fields.responseTemplate.templateKind, CONTEXT_READING_VERSION);
  assert.match(result.prompt, /TASK RETRIEVAL BUDGET: \{"limit":4,"used":4,"remaining":0\}/);
  assert.match(result.prompt, /REMAINING READING BUDGET: \{"requests":8,"artifactAccess":2\}/);
  assert.equal(f.request.remainingReadingBudget!.artifactAccess, 2);
});

function answer(f: ReturnType<typeof fixture>, prepared: ReturnType<typeof recoverContextInput>) {
  const t = prepared.fields.responseTemplate, rows = t.units as Array<{ unitId: string; outputId: string }>;
  return { schemaVersion: CONTEXT_READING_VERSION, batchId: t.batchId, inputFingerprint: f.request.inputFingerprint, mode: t.mode,
    notes: rows.map(r => ({ unitId: r.unitId, status: "read", findings: "Synthetic author finding, not a real scientific review.", limitations: ["Synthetic fixture."],
      excerpts: [{ start: 0, end: 48, text: f.outputs.find(o => o.outputId === r.outputId)!.text.slice(0, 48) }] })) };
}
function record(f: ReturnType<typeof fixture>, prepared: ReturnType<typeof recoverContextInput>) {
  f.request.preparedInput = { ...prepared.fields, prompt: prepared.prompt, promptSha256: hash(prepared.prompt) } as V4PreparedInput;
  const result = materializeContextReading(JSON.stringify(answer(f, prepared)), f.request)!;
  const stored = artifact(CONTEXT_READING_KIND, result.content, f.request.stageId, result.id);
  f.request.artifacts.push(stored); return stored;
}

test("fitting normal packets and immutable historical policy absence retain single-call behavior", () => {
  const f = fixture("program_execution", 100);
  assert.equal(recoverContextInput(f.request, f.prompt, f.fields).prompt, f.prompt);
  const historical = fixture(); delete historical.request.contextRecoveryPolicy;
  assert.equal(recoverContextInput(historical.request, historical.prompt, historical.fields).prompt, historical.prompt);
});
test("synthesis plans two full reading batches and protects two contribution follow-ups inside the existing total cap", () => {
  const f = fixture("evidence_synthesis"); f.request.flowHardeningPolicy = { ...FLOW_HARDENING_BINDING };
  f.request.remainingReadingBudget = { requests: 8, artifactAccess: 4 };
  const result = recoverContextInput(f.request, f.prompt, f.fields);
  const plan = result.fields.responseTemplate.recoveryPlan as Record<string, unknown>;
  assert.equal(plan.remainingBatches, 2); assert.equal(plan.contributionFollowupReserve, 2); assert.equal(plan.jointPlanFits, true);
  f.request.remainingReadingBudget.artifactAccess = 2;
  const constrained = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal((constrained.fields.responseTemplate.recoveryPlan as Record<string, unknown>).jointPlanFits, false);
  assert.equal(f.request.remainingReadingBudget.artifactAccess, 2, "Preflight never renews a quota");
});

test("complete output batches then a bounded assessment preserve original bytes and actual coverage", () => {
  const f = fixture(), original = structuredClone(f.request.artifacts);
  const first = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal(first.fields.responseTemplate.templateKind, CONTEXT_READING_VERSION);
  assert.equal((first.fields.responseTemplate.recoveryPlan as Record<string, unknown>).remainingBatches, 2);
  assert(Buffer.byteLength(first.prompt) <= 300000);
  const one = readResearchPromptSection(first.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  const outputViews = (one.find(a => a.id === f.receipt.id)!.content.record as { outputs: Array<Record<string, unknown>> }).outputs;
  const included = first.fields.responseTemplate.units as Array<{ outputId: string }>;
  for (const o of outputViews) {
    const source = f.outputs.find(x => x.outputId === o.outputId)!;
    if (included.some(x => x.outputId === o.outputId)) assert.equal(o.text, source.text);
    else { assert.equal(o.text, undefined); assert.equal((o.textRepresentation as Record<string, unknown>).suppliedAs, "not_read_in_this_request"); }
  }
  record(f, first); f.request.attemptId = "synthetic-attempt-2"; f.request.kind = "artifact_access";
  f.request.remainingReadingBudget = { requests: 7, artifactAccess: 2 };
  const second = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal((second.fields.responseTemplate.units as unknown[]).length, 1);
  record(f, second); f.request.remainingReadingBudget = { requests: 6, artifactAccess: 1 };
  const final = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal(final.fields.responseTemplate.normalStage, "program_execution");
  assert.match(final.prompt, /not reread/); assert(Buffer.byteLength(final.prompt) <= 300000);
  assert.deepEqual(f.request.artifacts.slice(0, original.length), original);
  assert.equal((readResearchPromptSection(final.prompt, "CONTEXT_READING_COVERAGE") as { pendingUnitIds: string[] }).pendingUnitIds.length, 0);
});

test("budget shortage and an indivisible overlong output fail BEFORE any provider reservation", () => {
  const f = fixture(); f.request.remainingReadingBudget!.artifactAccess = 1;
  assert.throws(() => recoverContextInput(f.request, f.prompt, f.fields), /remaining original requests.*material accesses/);
  f.request.remainingReadingBudget = { requests: 2, artifactAccess: 2 };
  assert.throws(() => recoverContextInput(f.request, f.prompt, f.fields), /plus one assessment/);
  const huge = fixture("program_execution", 320000);
  assert.throws(() => recoverContextInput(huge.request, huge.prompt, huge.fields), /complete output.*cannot fit/);
});

test("incomplete, invented, reordered, stale and author-as-review reading records are rejected", () => {
  const f = fixture("computation_review"), packet = recoverContextInput(f.request, f.prompt, f.fields);
  f.request.preparedInput = { ...packet.fields, prompt: packet.prompt, promptSha256: hash(packet.prompt) } as V4PreparedInput;
  const valid = answer(f, packet);
  for (const alter of [
    (x: typeof valid) => { x.notes.pop(); },
    (x: typeof valid) => { x.notes.reverse(); },
    (x: typeof valid) => { x.mode = "author_reading"; },
    (x: typeof valid) => { x.inputFingerprint = hash("different checkpoint"); },
    (x: typeof valid) => { x.notes[0].excerpts[0].text = "invented evidence"; },
  ]) { const bad = structuredClone(valid); alter(bad); assert.throws(() => materializeContextReading(JSON.stringify(bad), f.request)); }
  const stored = record(f, packet); stored.content.mode = "author_reading";
  assert.throws(() => recoverContextInput(f.request, f.prompt, f.fields), /lost its stage/);
});

test("a new review stage does not inherit author reading coverage", () => {
  const f = fixture(), packet = recoverContextInput(f.request, f.prompt, f.fields); record(f, packet);
  f.request.stageId = "computation_review"; f.request.contextRecoveryLimit!.stageId = "computation_review";
  const review = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal(review.fields.responseTemplate.mode, "fresh_context_same_model");
  assert.equal((review.fields.responseTemplate.recoveryPlan as Record<string, unknown>).remainingBatches, 2);
});

test("soft admission preserves the complete original and reserves a one-batch fallback plus assessment", () => {
  const f = fixture("program_execution", 170000); delete f.request.contextRecoveryLimit;
  f.request.contextAdmissionPolicy = { ...CONTEXT_ADMISSION_BINDING }; f.request.forwardRuntimePolicy = { ...FORWARD_RUNTIME_POLICY_BINDING };
  f.prompt = "Synthetic normal-stage schema guidance. ".repeat(2500) + f.prompt;
  assert(Buffer.byteLength(f.prompt) > 584000 && Buffer.byteLength(f.prompt) < 1168000);
  const direct = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal(direct.prompt, f.prompt); assert.equal(direct.fields.contextAdmission!.mode, "bounded_risk_probe");
  assert.equal(direct.fields.contextAdmission!.fallback, "complete_output_reading");
  assert.equal(direct.fields.contextAdmission!.fallbackRequests, 2);
  f.request.remainingReadingBudget = { requests: 2, artifactAccess: 2 };
  const bounded = recoverContextInput(f.request, f.prompt, f.fields);
  assert.equal(bounded.fields.responseTemplate.templateKind, CONTEXT_READING_VERSION);
  assert(Buffer.byteLength(bounded.prompt) <= 584000);
  f.request.contextRiskProbeUsed = true;
  assert.equal(recoverContextInput(f.request, f.prompt, f.fields).fields.responseTemplate.templateKind, CONTEXT_READING_VERSION);
});

function synthesisHistoryFixture() {
  const f = fixture("evidence_synthesis");
  f.prompt = `REQUEST_BINDING ${JSON.stringify({ stageId: f.request.stageId, subject: f.request.subject, inputFingerprint: f.request.inputFingerprint })}\n${f.prompt}`;
  const attempts: V4Attempt[] = [];
  const save = (status: V4Attempt["status"], prepared: ReturnType<typeof recoverContextInput>, response: string) => {
    const input = { ...prepared.fields, protocolId: "manual-research-v1", prompt: prepared.prompt, promptSha256: hash(prepared.prompt) } as V4PreparedInput;
    attempts.push({ id: f.request.attemptId, stageId: "evidence_synthesis", status, inputFingerprint: f.request.inputFingerprint,
      subject: structuredClone(f.request.subject), response, responseSha256: hash(response), preparedInput: input } as V4Attempt);
  };
  for (let i = 0; i < 2; i++) {
    f.request.attemptId = `synthesis-reading-${i}`;
    const prepared = recoverContextInput(f.request, f.prompt, f.fields);
    const response = JSON.stringify(answer(f, prepared));
    record(f, prepared); save("reading_recorded", prepared, response);
  }
  f.request.attemptId = "synthesis-assessment";
  const prepared = recoverContextInput(f.request, f.prompt, f.fields);
  const assessment = artifact("evidence_synthesis", { summary: "Synthetic limited result. Failed proof remains unresolved." });
  save("accepted", prepared, JSON.stringify({ stageId: "evidence_synthesis", disposition: "close_evidence_insufficient",
    artifacts: [{ kind: assessment.kind, content: assessment.content }], decision: { readArtifactIds: prepared.fields.readArtifactIds } }));
  f.request.artifacts.push(assessment);
  const session = { artifacts: f.request.artifacts, attempts, contextRecoveryPolicy: f.request.contextRecoveryPolicy,
    stages: { evidence_synthesis: { status: "failed", acceptedArtifactIds: [assessment.id] } } } as Pick<V4Session, "artifacts" | "attempts" | "stages" | "contextRecoveryPolicy">;
  const selected = [...f.request.artifacts, artifact("derivation_review", { status: "failed", unresolved: "Synthetic adverse proof" })].map(a => evidenceTextRepresentation(a));
  const finalPrompt = `Synthetic limited report.\n${encodeResearchPromptSections({ AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: selected,
    READ_MANIFEST: selected.map(a => ({ id: a.id, sha256: a.sha256, representation: "complete_json" })), RESPONSE_STRUCTURE: { limitedReport: true } })}`;
  const finalRequest: V4ProviderRequest = { ...f.request, stageId: "final_report", attemptId: "final-report", contextRecoveryLimit: undefined,
    artifacts: [...f.request.artifacts, selected.at(-1)!], forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING },
    forwardCompletion: { outcome: "evidence_insufficient", issues: [{ stageId: "derivation_review", kind: "evidence_insufficient", reason: "Synthetic failed proof", decisionAttemptId: null }] } };
  return { f, session, finalPrompt, finalRequest };
}

test("limited report reuses authenticated synthesis reads without altering science, capacity or review independence", () => {
  const f = synthesisHistoryFixture(), before = structuredClone(f.session);
  const history = limitedReportReadingHistory(f.session); assert(history); assert.equal(history.readings.length, 2);
  const request = { ...f.finalRequest, limitedReportReadingHistory: history };
  const result = reuseLimitedReportReading(request, f.finalPrompt);
  assert.notEqual(result, f.finalPrompt); assert.match(result, /NOT reread.*NOT independent review/s);
  const view = readResearchPromptSection(result, "LIMITED_REPORT_PRIOR_READING") as Record<string, unknown>;
  assert.equal(view.scientificAcceptance, false); assert.equal(view.currentStageRawOutputRead, false);
  const selected = readResearchPromptSection(result, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  assert.deepEqual(selected.find(a => a.kind === "derivation_review"), request.artifacts.find(a => a.kind === "derivation_review"));
  const outputs = (selected.find(a => a.id === f.f.receipt.id)!.content.record as { outputs: Record<string, unknown>[] }).outputs;
  assert(outputs.every(o => !o.text && (o.textRepresentation as Record<string, unknown>).suppliedAs === "prior_evidence_synthesis_reading_not_current_stage_read_or_independent_review"));
  assert.deepEqual(f.session, before); assert.deepEqual(request.manualProvider, fixedManualProvider("synthetic-model"));
  assert.deepEqual(request.remainingReadingBudget, f.finalRequest.remainingReadingBudget);
  for (const stageId of ["computation_review", "evidence_synthesis", "manuscript_review", "journal_fit_review"])
    assert.equal(reuseLimitedReportReading({ ...request, stageId }, f.finalPrompt), f.finalPrompt);
  assert.equal(reuseLimitedReportReading({ ...request, forwardCompletion: undefined }, f.finalPrompt), f.finalPrompt);
  assert.equal(reuseLimitedReportReading({ ...request, subject: { ...request.subject, artifactId: "different-target" } }, f.finalPrompt), f.finalPrompt);
  assert.equal(reuseLimitedReportReading({ ...request, contextRecoveryLimit: { stageId: "final_report", inputBytes: 100, attemptId: "rejection", receiptSha256: hash("rejection") } }, f.finalPrompt), f.finalPrompt);
  assert.equal(reuseLimitedReportReading({ ...request, artifacts: [...request.artifacts, artifact(CONTEXT_READING_KIND, {}, "final_report")] }, f.finalPrompt), f.finalPrompt);
});

test("unproved, changed, incomplete or merely claimed prior reading always falls back", () => {
  const base = synthesisHistoryFixture();
  const changePrompt = (s: typeof base.session, index: number, edit: (sections: Record<string, unknown>) => void) => {
    const a = s.attempts[index], p = a.preparedInput!;
    const labels = ["AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS", "READ_MANIFEST", "OMITTED_IDENTITIES_NOT_READ", "CONTEXT_READING_COVERAGE", "RESPONSE_STRUCTURE"];
    const sections = Object.fromEntries(labels.map(label => [label, readResearchPromptSection(p.prompt, label)])); edit(sections);
    p.prompt = p.prompt.split("\n").filter(l => !l.startsWith("LOSSLESS_RESEARCH_CONTEXT ")).join("\n") + "\n" + encodeResearchPromptSections(sections);
    p.promptSha256 = hash(p.prompt);
  };
  const mutations: Array<(s: typeof base.session) => void> = [
    s => { s.attempts[0].status = "outcome_unknown"; },
    s => { s.attempts[0].responseSha256 = hash("different response"); },
    s => { s.attempts[0].preparedInput!.prompt += " altered"; },
    s => { s.attempts[0].subject.artifactId = "different-target"; },
    s => { s.attempts[2].status = "rejected"; },
    s => { s.stages.evidence_synthesis.acceptedArtifactIds = []; },
    s => { s.attempts.reverse(); },
    s => { s.artifacts.find(a => a.kind === CONTEXT_READING_KIND)!.content.mode = "fresh_context_same_model"; },
    s => { s.artifacts.find(a => a.kind === "research_contract_bundle")!.sha256 = hash("changed contract"); },
    s => { s.artifacts = s.artifacts.filter(a => a.id !== "context-reading:synthesis-reading-1"); },
    s => { delete s.contextRecoveryPolicy; },
    s => changePrompt(s, 2, sections => { (sections.CONTEXT_READING_COVERAGE as Record<string, unknown>).pendingUnitIds = ["unread"]; }),
    s => changePrompt(s, 2, sections => {
      const receipt = (sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS as V4Artifact[]).find(a => a.kind === "external_evidence")!;
      ((receipt.content.record as { outputs: Record<string, unknown>[] }).outputs[0].textRepresentation as Record<string, unknown>).note = { findings: "fabricated" };
    }),
    s => changePrompt(s, 0, sections => {
      const receipt = (sections.AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS as V4Artifact[]).find(a => a.kind === "external_evidence")!;
      (receipt.content.record as { outputs: Record<string, unknown>[] }).outputs[0].text = "partial text";
    }),
  ];
  for (const [index, mutate] of mutations.entries()) {
    const s = structuredClone(base.session); mutate(s);
    assert.equal(limitedReportReadingHistory(s), undefined, `Unsafe history mutation ${index}`);
  }
  const history = limitedReportReadingHistory(base.session)!;
  const changed = { ...base.finalRequest, artifacts: structuredClone(base.finalRequest.artifacts), limitedReportReadingHistory: history };
  changed.artifacts.find(a => a.kind === "research_contract_bundle")!.sha256 = hash("changed");
  assert.equal(reuseLimitedReportReading(changed, base.finalPrompt), base.finalPrompt);
});
