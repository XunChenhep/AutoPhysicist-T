/** Synthetic engineering fixtures only: no network, models, real research store or scientific verdicts. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { stageContract, forwardTransition } from "../src/v4/contract.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { researchArtifact, projectResearchScope, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { validateResearchStageContent, validateResearchStageDisposition } from "../src/v4/scientificValidation.js";
import { V4StoreConflictError } from "../src/v4/sessionStore.js";
import type { V4Artifact, V4ProviderRequest, V4Session, V4Store } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function upstream(): V4Artifact[] {
  const artifacts = researchFixtureInitialArtifacts().slice(1);
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "calculation_need_check") break;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts), { calculationRequired: false });
    const c = result.artifacts[0].content;
    if (stage === "research_target_contract") {
      const cec = rec(c.claimEvidenceContract);
      for (const d of rows(cec.dependencies).filter(d => ["N1", "M1"].includes(String(d.id)))) {
        d.status = "unresolved"; d.evidenceIds = [];
      }
      rows(cec.dependencies).find(d => d.id === "N1")!.dependsOn = ["A1"];
      rows(cec.claims)[0].evidenceRequirementIds = ["R1", "R2", "N-compare"];
      (cec.obligations as unknown[]).push({ id: "N-compare", claimIds: ["C1"], type: "novelty",
        description: "At Evidence Synthesis compare the exact assumptions and conclusion to the missing synthetic text; no numerical dataset or program is required.",
        acceptanceCriterion: "Actual text comparison may defeat novelty; missing evidence remains unresolved." });
      Object.assign(rec(c.targetNovelty), { status: "provisional", unresolvedIssues: ["N-compare remains unresolved."] });
    }
    if (stage === "data_need_check") {
      const mapping = rows(c.obligationCoverage).find(item => item.obligationId === "N-compare")!;
      mapping.disposition = "unresolved"; mapping.reason = "Exact noncomputational comparison remains for Evidence Synthesis.";
    }
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, c, stage));
  }
  return artifacts;
}
function fixture() {
  const artifacts = upstream();
  const request: V4ProviderRequest = { ...researchFixtureRequest("calculation_need_check", artifacts),
    manualProvider: fixedManualProvider("test-only-author"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING,
    flowHardeningPolicy: FLOW_HARDENING_BINDING };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const result = providedResearchTestResult(request, { calculationRequired: false });
  Object.assign(result.artifacts[0].content, { unresolvedObligations: ["N-compare"],
    rationale: "N-compare remains an exact assumptions/conclusion comparison at the frozen Evidence Synthesis stage. The supplied contract and complete passed proof/review require no numerical program; the missing primary text may still defeat novelty." });
  result.decision.unresolvedIssues = ["N-compare remains unresolved until the frozen noncomputational comparison is actually performed."];
  const context = { artifacts, readArtifactIds: request.preparedInput.readArtifactIds, allowDeferredNoncomputationalNovelty: true };
  return { artifacts, request, result, content: result.artifacts[0].content, context };
}
function edit(f: ReturnType<typeof fixture>, kind: string, mutate: (content: Record<string, unknown>) => void) {
  const artifact = researchArtifact(f.artifacts, kind)!; mutate(artifact.content);
  Object.assign(artifact, researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id));
}
const issues = (f: ReturnType<typeof fixture>) => [
  ...validateResearchStageContent("calculation_need_check", f.content, f.context),
  ...validateResearchStageDisposition(f.result, f.context),
];

test("complete analytic proof skips only programming while exact novelty IDs and original science remain unresolved", () => {
  const f = fixture(), before = structuredClone(f.artifacts);
  assert.deepEqual(issues(f), []); assert.deepEqual(manualResearchProtocol.validate(f.result, f.request), []);
  assert.deepEqual(f.artifacts, before); assert.deepEqual(f.content.unresolvedObligations, ["N-compare"]);
  const scope = projectResearchScope(f.artifacts);
  assert.equal(scope.dependencyStatuses.A1, "supported");
  assert.equal(scope.dependencyStatuses.N1, "unresolved"); assert.equal(scope.dependencyStatuses.M1, "unresolved");
});
test("effective guide supplies Data-Need and plan completely without schema/protocol identity change", () => {
  const f = fixture(), p = f.request.preparedInput!;
  assert.match(p.prompt, /CALCULATION-NEED SCOPE CLARIFICATION/);
  assert.doesNotMatch(p.prompt, /only when every retained obligation is genuinely fulfilled without computation/);
  assert.match(p.prompt, /for EACH ID explain in rationale/);
  for (const kind of ["data_need_check", "derivation_plan"]) assert(p.readArtifactIds.includes(researchArtifact(f.artifacts, kind)!.id));
  assert.deepEqual(p.responseTemplate.contentSchema, RESEARCH_STAGE_SCHEMAS.calculation_need_check.content);
  assert.equal(p.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  assert.equal(p.inputBytes, Buffer.byteLength(p.prompt));
});
for (const variant of ["unbound", "no-hardening", "old-prepared", "unknown-forward", "unknown-hardening"] as const) {
  test("absent/unknown capability stays strict: " + variant, () => {
    const f = fixture();
    if (variant === "unbound") delete f.request.forwardRuntimePolicy;
    if (variant === "no-hardening") delete f.request.flowHardeningPolicy;
    if (variant === "old-prepared") delete f.request.preparedInput!.responseTemplate.deferredNoncomputationalNovelty;
    if (variant === "unknown-forward") f.request.forwardRuntimePolicy = { ...FORWARD_RUNTIME_POLICY_BINDING, sha256: "f".repeat(64) };
    if (variant === "unknown-hardening") f.request.flowHardeningPolicy = { ...FLOW_HARDENING_BINDING, sha256: "f".repeat(64) };
    if (variant === "unknown-hardening") assert.throws(() => manualResearchProtocol.validate(f.result, f.request));
    else assert(manualResearchProtocol.validate(f.result, f.request).some(issue => issue.includes("No-calculation skip")));
  });
}
test("novelty solely in the retained minimum-contribution ancestry remains an eligible explicit obligation", () => {
  const f = fixture();
  edit(f, "research_contract_bundle", c => { rows(rec(c.claimEvidenceContract).claims)[0].dependencyIds = ["P1", "A1"]; });
  const contract = researchArtifact(f.artifacts, "research_contract_bundle")!;
  const earlier = f.artifacts.slice(0, f.artifacts.indexOf(contract));
  assert.deepEqual(validateResearchStageContent("research_target_contract", contract.content,
    { artifacts: earlier, readArtifactIds: earlier.map(a => a.id) }), [], "This graph is a valid original Research Contract.");
  const scope = projectResearchScope(f.artifacts);
  assert.deepEqual(scope.issues, []); assert.equal(scope.minimumContributionViable, true);
  assert.deepEqual(issues(f), []);
});
for (const withdrawn of [false, true]) {
  test("minimum-contribution deferral cannot borrow " + (withdrawn ? "withdrawn" : "unrelated") + " claim obligations", () => {
    const f = fixture();
    edit(f, "research_contract_bundle", c => {
      const cec = rec(c.claimEvidenceContract);
      rows(cec.claims)[0].dependencyIds = ["P1", "A1"];
      (cec.claims as unknown[]).push({ id: "C-other", role: "optional", statement: "Separate synthetic comparison.",
        dependencyIds: withdrawn ? ["N1"] : ["P1"], successCriterion: "Separate optional observation.",
        evidenceRequirementIds: ["N-other"] });
      (cec.obligations as unknown[]).push({ id: "N-other", claimIds: ["C-other"], type: "novelty",
        description: "Separate optional comparison, not a frozen minimum-contribution obligation.",
        acceptanceCriterion: "Actual evidence for the distinct optional claim." });
    });
    edit(f, "data_need_check", c => { (c.obligationCoverage as unknown[]).push({
      obligationId: "N-other", disposition: "unresolved", inputIds: [], evidenceIds: [], reason: "Separate optional comparison.",
    }); });
    if (withdrawn) edit(f, "derivation_review", c => { (c.scopeChanges as unknown[]).push({
      kind: "claim", id: "C-other", status: "withdrawn", reason: "The optional branch was withdrawn.",
      evidenceIds: [researchArtifact(f.artifacts, "research_contract_bundle")!.id],
    }); });
    assert.deepEqual(issues(f), [], "Only the retained minimum-contribution obligation N-compare is deferred.");
    f.content.unresolvedObligations = ["N-compare", "N-other"];
    f.content.rationale = String(f.content.rationale) + " N-other must not be borrowed into the retained minimum.";
    f.result.decision.unresolvedIssues.push("N-other is unrelated or withdrawn.");
    assert(issues(f).some(issue => issue.includes("every exact unresolved novelty obligation")));
  });
}
test("legacy no-residual skip behavior is unchanged", () => {
  const f = fixture(); f.content.unresolvedObligations = [];
  assert.deepEqual(validateResearchStageContent("calculation_need_check", f.content, { ...f.context, allowDeferredNoncomputationalNovelty: false }), []);
});
for (const [name, mutate] of [
  ["omitted novelty ID", (f: ReturnType<typeof fixture>) => { f.content.unresolvedObligations = []; }],
  ["invented novelty ID", (f: ReturnType<typeof fixture>) => { f.content.unresolvedObligations = ["invented"]; }],
  ["non-novelty deficit", (f: ReturnType<typeof fixture>) => { f.content.unresolvedObligations = ["R2"]; }],
  ["missing route identity", (f: ReturnType<typeof fixture>) => { f.content.rationale = "Generic assertion without a frozen obligation identity."; }],
  ["hidden decision issue", (f: ReturnType<typeof fixture>) => { f.result.decision.unresolvedIssues = []; }],
  ["premature contribution pass", (f: ReturnType<typeof fixture>) => { f.result.decision.remainingContribution = "supported"; }],
  ["scope promotion", (f: ReturnType<typeof fixture>) => { f.content.scopeChanges = [{ kind: "dependency", id: "N1", status: "supported", reason: "Forbidden premature promotion.", evidenceIds: [researchArtifact(f.artifacts, "derivation_review")!.id] }]; }],
  ["wrong proof ID", (f: ReturnType<typeof fixture>) => { f.content.nonNumericalEvidenceIds = [researchArtifact(f.artifacts, "derivation_review")!.id]; }],
  ["unread Data-Need", (f: ReturnType<typeof fixture>) => { f.context.readArtifactIds = f.context.readArtifactIds.filter(id => id !== researchArtifact(f.artifacts, "data_need_check")!.id); }],
  ["tampered proof hash", (f: ReturnType<typeof fixture>) => { researchArtifact(f.artifacts, "derivation_execution")!.sha256 = "0".repeat(64); }],
  ["unsupported minimum prerequisite", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_review", c => { c.scopeChanges = []; }); }],
  ["failed independent review", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_review", c => { c.status = "failed"; }); }],
  ["reviewed wrong exact proof", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_review", c => { c.reviewedArtifactIds = [researchArtifact(f.artifacts, "research_contract_bundle")!.id]; }); }],
  ["unresolved current check", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_review", c => { rows(c.checks)[0].status = "unresolved"; }); }],
  ["conditional current algebra", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_review", c => { rows(c.planStepAssessments)[0].targetConsequence = "conditional"; }); }],
  ["incomplete proof", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_execution", c => { rec(c.analysis).serializationStatus = "partial"; }); }],
  ["missing proof step", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_execution", c => { c.stepResults = []; }); }],
  ["unresolved proof step", (f: ReturnType<typeof fixture>) => { edit(f, "derivation_execution", c => { rows(c.stepResults)[0].status = "unresolved"; }); }],
  ["typed computation obligation", (f: ReturnType<typeof fixture>) => { edit(f, "research_contract_bundle", c => { rows(rec(c.claimEvidenceContract).obligations).find(o => o.id === "N-compare")!.type = "computation"; }); }],
  ["typed computation dependency", (f: ReturnType<typeof fixture>) => { edit(f, "research_contract_bundle", c => { rows(rec(c.claimEvidenceContract).dependencies).find(d => d.id === "N1")!.kind = "computation"; }); }],
  ["novelty-labelled future_computation", (f: ReturnType<typeof fixture>) => { edit(f, "data_need_check", c => { rows(c.obligationCoverage).find(o => o.obligationId === "N-compare")!.disposition = "future_computation"; }); }],
  ["novelty-labelled future_computed input", (f: ReturnType<typeof fixture>) => { edit(f, "data_need_check", c => { c.inputs = [{ id: "future-comparison", obligationIds: ["N-compare"], purpose: "comparison", description: "Future numeric comparison.", requirement: "central", availability: "future_computed", evidenceIds: [] }]; }); }],
  ["unavailable contracted data", (f: ReturnType<typeof fixture>) => { edit(f, "data_intake_validation", c => { c.status = "blocked"; }); }],
] as const) {
  test("no-calculation deferral rejects " + name, () => {
    const f = fixture(); mutate(f); assert(issues(f).length > 0, name + " must not be accepted");
  });
}
test("author cannot insert an engine capability into scientific content", () => {
  const f = fixture(); f.content.deferredNoncomputationalNovelty = "v4-deferred-noncomputational-novelty-v1";
  assert(issues(f).some(issue => issue.includes("not a declared scientific field")));
});

function addDeferredComparisonStep(f: ReturnType<typeof fixture>) {
  edit(f, "derivation_plan", c => { (c.steps as unknown[]).push({
    id: "D-N", objective: "Assess available exact comparison and preserve the frozen missing comparison.",
    method: "Current comparison assessment is distinct from the deferred primary-text obligation.",
    assumptionIds: ["N1", "M1"], sourceEntryIds: [], claimIds: ["C1"],
    successCriterion: "Report actual comparison evidence and preserve N-compare without certifying novelty.",
    failureConsequence: "N-compare remains unresolved; the later comparison may defeat contribution.",
  }); });
  edit(f, "derivation_execution", c => {
    (c.stepResults as unknown[]).push({ planStepId: "D-N", status: "unresolved",
      fullArgument: "Current synthetic text was assessed; the missing comparison remains N-compare at its frozen later stage.",
      evidenceIds: [researchArtifact(f.artifacts, "research_contract_bundle")!.id], claimIds: ["C1"] });
    (rec(c.analysis).coverageManifest as unknown[]).push({ planStepId: "D-N", status: "unresolved",
      evidence: ["Complete performed comparison assessment is disclosed."], unresolvedReason: "N-compare requires the missing primary text at Evidence Synthesis." });
  });
  edit(f, "derivation_review", c => { (c.planStepAssessments as unknown[]).push({
    planStepId: "D-N", algebra: "correct", targetConsequence: "supports",
    reason: "Current performed comparison/reporting is correct; no novelty pass is inferred for the deferred N-compare obligation.",
    evidenceIds: [researchArtifact(f.artifacts, "derivation_execution")!.id],
  }); });
}
test("matched future-novelty step remains unresolved while its current performed scope has passed independent review", () => {
  const f = fixture(); addDeferredComparisonStep(f);
  assert.deepEqual(issues(f), []);
  assert.deepEqual(manualResearchProtocol.validate(f.result, f.request), []);
  assert.equal(rows(researchArtifact(f.artifacts, "derivation_execution")!.content.stepResults)[1].status, "unresolved");
  assert.equal(projectResearchScope(f.artifacts).dependencyStatuses.N1, "unresolved");
});
test("unresolved execution/coverage without an explicit pending novelty/minimum plan dependency is not a future-novelty step", () => {
  const f = fixture(); addDeferredComparisonStep(f);
  edit(f, "derivation_plan", c => { rows(c.steps)[1].assumptionIds = ["P1"]; });
  assert(issues(f).length > 0);
});
test("mismatched coverage or nonpassed current assessment cannot borrow a novelty deferral", () => {
  const f = fixture(); addDeferredComparisonStep(f);
  edit(f, "derivation_execution", c => { rows(rec(c.analysis).coverageManifest)[1].status = "covered"; });
  assert(issues(f).length > 0);
  const g = fixture(); addDeferredComparisonStep(g);
  edit(g, "derivation_review", c => { rows(c.planStepAssessments)[1].algebra = "unresolved"; });
  assert(issues(g).length > 0);
});
class MemoryStore implements V4Store {
  readonly rootPath = "memory-only-deferred-novelty";
  private saved: V4Session | null = null;
  async create(session: V4Session) { assert.equal(this.saved, null); this.saved = structuredClone(session); }
  async read(id: string) { return this.saved?.id === id ? structuredClone(this.saved) : null; }
  async commit(id: string, revision: number, next: V4Session) {
    if (this.saved?.id !== id || this.saved.revision !== revision) throw new V4StoreConflictError();
    assert.equal(next.revision, revision + 1); this.saved = structuredClone(next);
  }
  checkpoint(editState: (state: V4Session) => void) {
    assert.ok(this.saved); const copy = structuredClone(this.saved); editState(copy); copy.revision++; this.saved = copy;
  }
}
test("real controller accepts one synthetic skip and stops after Calculation-Need without starting later work", async t => {
  const store = new MemoryStore(), controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], now: () => 1_000_000,
    provider: { mode: "simulation", async complete() { assert.fail("No model/network call is allowed."); } } });
  t.after(() => controller.dispose());
  const initial = await controller.create({ seed: { description: "Synthetic deferred-novelty boundary fixture only." },
    stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider("test-only-author"),
    limits: { ...MANUAL_RESEARCH_LIMITS, retryBackoffMs: 0 }, stopAfterStageId: "calculation_need_check" });
  store.checkpoint(state => {
    state.stageId = "calculation_need_check"; state.artifacts.push(...upstream());
    for (const a of state.artifacts.filter(a => a.author !== "user_seed" && a.kind !== "external_evidence")) {
      assert(stageContract(a.stageId).requiredArtifactKinds.includes(a.kind));
      state.stages[a.stageId].status = "accepted"; state.stages[a.stageId].acceptedArtifactIds.push(a.id);
    }
  });
  const pending = await controller.command(initial.id, { action: "continue", requestId: "prepare-synthetic-calc" });
  assert(pending.activeAttemptId);
  const attempt = pending.attempts.find(a => a.id === pending.activeAttemptId)!;
  const result = fixture().result; result.decision.readArtifactIds = attempt.preparedInput!.readArtifactIds;
  const before = structuredClone(pending.artifacts);
  const state = await controller.submitManual(initial.id, { requestId: "submit-synthetic-calc", attemptId: attempt.id,
    inputFingerprint: attempt.inputFingerprint, promptSha256: attempt.preparedInput!.promptSha256, response: JSON.stringify(result) });
  assert.equal(state.stages.calculation_need_check.status, "accepted");
  assert.equal(state.stageId, "evidence_synthesis"); assert.equal(state.status, "paused");
  assert.equal(state.stageStopBoundary?.paused, true); assert.equal(state.activeAttemptId, null);
  assert.equal(state.totalRequests, 1); assert.equal(state.terminal, null);
  for (const id of forwardTransition("calculation_need_check", "no_calculation_required").skippedStageIds) {
    assert.equal(state.stages[id].status, "skipped"); assert.equal(state.stages[id].requests, 0);
  }
  for (const id of ["evidence_synthesis", "manuscript_draft", "manuscript_review", "journal_fit_review", "final_report"]) {
    assert.equal(state.stages[id].status, "not_started"); assert.equal(state.stages[id].requests, 0);
  }
  for (const artifact of before) assert.deepEqual(state.artifacts.find(a => a.id === artifact.id), artifact);
  const scope = projectResearchScope(state.artifacts);
  assert.equal(scope.dependencyStatuses.N1, "unresolved"); assert.equal(scope.dependencyStatuses.M1, "unresolved");
  assert.deepEqual(researchArtifact(state.artifacts, "calculation_need_check")!.content.unresolvedObligations, ["N-compare"]);
  const held = await controller.command(initial.id, { action: "auto", requestId: "boundary-must-hold" });
  assert.equal(held.status, "paused"); assert.equal(held.totalRequests, 1); assert.equal(held.activeAttemptId, null);
});
