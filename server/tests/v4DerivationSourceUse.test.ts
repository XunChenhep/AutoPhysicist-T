/** Synthetic source-use semantics; no provider calls, live records or computed results. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { DERIVATION_REVISION, DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND, parseDerivationWindowResponse, validateDerivationFinalReview, pendingTypedDerivationReviewContent } from "../src/v4/derivationAcceptanceWindow.js";
import { DERIVATION_SOURCE_USE_POLICY_ID, trustedDerivationSourceUseArtifactIds } from "../src/v4/derivationSourceUse.js";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { programmingSourceBindingIssues } from "../src/v4/scientificEvidenceIntegrity.js";
import { researchArtifact, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

function requestFor(stageId: string, artifacts: V4Artifact[]) {
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts), dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING, responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING, manualProvider: fixedManualProvider("test-only-author") };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return request;
}
function fixture() {
  const artifacts = researchFixtureInitialArtifacts(), ledger = researchArtifact(artifacts, "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded" });
  ledger.sha256 = researchFixtureArtifact(ledger.kind, ledger.content, ledger.stageId, ledger.id).sha256;
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "derivation_execution") break;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  const request = requestFor("derivation_execution", artifacts), result = providedResearchTestResult(request), body = direct(result);
  const science = rec(rec(request.preparedInput!.responseTemplate.directory).scientific);
  return { artifacts, request, body, source: rows(science.sourceEntries)[0], step: rows(science.planSteps)[0],
    ledger: researchArtifact(artifacts, "source_formula_ledger")! };
}
function direct(result: V4StageResult): Record<string, unknown> {
  return { action: result.disposition, read: "all", reason: result.decision.summary, ...structuredClone(result.artifacts[0].content) };
}
const closure = (body: Record<string, unknown>) => rows(rec(body.analysis).sourceDependencyClosure)[0];
const manifest = (body: Record<string, unknown>) => rows(rec(body.analysis).coverageManifest)[0];
const stepResult = (body: Record<string, unknown>) => rows(body.stepResults)[0];
function issues(body: unknown, request: V4ProviderRequest): string[] {
  try { return manualResearchProtocol.validate(decodeManualResearchResponse(JSON.stringify(body), request), request); }
  catch (error) { return [error instanceof Error ? error.message : String(error)]; }
}
function accepted(body: unknown, request: V4ProviderRequest) {
  const result = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
function adopt(f: ReturnType<typeof fixture>, body = f.body) {
  const result = accepted(body, f.request);
  const artifact = researchFixtureArtifact("derivation_execution", result.artifacts[0].content);
  return { result, artifact, artifacts: [...f.artifacts, artifact] };
}
function referenceOnly(f: ReturnType<typeof fixture>) {
  closure(f.body).dependencyRole = "unresolved"; closure(f.body).downstreamUses = [];
  stepResult(f.body).status = "source_adopted";
  rec(f.body.analysis).sourceUseAssessments = [{ planStepId: f.step.ref, sourceEntryIds: [f.source.ref], use: "reference_only", reason: "Exact transcription of the supplied relation, not a claim that its premise is verified." }];
}
function conditional(f: ReturnType<typeof fixture>) {
  closure(f.body).dependencyRole = "unresolved";
  stepResult(f.body).status = "conditional";
  stepResult(f.body).fullArgument = "Assuming the supplied relation q=2r, substitution r=3 gives q=6. The relation itself is unverified; no experiment or numerical execution is claimed.";
  stepResult(f.body).conditionalSources = [{ sourceEntryId: f.source.ref, assumption: "Assume q=2r holds on the stated domain; its empirical/source premise remains unverified." }];
  manifest(f.body).status = "unresolved"; manifest(f.body).unresolvedReason = "The algebra is conditional on the unverified source relation; the complete target is not established.";
}

test("typed source use is an additive newly prepared capability, not a rewrite of the frozen historical schema", () => {
  const f = fixture();
  assert.equal(f.request.preparedInput!.responseTemplate.derivationSourceUsePolicy, DERIVATION_SOURCE_USE_POLICY_ID);
  assert.ok(rec(rec(researchStageSchema("derivation_execution", false, false, true).content.properties!.analysis).properties).sourceUseAssessments);
  assert.equal(rec(researchStageSchema("derivation_execution").content.properties!.analysis.properties).sourceUseAssessments, undefined);
  assert.equal(rec(RESEARCH_STAGE_SCHEMAS.derivation_execution.content.properties!.stepResults.items!.properties).conditionalSources, undefined);
  accepted(f.body, f.request);
});

test("an explicitly grouped reference-only pair may preserve transcription without treating it as a proved premise", () => {
  const f = fixture(); referenceOnly(f);
  const content = accepted(f.body, f.request).artifacts[0].content;
  assert.equal(closure(content).dependencyRole, "unresolved");
  assert.equal(stepResult(content).status, "source_adopted");
  assert.deepEqual(rows(rec(content.analysis).sourceUseAssessments)[0].sourceEntryIds, [f.source.sourceEntryId]);
  assert.equal(rows(rec(content.analysis).sourceUseAssessments)[0].planStepId, f.step.planStepId);
  assert.deepEqual(content.scopeChanges, []);
});

test("a source/step pair without a typed exception retains the conservative logical-dependency rule", () => {
  const f = fixture(); referenceOnly(f); delete rec(f.body.analysis).sourceUseAssessments;
  assert.match(issues(f.body, f.request).join("\n"), /remains unresolved/);
});

test("a reference-only exception for one step never relabels that source's logical use by another step", () => {
  const f = fixture(); referenceOnly(f);
  const plan = researchArtifact(f.artifacts, "derivation_plan")!;
  plan.content.steps = [...rows(plan.content.steps), { ...structuredClone(rows(plan.content.steps)[0]), id: "PLAN-SECOND" }];
  plan.sha256 = researchFixtureArtifact(plan.kind, plan.content, plan.stageId, plan.id).sha256;
  f.body.stepResults = [...rows(f.body.stepResults), { ...structuredClone(stepResult(f.body)), planStepId: "PLAN-SECOND", status: "derived" }];
  rec(f.body.analysis).coverageManifest = [...rows(rec(f.body.analysis).coverageManifest), { ...structuredClone(manifest(f.body)), planStepId: "PLAN-SECOND" }];
  closure(f.body).downstreamUses = ["PLAN-SECOND"];
  f.request = requestFor("derivation_execution", f.artifacts);
  assert.match(issues(f.body, f.request).join("\n"), /remains unresolved for step PLAN-SECOND/);
  rows(f.body.stepResults)[1].status = "unresolved";
  rows(rec(f.body.analysis).coverageManifest)[1].status = "unresolved";
  rows(rec(f.body.analysis).coverageManifest)[1].unresolvedReason = "The actual logical source prerequisite for this step remains unverified.";
  accepted(f.body, f.request);
});

test("reference-only cannot contradict explicitly declared actual downstream use", () => {
  const f = fixture(); referenceOnly(f); closure(f.body).downstreamUses = [f.step.ref];
  assert.match(issues(f.body, f.request).join("\n"), /cannot also declare logical downstream use/);
});

test("duplicate/conflicting source-use pairs and unknown plan/source identities are rejected", () => {
  const f = fixture(); referenceOnly(f);
  const assessments = rows(rec(f.body.analysis).sourceUseAssessments);
  rec(f.body.analysis).sourceUseAssessments = [assessments[0], { ...assessments[0], use: "logical_dependency" }];
  assert.match(issues(f.body, f.request).join("\n"), /duplicated or conflicting/);
  for (const [key, value] of [["planStepId", "P999"], ["sourceEntryIds", ["F999"]]] as const) {
    rec(f.body.analysis).sourceUseAssessments = [{ ...assessments[0], [key]: value }];
    assert.match(issues(f.body, f.request).join("\n"), /unknown or ambiguous/);
  }
});

test("missing use reasons cannot turn referenced science into a mechanical exemption", () => {
  const f = fixture(); referenceOnly(f); rows(rec(f.body.analysis).sourceUseAssessments)[0].reason = "";
  assert.match(issues(f.body, f.request).join("\n"), /non-empty|scientific reason/);
});

test("complete conditional algebra is recorded only with explicit source assumptions and unresolved overall coverage", () => {
  const f = fixture(); conditional(f); const original = JSON.stringify(f.body);
  const content = accepted(f.body, f.request).artifacts[0].content;
  assert.equal(stepResult(content).status, "conditional");
  assert.equal(stepResult(content).fullArgument, stepResult(f.body).fullArgument);
  assert.equal(manifest(content).status, "unresolved");
  assert.equal(closure(content).dependencyRole, "unresolved");
  assert.deepEqual(rows(stepResult(content).conditionalSources)[0].sourceEntryId, f.source.sourceEntryId);
  assert.deepEqual(content.scopeChanges, []);
  assert.equal(JSON.stringify(f.body), original);
});

test("conditional is not an escape hatch without all actual unresolved premises", () => {
  const f = fixture(); conditional(f); delete stepResult(f.body).conditionalSources;
  assert.match(issues(f.body, f.request).join("\n"), /remains unresolved/);
});

test("a conditional assumption cannot claim complete coverage or unconditionally derived/source-adopted results", () => {
  const f = fixture(); conditional(f); manifest(f.body).status = "covered";
  assert.match(issues(f.body, f.request).join("\n"), /unresolved overall coverage|cannot be covered/);
  manifest(f.body).status = "unresolved";
  for (const status of ["derived", "source_adopted"]) {
    stepResult(f.body).status = status;
    assert.match(issues(f.body, f.request).join("\n"), /Conditional premise|remains unresolved/);
  }
});

test("conditional premises cannot be unknown, duplicate, or a reference-only source", () => {
  const f = fixture(); conditional(f);
  const premise = rows(stepResult(f.body).conditionalSources)[0];
  stepResult(f.body).conditionalSources = [premise, premise];
  assert.match(issues(f.body, f.request).join("\n"), /must be unique/);
  stepResult(f.body).conditionalSources = [{ ...premise, sourceEntryId: "F999" }];
  assert.match(issues(f.body, f.request).join("\n"), /unknown or ambiguous/);
  stepResult(f.body).conditionalSources = [premise]; closure(f.body).downstreamUses = [];
  rec(f.body.analysis).sourceUseAssessments = [{ planStepId: f.step.ref, sourceEntryIds: [f.source.ref], use: "reference_only", reason: "Transcription, not a logical premise." }];
  assert.match(issues(f.body, f.request).join("\n"), /no invented or reference-only premise/);
});

test("a saved request without the capability retains old closure rules despite authored new fields", () => {
  const f = fixture(); referenceOnly(f);
  delete f.request.preparedInput!.responseTemplate.derivationSourceUsePolicy;
  f.request.preparedInput!.responseTemplate.canonicalContentSchema = researchStageSchema("derivation_execution", true, true).content;
  assert.match(issues(f.body, f.request).join("\n"), /remains unresolved/);
});

test("unknown prepared policy and fabricated native audit cannot acquire source-use authority", () => {
  const f = fixture(); referenceOnly(f);
  f.request.preparedInput!.responseTemplate.derivationSourceUsePolicy = "permit_all_sources";
  assert.match(issues(f.body, f.request).join("\n"), /policy|binding/);
  f.request.preparedInput!.responseTemplate.derivationSourceUsePolicy = DERIVATION_SOURCE_USE_POLICY_ID;
  const legacy = providedResearchTestResult(f.request);
  legacy.artifacts[0].content.dataDerivationAssessment = { derivationSourceUsePolicy: DERIVATION_SOURCE_USE_POLICY_ID };
  assert.match(issues(legacy, f.request).join("\n"), /cannot supply an engine-native mapping audit/);
});

test("typed source use cannot silently drop the prepared source-policy binding to bypass source closure validation", () => {
  const f = fixture(); conditional(f);
  delete f.request.preparedInput!.responseTemplate.sourceAssessmentPolicy;
  assert.match(issues(f.body, f.request).join("\n"), /binding|policy/);
});

test("accepted-native capability propagation checks exact content, hashes, kind and current read inclusion", () => {
  const f = fixture(); conditional(f); const proof = adopt(f), read = proof.artifacts.map(artifact => artifact.id);
  assert.deepEqual(trustedDerivationSourceUseArtifactIds(proof.artifacts, read), [proof.artifact.id]);
  assert.deepEqual(trustedDerivationSourceUseArtifactIds(proof.artifacts, read.filter(id => id !== proof.artifact.id)), []);
  const forged = structuredClone(proof.artifacts), artifact = forged.at(-1)!;
  artifact.content.summary = "Tampered proof";
  assert.deepEqual(trustedDerivationSourceUseArtifactIds(forged, read), []);
  artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256;
  assert.deepEqual(trustedDerivationSourceUseArtifactIds(forged, read), [], "Rehashing the artifact does not fix its mismatched native mapping audit");
});

test("a current fresh review still cannot promote explicit conditional source algebra into unconditional target support", () => {
  const f = fixture(); conditional(f); const proof = adopt(f), request = requestFor("derivation_review", proof.artifacts);
  const review = direct(providedResearchTestResult(request)); review.reviewComplete = true; review.reviewedArtifactIds = "all_required";
  assert.match(issues(review, request).join("\n"), /cannot establish unconditional target support/);
});

test("a complete honest inconclusive review remains recordable without fake support or empty diagnostic", () => {
  const f = fixture(); conditional(f); const proof = adopt(f), request = requestFor("derivation_review", proof.artifacts);
  const review = direct(providedResearchTestResult(request));
  Object.assign(review, { action: "close_evidence_insufficient", status: "inconclusive", reviewComplete: true, boundaryComplete: true, reviewedArtifactIds: "all_required", scopeChanges: [] });
  review.evidence = [proof.artifact.id];
  rows(review.planStepAssessments)[0].targetConsequence = "conditional";
  const content = accepted(review, request).artifacts[0].content;
  assert.equal(content.status, "inconclusive"); assert.deepEqual(content.scopeChanges, []);
  assert.match(String(rec(request.preparedInput!.responseTemplate.fields).completeAdverseReview), /full failed\/inconclusive review/);
});

test("neither a direct source binding nor an indirect conditional proof binding launders unresolved sources into execution evidence", () => {
  const f = fixture(); conditional(f); const proof = adopt(f);
  const reviewRequest = requestFor("derivation_review", proof.artifacts);
  const fakePassedReview = providedResearchTestResult(reviewRequest).artifacts[0];
  const artifacts = [...proof.artifacts, researchFixtureArtifact("derivation_review", fakePassedReview.content)];
  const context = { artifacts, readArtifactIds: artifacts.map(artifact => artifact.id), sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
    typedSourceUseArtifactIds: trustedDerivationSourceUseArtifactIds(artifacts, artifacts.map(artifact => artifact.id)) };
  for (const [artifact, locator] of [[f.ledger, "/equations/0"], [proof.artifact, "/stepResults/0/fullArgument"]] as const) {
    const plan = { algorithms: [{ calculationId: "synthetic-calc", sourceBindings: [{ artifactId: artifact.id, sha256: artifact.sha256, locator }] }] };
    assert.ok(programmingSourceBindingIssues(plan, context).length > 0, "Even a fabricated passed-review fixture cannot eliminate the unresolved source requirement");
  }
});

test("CNC retains blocked and no-calculation distinctions and its complete-adverse delivery guidance", () => {
  const f = fixture(); conditional(f); const proof = adopt(f);
  const reviewRequest = requestFor("derivation_review", proof.artifacts), review = direct(providedResearchTestResult(reviewRequest));
  Object.assign(review, { action: "close_evidence_insufficient", status: "inconclusive", reviewComplete: true, boundaryComplete: true,
    reviewedArtifactIds: "all_required", scopeChanges: [], evidence: [proof.artifact.id] });
  rows(review.planStepAssessments)[0].targetConsequence = "conditional";
  const reviewed = accepted(review, reviewRequest);
  const artifacts = [...proof.artifacts, researchFixtureArtifact("derivation_review", reviewed.artifacts[0].content)];
  const request = requestFor("calculation_need_check", artifacts), body = direct(providedResearchTestResult(request));
  Object.assign(body, { status: "blocked", action: "close_evidence_insufficient", boundaryComplete: true, scopeChanges: [] });
  body.evidence = [proof.artifact.id];
  const result = accepted(body, request);
  assert.equal(result.artifacts[0].content.status, "blocked");
  assert.match(String(rec(request.preparedInput!.responseTemplate.fields).completeBlockedAssessment), /complete status:blocked/);
  body.status = "no_calculation_required"; body.action = "no_calculation_required"; body.calculations = [];
  assert.match(issues(body, request).join("\n"), /No-calculation|passed derivation review/);
});

test("the exact author-revision wrapper carries typed conditional content only under its actual prepared capability", () => {
  const f = fixture(); conditional(f); const proof = adopt(f);
  const initial = researchFixtureArtifact(DERIVATION_INITIAL_REVIEW_KIND, { failedCheckIds: ["CHECK-LOCAL"],
    review: { status: "failed", checks: [{ id: "CHECK-LOCAL", status: "failed", finding: "Synthetic local clarification, not a changed premise." }] } }, "derivation_review", "synthetic:initial-review");
  const request = requestFor("derivation_review", [...proof.artifacts, initial]);
  request.flowHardeningPolicy = FLOW_HARDENING_BINDING;
  request.preparedInput = manualResearchProtocol.prepare(request);
  const window = rec(request.preparedInput.responseTemplate.derivationAcceptanceWindow);
  assert.equal(window.phase, "author_revision");
  assert.ok(rec(rec(rec(window.contentSchema).properties).analysis).properties && rec(rec(rec(rec(window.contentSchema).properties).analysis).properties).sourceUseAssessments);
  const content = structuredClone(proof.artifact.content); delete content.dataDerivationAssessment;
  const response = { schemaVersion: DERIVATION_REVISION, inputFingerprint: request.inputFingerprint,
    originalArtifactId: proof.artifact.id, originalSha256: proof.artifact.sha256, reviewArtifactId: initial.id, reviewSha256: initial.sha256,
    unchangedTargetAndStandards: true, changes: [{ checkId: "CHECK-LOCAL", stepIds: [f.step.planStepId], description: "Explicitly retain the unverified source assumption and conditional scope." }], content };
  const revision = parseDerivationWindowResponse(JSON.stringify(response), request, () => assert.fail("Author revision is not a reviewer response"));
  assert.deepEqual(rec(revision?.content.content).stepResults, content.stepResults);
  delete request.preparedInput.responseTemplate.derivationSourceUsePolicy;
  assert.throws(() => parseDerivationWindowResponse(JSON.stringify(response), request, () => assert.fail()), /not a declared scientific field|invalid full revision/);
  request.preparedInput.responseTemplate.derivationSourceUsePolicy = DERIVATION_SOURCE_USE_POLICY_ID;
  response.originalSha256 = "0".repeat(64);
  assert.throws(() => parseDerivationWindowResponse(JSON.stringify(response), request, () => assert.fail()), /exact immutable original/);
});

function finalWindow(f: ReturnType<typeof fixture>, revisedBody: Record<string, unknown>) {
  const proof = adopt(f);
  const initial = researchFixtureArtifact(DERIVATION_INITIAL_REVIEW_KIND, { failedCheckIds: ["CHECK-LOCAL"],
    originalArtifactId: proof.artifact.id, originalSha256: proof.artifact.sha256,
    review: { status: "failed", checks: [{ id: "CHECK-LOCAL", status: "failed", finding: "Synthetic bounded source-use correction." }] } }, "derivation_review");
  const request = requestFor("derivation_review", [...proof.artifacts, initial]);
  request.flowHardeningPolicy = FLOW_HARDENING_BINDING; request.preparedInput = manualResearchProtocol.prepare(request);
  const content = structuredClone(accepted(revisedBody, f.request).artifacts[0].content); delete content.dataDerivationAssessment;
  const wrapper = { schemaVersion: DERIVATION_REVISION, inputFingerprint: request.inputFingerprint,
    originalArtifactId: proof.artifact.id, originalSha256: proof.artifact.sha256, reviewArtifactId: initial.id, reviewSha256: initial.sha256,
    unchangedTargetAndStandards: true, changes: [{ checkId: "CHECK-LOCAL", stepIds: [f.step.planStepId], description: "Explicitly reassess the source premise without changing the frozen target." }], content };
  const parsed = parseDerivationWindowResponse(JSON.stringify(wrapper), request, () => assert.fail("Not a reviewer response"))!;
  const candidate = researchFixtureArtifact(parsed.kind, parsed.content, "derivation_review");
  request.artifacts = [...request.artifacts, candidate]; request.preparedInput = manualResearchProtocol.prepare(request);
  const review = direct(providedResearchTestResult(request)); review.reviewComplete = true; review.reviewedArtifactIds = "all_required";
  return { request, review, candidate, proof, initial };
}

test("final review evaluates the exact conditional revision rather than passing its unconditional historical original", () => {
  const f = fixture(), revision = fixture(); conditional(revision);
  const w = finalWindow(f, revision.body);
  assert.equal(rec(w.request.preparedInput!.responseTemplate.derivationAcceptanceWindow).phase, "final_review");
  assert.match(issues(w.review, w.request).join("\n"), /cannot establish unconditional target support/);
  Object.assign(w.review, { action: "close_evidence_insufficient", status: "inconclusive", reviewComplete: true,
    boundaryComplete: true, evidence: [w.candidate.id], scopeChanges: [] });
  rows(w.review.planStepAssessments)[0].targetConsequence = "conditional";
  const result = accepted(w.review, w.request);
  assert.doesNotThrow(() => validateDerivationFinalReview(result, w.request));
  assert.equal(result.artifacts[0].content.status, "inconclusive");
  assert.equal(stepResult(w.proof.artifact.content).status, "derived", "The original record is unchanged");
});

test("final review is not forever blocked by a historical conditional premise after a complete independently evaluated revision", () => {
  const f = fixture(); conditional(f);
  const w = finalWindow(f, fixture().body);
  assert.equal(stepResult(w.proof.artifact.content).status, "conditional");
  assert.deepEqual(rows(stepResult(w.candidate.content.content as Record<string, unknown>).conditionalSources), []);
  const result = accepted(w.review, w.request);
  assert.doesNotThrow(() => validateDerivationFinalReview(result, w.request));
  assert.equal(result.artifacts[0].content.status, "passed");
  assert.equal(stepResult(w.proof.artifact.content).status, "conditional", "Historical uncertainty remains in the immutable original");
});

test("pending typed revision scope fails closed on unread, changed or misbound records and is absent from old prepared requests", () => {
  const w = finalWindow(fixture(), fixture().body);
  assert.ok(pendingTypedDerivationReviewContent(w.request));
  for (const kind of ["derivation_execution", DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND]) {
    const request = structuredClone({ ...w.request, signal: undefined }) as V4ProviderRequest;
    request.preparedInput!.readArtifactIds = request.preparedInput!.readArtifactIds.filter(id => id !== request.artifacts.find(a => a.kind === kind)!.id);
    assert.throws(() => pendingTypedDerivationReviewContent(request), /exact complete immutable/);
  }
  w.candidate.content.originalSha256 = "0".repeat(64);
  assert.throws(() => pendingTypedDerivationReviewContent(w.request), /exact complete immutable/);
  w.candidate.sha256 = researchFixtureArtifact(w.candidate.kind, w.candidate.content, w.candidate.stageId, w.candidate.id).sha256;
  assert.throws(() => pendingTypedDerivationReviewContent(w.request), /exact original\/initial\/candidate/);
  delete w.request.preparedInput!.responseTemplate.derivationSourceUsePolicy;
  assert.equal(pendingTypedDerivationReviewContent(w.request), undefined);
});

test("a passed independently derived step can be bound without promoting its explicitly reference-only unresolved source", () => {
  const f = fixture(); referenceOnly(f);
  stepResult(f.body).status = "derived"; stepResult(f.body).fullArgument = "Independent exact arithmetic gives 2+2=4. The separately transcribed source relation is not used as a premise.";
  const proof = adopt(f), reviewRequest = requestFor("derivation_review", proof.artifacts);
  const review = direct(providedResearchTestResult(reviewRequest)); review.reviewComplete = true; review.reviewedArtifactIds = "all_required";
  const reviewed = accepted(review, reviewRequest);
  const artifacts = [...proof.artifacts, researchFixtureArtifact("derivation_review", reviewed.artifacts[0].content)];
  const cncRequest = requestFor("calculation_need_check", artifacts);
  const cnc = accepted(direct(providedResearchTestResult(cncRequest)), cncRequest);
  artifacts.push(researchFixtureArtifact("calculation_need_check", cnc.artifacts[0].content));
  const readArtifactIds = artifacts.map(artifact => artifact.id);
  const context = { artifacts, readArtifactIds, sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING,
    typedSourceUseArtifactIds: trustedDerivationSourceUseArtifactIds(artifacts, readArtifactIds) };
  const binding = (artifact: V4Artifact, locator: string) => ({ algorithms: [{ calculationId: "synthetic-calc",
    sourceBindings: [{ artifactId: artifact.id, sha256: artifact.sha256, locator }] }] });
  assert.deepEqual(programmingSourceBindingIssues(binding(proof.artifact, "/stepResults/0/fullArgument"), context), []);
  assert.ok(programmingSourceBindingIssues(binding(f.ledger, "/equations/0"), context).length, "The unassessed source itself remains ineligible");
  assert.ok(programmingSourceBindingIssues(binding(proof.artifact, "/stepResults/0/fullArgument"), { ...context, typedSourceUseArtifactIds: [] }).length,
    "An authored reference-only label without accepted-native capability does not bypass the old prerequisite");

  // Even a rehashed native fixture with explicit actual downstream use cannot
  // hide that use behind the reference-only label (no API/accepted mutation).
  closure(proof.artifact.content).downstreamUses = [f.step.planStepId];
  proof.artifact.sha256 = researchFixtureArtifact(proof.artifact.kind, proof.artifact.content).sha256;
  assert.ok(programmingSourceBindingIssues(binding(proof.artifact, "/stepResults/0/fullArgument"), context).length,
    "Actual uses remain in scope and contradict a reference-only exemption");
  assert.ok(programmingSourceBindingIssues(binding(proof.artifact, "/analysis"), context).length,
    "An unscoped proof selector retains the complete actual dependency scope");
});
