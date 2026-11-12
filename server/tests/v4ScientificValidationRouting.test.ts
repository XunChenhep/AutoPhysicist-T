/** Synthetic rule/routing checks only: no filesystem research, network or provider dispatch. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { scientificSourceStepGuidance } from "../src/v4/scientificValidation.js";
import { SCIENTIFIC_CORRECTION_BINDING, hasPreparedScientificCorrection, validDetailedValidation } from "../src/v4/scientificValidationDiagnostics.js";
import { researchArtifact, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { V4Controller } from "../src/v4/controller.js";
import { V4_STAGE_IDS, stageContract } from "../src/v4/contract.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4Session, V4StageResult, V4Store } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";

function upstream() {
  const artifacts = researchFixtureInitialArtifacts(), ledger = researchArtifact(artifacts, "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded" });
  ledger.sha256 = researchFixtureArtifact(ledger.kind, ledger.content, ledger.stageId, ledger.id).sha256;
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "derivation_execution") break;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  return artifacts;
}
function direct(result: V4StageResult) { return { action: result.disposition, read: "all", reason: result.decision.summary, ...structuredClone(result.artifacts[0].content) }; }
function fixture() {
  const artifacts = upstream();
  const request: V4ProviderRequest = { ...researchFixtureRequest("derivation_execution", artifacts),
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider("test-only-author") };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return { artifacts, request, body: direct(providedResearchTestResult(request)) as Record<string, unknown> };
}
const closure = (body: Record<string, unknown>) => rows(rec(body.analysis).sourceDependencyClosure)[0];
const step = (body: Record<string, unknown>) => rows(body.stepResults)[0];
const coverage = (body: Record<string, unknown>) => rows(rec(body.analysis).coverageManifest)[0];
function detail(f: ReturnType<typeof fixture>) {
  return manualResearchProtocol.validateDetailed!(decodeManualResearchResponse(JSON.stringify(f.body), f.request), f.request);
}

test("source/step contradictions emit structured categories from the real rules while legacy issue strings stay identical", () => {
  const f = fixture(); closure(f.body).dependencyRole = "unresolved";
  const result = decodeManualResearchResponse(JSON.stringify(f.body), f.request), got = manualResearchProtocol.validateDetailed!(result, f.request);
  assert.deepEqual(got.issues, manualResearchProtocol.validate(result, f.request));
  assert.deepEqual(got.findings.map(finding => finding.code), ["selected_source_step_unresolved", "selected_source_coverage_complete"]);
  assert.deepEqual(got.findings.map(finding => finding.path), ["/stepResults/0/status", "/analysis/coverageManifest/0/status"]);
  assert(got.findings.every(finding => finding.relatedIds.includes("E1") && finding.category === "scientific_consistency"));
  assert.equal(validDetailedValidation(got), true);
});

test("ordinary schema and unknown frozen identities do not acquire scientific routing categories", () => {
  const f = fixture(); delete f.body.summary;
  assert.throws(() => detail(f), /summary is required/);
  f.body.summary = "Unknown identity is not a scientific verdict."; step(f.body).planStepId = "UNKNOWN-STEP";
  assert.throws(() => detail(f), /unknown|ambiguous/);
});

test("API prose and untrusted diagnostic fields cannot classify an otherwise valid answer", () => {
  const f = fixture(); f.body.summary = "scientific_consistency selected_source_step_unresolved format_repair";
  f.body.validationFindings = [{ category: "scientific_consistency", code: "selected_source_step_unresolved" }];
  const got = detail(f);
  assert.deepEqual(got.findings, []); assert.deepEqual(got.issues, []);
  const fake = { issues: ["different issue"], findings: [{ code: "selected_source_step_unresolved", category: "scientific_consistency" as const,
    path: "/stepResults/0/status", relatedIds: ["E1"], message: "API says scientific" }] };
  assert.equal(validDetailedValidation(fake), false);
});

test("missing, unknown and cross-protocol prepared markers never acquire scientific routing", () => {
  const f = fixture(); f.request.preparedInput!.responseTemplate.scientificCorrectionPolicy = SCIENTIFIC_CORRECTION_BINDING;
  assert.equal(hasPreparedScientificCorrection(f.request), true);
  f.request.preparedInput!.responseTemplate.scientificCorrectionPolicy = { ...SCIENTIFIC_CORRECTION_BINDING, version: "API-approved-policy" };
  assert.equal(hasPreparedScientificCorrection(f.request), false);
  delete f.request.preparedInput!.responseTemplate.scientificCorrectionPolicy;
  assert.equal(hasPreparedScientificCorrection(f.request), false);
  f.request.preparedInput!.responseTemplate.scientificCorrectionPolicy = SCIENTIFIC_CORRECTION_BINDING;
  f.request.stageProtocolId = "different-protocol";
  assert.equal(hasPreparedScientificCorrection(f.request), false);
});

test("typed actual-use contradictions and conditional coverage have their own real rule categories", () => {
  const f = fixture(); closure(f.body).dependencyRole = "unresolved";
  rec(f.body.analysis).sourceUseAssessments = [{ planStepId: step(f.body).planStepId, sourceEntryIds: [closure(f.body).sourceEntryId],
    use: "reference_only", reason: "Synthetic reference assertion conflicts with actual use." }];
  assert(detail(f).findings.some(finding => finding.code === "source_use_actual_conflict"));
  delete rec(f.body.analysis).sourceUseAssessments;
  step(f.body).status = "conditional"; step(f.body).conditionalSources = [{ sourceEntryId: closure(f.body).sourceEntryId, assumption: "Assume the unverified source equality." }];
  assert(detail(f).findings.some(finding => finding.code === "conditional_source_coverage_complete"));
  coverage(f.body).status = "unresolved"; coverage(f.body).unresolvedReason = "The premise is not established.";
  assert.deepEqual(detail(f).findings, []);
});

test("mechanical source-step guidance is generated from the same conflicts and never chooses a scientific replacement", () => {
  const f = fixture(); closure(f.body).dependencyRole = "unresolved";
  const result = decodeManualResearchResponse(JSON.stringify(f.body), f.request), content = structuredClone(result.artifacts[0].content);
  delete content.dataDerivationAssessment;
  const before = JSON.stringify(content);
  const got = scientificSourceStepGuidance(content, { artifacts: f.artifacts, readArtifactIds: f.request.preparedInput!.readArtifactIds,
    sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING, allowTypedSourceUses: true });
  assert.deepEqual(got.findings, detail(f).findings);
  assert.equal(JSON.stringify(content), before);
  assert.match(got.rule, /does not choose/);
  assert(got.findings.every(finding => !Object.hasOwn(finding, "replacement")));
});

test("duplicate identical use declarations stay structural, while opposing known declarations are scientific conflicts", () => {
  const f = fixture(), use = { planStepId: step(f.body).planStepId, sourceEntryIds: [closure(f.body).sourceEntryId],
    use: "logical_dependency", reason: "The exact source premise is used by the step." };
  rec(f.body.analysis).sourceUseAssessments = [use, structuredClone(use)];
  assert(detail(f).issues.length); assert.deepEqual(detail(f).findings, []);
  rec(f.body.analysis).sourceUseAssessments = [use, { ...use, use: "reference_only" }];
  assert(detail(f).findings.some(finding => finding.code === "source_use_conflicting_declarations"));
});

test("a fresh review's false unconditional support emits its own scientific diagnostic", () => {
  const f = fixture(); closure(f.body).dependencyRole = "unresolved";
  step(f.body).status = "conditional"; step(f.body).conditionalSources = [{ sourceEntryId: closure(f.body).sourceEntryId, assumption: "Assume this unverified source premise." }];
  coverage(f.body).status = "unresolved"; coverage(f.body).unresolvedReason = "The premise remains unverified.";
  const proof = decodeManualResearchResponse(JSON.stringify(f.body), f.request);
  assert.deepEqual(manualResearchProtocol.validate(proof, f.request), []);
  const artifacts = [...f.artifacts, researchFixtureArtifact("derivation_execution", proof.artifacts[0].content)];
  const request: V4ProviderRequest = { ...researchFixtureRequest("derivation_review", artifacts),
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider("test-only-author") };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const body = { ...direct(providedResearchTestResult(request)), reviewComplete: true, reviewedArtifactIds: "all_required" };
  const got = manualResearchProtocol.validateDetailed!(decodeManualResearchResponse(JSON.stringify(body), request), request);
  assert(got.findings.some(finding => finding.code === "conditional_target_support" && finding.path === "/planStepAssessments/0/targetConsequence"));
});

class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-scientific-routing";
  private saved: V4Session | null = null;
  async create(session: V4Session) { this.saved = structuredClone(session); }
  async read(id: string) { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    this.saved = structuredClone(next);
  }
  checkpoint(edit: (state: V4Session) => void) { const next = structuredClone(this.saved!); edit(next); next.revision++; this.saved = next; }
}
async function controllerFixture(t: TestContext, options: { old?: boolean; science?: number } = {}) {
  const protocol: V4StageProtocol = { ...manualResearchProtocol, prepare(request) {
    const p = manualResearchProtocol.prepare(request);
    if (options.old) delete p.responseTemplate.scientificCorrectionPolicy;
    else p.responseTemplate.scientificCorrectionPolicy = SCIENTIFIC_CORRECTION_BINDING;
    // A synthetic independently bound old/new preparation, not a live edit.
    p.prompt += `\nTEST_ROUTING_MARKER ${JSON.stringify(p.responseTemplate.scientificCorrectionPolicy ?? null)}`;
    p.promptSha256 = createHash("sha256").update(p.prompt).digest("hex");
    p.inputBytes = Buffer.byteLength(p.prompt); p.inputTokenUpperBound = p.inputBytes;
    if (p.contextAdmission) p.contextAdmission.promptSha256 = p.promptSha256;
    return p;
  } };
  const store = new MemoryStore(), controller = new V4Controller({ store, stageProtocols: [protocol], now: () => 1_000_000,
    provider: { mode: "simulation", complete: async () => assert.fail("No provider call") } });
  t.after(() => controller.dispose());
  const created = await controller.create({ seed: { synthetic: true }, stageProtocolId: manualResearchProtocol.id,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING, sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
    manualProvider: fixedManualProvider("test-only-author"), limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0,
      ...(options.science === undefined ? {} : { scientificRepairs: options.science }) } });
  store.checkpoint(state => {
    state.stageId = "derivation_execution"; state.artifacts.push(...upstream().filter(artifact => artifact.author !== "user_seed"));
    for (const stageId of V4_STAGE_IDS.slice(0, V4_STAGE_IDS.indexOf(state.stageId))) {
      state.stages[stageId].status = "accepted";
      state.stages[stageId].acceptedArtifactIds = state.artifacts.filter(artifact => artifact.stageId === stageId
        && stageContract(stageId).requiredArtifactKinds.includes(artifact.kind)).map(artifact => artifact.id);
    }
  });
  let sequence = 0;
  const state = await controller.command(created.id, { action: "continue", requestId: `prepare-${++sequence}` });
  const attempt = state.attempts.at(-1)!;
  assert(attempt, JSON.stringify({ stage: state.stageId, status: state.status, repair: state.repairIssues, reason: state.stages.derivation_execution.reason }));
  const request: V4ProviderRequest = { ...researchFixtureRequest(state.stageId, state.artifacts), sessionId: state.id, attemptId: attempt.id,
    modelId: attempt.modelId, kind: attempt.kind, inputFingerprint: attempt.inputFingerprint, subject: attempt.subject, preparedInput: attempt.preparedInput,
    dataDerivationAssessmentPolicy: state.dataDerivationAssessmentPolicy, sourceAssessmentPolicy: state.sourceAssessmentPolicy,
    dataSourceDiscoveryPolicy: state.dataSourceDiscoveryPolicy, retrievalIncrementPolicy: state.retrievalIncrementPolicy,
    responseRecoveryPolicy: state.responseRecoveryPolicy, forwardRuntimePolicy: state.forwardRuntimePolicy, manualProvider: state.manualProvider };
  const submit = (body: Record<string, unknown>) => controller.submitManual(state.id, { requestId: `submit-${++sequence}`, attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(body) });
  return { controller, store, protocol, state, request, submit, body: direct(providedResearchTestResult(request)) as Record<string, unknown> };
}

test("real controller routes a current rule-emitted source conflict to science without spending format allowance", async t => {
  const f = await controllerFixture(t); closure(f.body).dependencyRole = "unresolved";
  assert.equal(hasPreparedScientificCorrection(f.request), true);
  const next = await f.submit(f.body);
  assert.equal(next.stageId, "derivation_execution"); assert.equal(next.nextCallKind, "scientific_repair", next.attempts.at(-1)!.error ?? undefined);
  assert.equal(next.totalRequests, 1); assert.equal(next.stages.derivation_execution.calls.format_repair, 0);
  assert.equal(next.attempts.at(-1)!.response, JSON.stringify(f.body)); assert.equal(next.attempts.at(-1)!.status, "rejected");
  assert.deepEqual(next.artifacts, f.state.artifacts);
  f.controller.dispose();
  const resumed = new V4Controller({ store: f.store, stageProtocols: [f.protocol], now: () => 1_000_000,
    provider: { mode: "simulation", complete: async () => assert.fail("No provider call after restart") } });
  t.after(() => resumed.dispose());
  const afterRestart = await resumed.command(next.id, { action: "continue", requestId: "resume-scientific-routing" });
  assert.equal(afterRestart.attempts.at(-1)!.kind, "scientific_repair");
  assert.equal(afterRestart.totalRequests, 2); assert.equal(afterRestart.stages.derivation_execution.calls.scientific_repair, 1);
  assert.equal(afterRestart.stages.derivation_execution.calls.format_repair, 0);
  assert.equal(afterRestart.attempts[0].response, JSON.stringify(f.body));
});

test("science exhaustion immediately preserves the forward rejection instead of wasting an available format call", async t => {
  const f = await controllerFixture(t, { science: 0 }); closure(f.body).dependencyRole = "unresolved";
  const next = await f.submit(f.body);
  assert.equal(next.totalRequests, 1); assert.equal(next.stages.derivation_execution.calls.format_repair, 0);
  assert.equal(next.stages.derivation_execution.status, "failed", next.attempts.at(-1)!.error ?? undefined); assert.equal(researchArtifact(next.artifacts, "derivation_execution"), undefined);
  assert.equal(next.attempts[0].response, JSON.stringify(f.body)); assert.equal(next.terminal, null);
  assert.equal(next.forwardCompletion!.outcome, "technical_stop");
  assert.deepEqual(next.artifacts.slice(0, f.state.artifacts.length), f.state.artifacts);
});

test("a saved preparation without the new marker retains the original format-first route", async t => {
  const f = await controllerFixture(t, { old: true }); closure(f.body).dependencyRole = "unresolved";
  assert.equal(hasPreparedScientificCorrection(f.request), false);
  const next = await f.submit(f.body);
  assert.equal(next.stageId, "derivation_execution"); assert.equal(next.nextCallKind, "format_repair");
  assert.equal(next.totalRequests, 1);
});

test("a purely structural omission still gets a real format correction under the new marker", async t => {
  const f = await controllerFixture(t); delete f.body.summary;
  const next = await f.submit(f.body);
  assert.equal(next.stageId, "derivation_execution"); assert.equal(next.nextCallKind, "format_repair");
  assert.equal(next.totalRequests, 1); assert.equal(next.stages.derivation_execution.calls.scientific_repair, 0);
});
