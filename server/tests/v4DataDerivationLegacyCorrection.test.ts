/** Synthetic legacy/native correction boundaries; no model calls or real research state. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { WORKFLOW_DEFINITION } from "../src/generated/workflowDefinition.generated.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { isLegacyDataDerivationCorrection } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { derivationAssessmentDirectory } from "../src/v4/derivationAssessmentBindings.js";
import { responseCorrectionGuidance } from "../src/v4/responseRecoveryGuidance.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
function baseline(stageId = "data_need_check") {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === stageId) break;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts),
    manualProvider: fixedManualProvider("test-only-author"), responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const legacy = { ...providedResearchTestResult(request), subject: request.subject, inputFingerprint: request.inputFingerprint };
  const content = legacy.artifacts[0].content, evidence = request.preparedInput.readArtifactIds[0];
  return { request, legacy, evidence, content };
}
function fixture() {
  const { request, legacy, evidence, content } = baseline();
  content.summary = "Only source definitions and future local work are used; physical conclusions remain conditional. Literal ~17 denotes an authored mathematical symbol, not an identity.";
  content.limitations = ["No empirical calibration payload was supplied; no physical agreement or independent review is claimed."];
  content.inputs = [
    { id: "MISFILED-THEORY", obligationIds: [rows(content.obligationCoverage)[0].obligationId], purpose: "theory",
      description: "The supplied symbolic source is adopted conditionally, not independently proven.", requirement: "central", availability: "supplied", evidenceIds: [evidence] },
    { id: "MISFILED-OPTIONAL", obligationIds: [rows(content.obligationCoverage)[1].obligationId], purpose: "other",
      description: "Optional empirical calibration is unavailable and cannot establish a physical error bar.", requirement: "optional", availability: "unresolved", evidenceIds: [] },
  ];
  rows(content.obligationCoverage)[0].inputIds = ["MISFILED-THEORY"];
  rows(content.obligationCoverage)[1].inputIds = ["MISFILED-OPTIONAL"];
  legacy.decision.unresolvedIssues = ["The frozen conclusions remain conditional; no numerical work or novelty certification has occurred."];
  legacy.decision.remainingClaims = "supported";
  legacy.decision.remainingContribution = "supported";
  return { request, legacy, evidence };
}
function correction(request: V4ProviderRequest, legacy: V4StageResult): V4ProviderRequest {
  const raw = JSON.stringify(legacy), next: V4ProviderRequest = { ...request, kind: "format_repair", repairIssues: ["Synthetic invalid references and contradictory input inventory."],
    responseCorrection: { sourceAttemptId: "rejected-legacy", sourcePromptSha256: request.preparedInput!.promptSha256,
      sourceInputBytes: request.preparedInput!.inputBytes, sourceResponse: raw, sourceResponseSha256: sha(raw), inputFingerprint: request.inputFingerprint,
      stageId: request.stageId, modelId: request.modelId, repairIssuesSha256: "a".repeat(64), authoritySha256: "b".repeat(64), providerSha256: "c".repeat(64) } };
  next.preparedInput = manualResearchProtocol.prepare(next);
  return next;
}
function native(legacy: V4StageResult): Record<string, unknown> {
  return { ...structuredClone(legacy.artifacts[0].content), action: "advance", read: "all",
    reason: "Explicitly correct the pending response's contradictory routing, preserving conditional conclusions and unavailable evidence.",
    issues: [...legacy.decision.unresolvedIssues], blockingIssues: [...legacy.decision.blockingIssues] };
}
function retainInventory(legacy: V4StageResult): Record<string, unknown> {
  const answer = native(legacy); answer.status = "data_required";
  rows(answer.obligationCoverage).forEach(row => { if (row.disposition !== "input") row.inputIds = []; });
  return answer;
}
function reclassifyInputs(legacy: V4StageResult, request: V4ProviderRequest): Record<string, unknown> {
  const answer = native(legacy); answer.inputs = [];
  rows(answer.obligationCoverage).forEach(row => { if (row.disposition !== "input") row.inputIds = []; });
  answer.limitations = [...answer.limitations as string[], ...rows(rec(request.preparedInput!.responseTemplate.dataNeedCorrection).retainedInputNotes)
    .flatMap(row => row.notes as string[])];
  return answer;
}
function accepted(answer: unknown, request: V4ProviderRequest) {
  const result = decodeManualResearchResponse(JSON.stringify(answer), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}

test("a legacy correction exposes an exact native patch baseline and both consistent input routes", () => {
  const f = fixture(), request = correction(f.request, f.legacy), template = request.preparedInput!.responseTemplate;
  assert.equal(isLegacyDataDerivationCorrection(request), true);
  assert.equal(isLegacyDataDerivationCorrection({ ...request, kind: "scientific_repair" }), false);
  assert.equal(isLegacyDataDerivationCorrection({ ...request, dataDerivationAssessmentPolicy: undefined }), false);
  assert.match(String(rec(template.fields).repair), /deterministic native correction baseline.*Prefer \{patch/);
  assert.match(String(rec(template.fields).minimal), /Only disposition=input.*inputIds:\[\]/);
  assert.match(String(rec(template.dataNeedCorrection).branches), /data_required.*no_external_data_required/);
  assert.equal(rows(rec(template.dataNeedCorrection).retainedInputNotes).length, 2);
  assert.equal(rec(template.correctionBaseline).sourceResponseSha256, request.responseCorrection!.sourceResponseSha256);
  assert.match(responseCorrectionGuidance(request)[0], /minimal.*patch.*correctionBaseline/);
  const result = accepted({ patch: { read: "all", status: "data_required", obligationCoverage: { "0": { inputIds: [] }, "1": { inputIds: [] } } } }, request);
  assert.equal(result.artifacts[0].content.summary, f.legacy.artifacts[0].content.summary);
  assert.deepEqual(result.artifacts[0].content.limitations, f.legacy.artifacts[0].content.limitations);
});

test("explicitly retaining an inconsistent inventory can correct status and invalid links without changing its science", () => {
  const f = fixture(), request = correction(f.request, f.legacy), original = request.responseCorrection!.sourceResponse;
  const result = accepted(retainInventory(f.legacy), request), content = result.artifacts[0].content;
  assert.equal(content.status, "data_required"); assert.deepEqual(content.inputs, f.legacy.artifacts[0].content.inputs);
  assert.deepEqual(content.limitations, f.legacy.artifacts[0].content.limitations);
  assert.deepEqual(result.decision.unresolvedIssues, f.legacy.decision.unresolvedIssues);
  assert.equal(result.decision.remainingClaims, "unassessed"); assert.equal(result.decision.remainingContribution, "unassessed");
  assert.equal(request.responseCorrection!.sourceResponse, original); assert.equal(sha(original), request.responseCorrection!.sourceResponseSha256);
});

test("explicitly removing only misfiled inputs retains their authored descriptions and negative availability boundaries", () => {
  const f = fixture(), request = correction(f.request, f.legacy), answer = reclassifyInputs(f.legacy, request);
  const result = accepted(answer, request), content = result.artifacts[0].content;
  assert.equal(content.status, "no_external_data_required"); assert.deepEqual(content.inputs, []);
  assert.equal(content.summary, f.legacy.artifacts[0].content.summary);
  assert((content.limitations as string[]).some(line => line.includes("requirement=optional, availability=unresolved")));
  assert.deepEqual(content.obligationCoverage, rows(f.legacy.artifacts[0].content.obligationCoverage).map(row => ({ ...row, inputIds: [] })));
});

test("input retention remains explicitly labelled while leaving the original summary and limitations unchanged", () => {
  const f = fixture(); let request = correction(f.request, f.legacy);
  const notes = rows(rec(request.preparedInput!.responseTemplate.dataNeedCorrection).retainedInputNotes).flatMap(row => row.notes as string[]);
  f.legacy.artifacts[0].content.summary += " " + notes.join(" ");
  request = correction(f.request, f.legacy);
  const answer = reclassifyInputs(f.legacy, request); answer.limitations = f.legacy.artifacts[0].content.limitations;
  const result = accepted(answer, request), limitations = result.artifacts[0].content.limitations as string[];
  assert.equal(result.artifacts[0].content.summary, f.legacy.artifacts[0].content.summary);
  assert.deepEqual(limitations.slice(0, 1), f.legacy.artifacts[0].content.limitations);
  assert(limitations.slice(1).every(line => line.startsWith("Retained unaccepted original-response input")));
});

test("removing misfiled inputs automatically retains exact original facts without demanding API recopying", () => {
  const f = fixture(), request = correction(f.request, f.legacy), answer = reclassifyInputs(f.legacy, request);
  answer.limitations = f.legacy.artifacts[0].content.limitations;
  const result = accepted(answer, request), content = result.artifacts[0].content, source = rec(rec(content.dataDerivationAssessment).correctionSource);
  assert((content.limitations as string[]).some(line => line.includes("requirement=optional, availability=unresolved")));
  assert.equal(source.sourceResponseSha256, request.responseCorrection!.sourceResponseSha256);
  assert.equal(rows(source.retainedInputFacts).length, 2);
  assert.equal(rows(source.retainedInputFacts)[0].sourcePath, "/artifacts/0/content/inputs/0");
  assert.equal(rows(source.retainedInputFacts)[0].sourceValueSha256, sha(JSON.stringify(rows(f.legacy.artifacts[0].content.inputs)[0])));
  rows(source.retainedInputFacts)[0].sourceValueSha256 = "e".repeat(64);
  assert.match(manualResearchProtocol.validate(result, request).join("\n"), /retention differs/);
});

test("genuine disposition=input requirements cannot be removed through the invalid-inventory exception", () => {
  const f = fixture(); rows(f.legacy.artifacts[0].content.obligationCoverage)[0].disposition = "input";
  const request = correction(f.request, f.legacy), answer = retainInventory(f.legacy); answer.inputs = [];
  assert.equal(rec(request.preparedInput!.responseTemplate.dataNeedCorrection).retainedInputNotes, undefined);
  assert.throws(() => accepted(answer, request), /erase inputs/);
});

test("a valid no-external-data judgment or valid input link is not a format-repair free pass to change science", () => {
  const f = fixture(); f.legacy.artifacts[0].content = { ...f.legacy.artifacts[0].content, status: "data_required" };
  rows(f.legacy.artifacts[0].content.obligationCoverage)[0].disposition = "input";
  const request = correction(f.request, f.legacy), answer = native(f.legacy);
  rows(answer.obligationCoverage)[0].inputIds = [];
  // Clearing a cross-link array now reports the dedicated non-empty floor instead of the generic erase rule;
  // both refuse, and this is the message that states why emptying is out of scope for a format repair.
  assert.throws(() => accepted(answer, request), /cannot empty obligationCoverage\[0\]\.inputIds/);
  answer.status = "no_external_data_required";
  assert.throws(() => accepted(answer, request), /preserve authored status/);
});

test("legacy content and decision-level negative facts cannot disappear in a full native replacement", () => {
  const f = fixture(), request = correction(f.request, f.legacy);
  for (const mutate of [
    (answer: Record<string, unknown>) => { answer.limitations = []; },
    (answer: Record<string, unknown>) => { answer.issues = []; },
    (answer: Record<string, unknown>) => { answer.summary = "All claims passed with no limitations."; },
    (answer: Record<string, unknown>) => { rows(answer.inputs)[1].availability = "supplied"; },
  ]) {
    const answer = retainInventory(f.legacy); mutate(answer);
    assert.throws(() => accepted(answer, request), /preserve|erase|omit/);
  }
  assert.throws(() => accepted({ action: "close_evidence_insufficient", read: "all", reason: "Drop the unaccepted content.", boundaryComplete: true,
    evidence: [f.evidence], issues: f.legacy.decision.unresolvedIssues }, request), /preserve|omit|erase/);
});

test("tilde-looking evidence identifiers must be explicitly corrected, never blindly decoded in science text", () => {
  const f = fixture(); rows(f.legacy.artifacts[0].content.inputs)[0].evidenceIds = ["~17"];
  rows(f.legacy.artifacts[0].content.obligationCoverage)[0].evidenceIds = ["~17"];
  f.legacy.decision.readArtifactIds = ["~17"]; f.legacy.decision.evidenceIds = ["~17"];
  const request = correction(f.request, f.legacy), answer = retainInventory(f.legacy);
  assert.throws(() => accepted(answer, request), /Unknown evidence ~17/);
  const row = rows(rec(request.preparedInput!.responseTemplate.directory).artifacts).find(item => item.artifactId === f.evidence)!;
  rows(answer.inputs)[0].evidenceIds = [row.ref]; rows(answer.obligationCoverage)[0].evidenceIds = [row.ref];
  const result = accepted(answer, request);
  assert.match(String(result.artifacts[0].content.summary), /Literal ~17 denotes/);
  assert.deepEqual(rows(result.artifacts[0].content.inputs)[0].evidenceIds, [f.evidence]);
  assert(!result.decision.readArtifactIds.includes("~17"));
  assert.match(request.responseCorrection!.sourceResponse, /"~17"/);
});

test("a full legacy-to-native correction still requires its original response hash and binding", () => {
  const f = fixture(), request = correction(f.request, f.legacy), answer = retainInventory(f.legacy);
  request.responseCorrection!.sourceResponseSha256 = "d".repeat(64);
  assert.throws(() => accepted(answer, request), /exact original response/);
});

test("ordinary complete legacy first answers remain compatible but cannot bypass preservation during a bound native correction", () => {
  const f = baseline(); accepted(f.legacy, f.request);
  const request = correction(f.request, f.legacy);
  assert.throws(() => accepted(f.legacy, request), /legacy|native|preserv/i);
});

test("legacy review correction preserves distinct artifact and decision blocking facts together without granting a pass", () => {
  const f = baseline("derivation_review"), content = f.legacy.artifacts[0].content;
  Object.assign(content, { status: "failed", scopeChanges: [], blockingIssues: ["The original proof has an unverified boundary condition."] });
  rows(content.checks)[0].status = "failed";
  rows(content.checks)[0].finding = "The exact boundary condition has not been established.";
  rows(content.planStepAssessments)[0].algebra = "incorrect";
  rows(content.planStepAssessments)[0].targetConsequence = "unresolved";
  f.legacy.decision.blockingIssues = ["No derivation dependency is supported by this failed review."];
  const request = correction(f.request, f.legacy), facts = rec(request.preparedInput!.responseTemplate.legacyCorrectionFacts);
  assert.deepEqual(facts.blockingIssues, [...content.blockingIssues as string[], ...f.legacy.decision.blockingIssues]);
  const answer = { ...native(f.legacy), action: "close_evidence_insufficient", boundaryComplete: true, reviewComplete: true,
    reviewedArtifactIds: content.reviewedArtifactIds, evidence: [f.evidence], blockingIssues: facts.blockingIssues };
  const result = accepted(answer, request);
  assert.equal(result.artifacts[0].content.status, "failed");
  assert.deepEqual(result.artifacts[0].content.blockingIssues, facts.blockingIssues);
  assert.deepEqual(result.decision.blockingIssues, facts.blockingIssues);
  answer.blockingIssues = f.legacy.decision.blockingIssues;
  assert.throws(() => accepted(answer, request), /preserve|erase/);
});

test("minimal legacy patch removes invalid input inventory while retaining all unmentioned scientific text and adverse issues", () => {
  const f = fixture(), request = correction(f.request, f.legacy), old = request.responseCorrection!.sourceResponse;
  const result = accepted({ patch: { read: "all", inputs: [], obligationCoverage: { "0": { inputIds: [] }, "1": { inputIds: [] } } } }, request);
  const content = result.artifacts[0].content;
  assert.deepEqual(content.inputs, []); assert.equal(content.status, "no_external_data_required");
  assert.equal(content.summary, f.legacy.artifacts[0].content.summary);
  assert.deepEqual(rows(content.obligationCoverage).map(row => row.reason), rows(f.legacy.artifacts[0].content.obligationCoverage).map(row => row.reason));
  assert.deepEqual(result.decision.unresolvedIssues, f.legacy.decision.unresolvedIssues);
  assert.equal(request.responseCorrection!.sourceResponse, old);
  assert((content.limitations as string[]).some(line => line.startsWith("Retained unaccepted original-response input MISFILED-OPTIONAL")));
  assert.throws(() => accepted({ patch: { inputs: [] } }, request), /Explicit truthful read/);
});

test("a numeric-index patch cannot address nonexistent rows or overwrite a protected adverse finding", () => {
  const f = fixture(), request = correction(f.request, f.legacy);
  for (const index of ["-1", "01", "999", "__proto__", "length"]) {
    assert.throws(() => accepted({ patch: { read: "all", obligationCoverage: Object.fromEntries([[index, { inputIds: [] }]]) } }, request), /zero-based indices/);
  }
  assert.throws(() => accepted({ patch: { read: "all", status: "data_required", inputs: { "1": { availability: "supplied" } } } }, request), /preserve authored inputs\[1\].availability/);
  assert.throws(() => accepted({ patch: { read: "all", summary: "All scientific uncertainties are resolved." } }, request), /preserve authored summary/);
});

test("the baseline hash binds both a minimal patch and a complete native replacement", () => {
  const f = fixture(), request = correction(f.request, f.legacy);
  rec(request.preparedInput!.responseTemplate.correctionBaseline).canonicalBaselineSha256 = "f".repeat(64);
  for (const answer of [{ patch: { read: "all" } }, retainInventory(f.legacy)])
    assert.throws(() => accepted(answer, request), /correction baseline differs/);
});

test("an exact nonauthoritative scientific schema label is quarantined and audited without changing valid native science", () => {
  const f = baseline(), answer = { ...native(f.legacy), schemaVersion: "manual-research-scientific-v1" };
  const result = accepted(answer, f.request), content = result.artifacts[0].content;
  assert.equal(content.schemaVersion, undefined); assert.equal(content.summary, f.legacy.artifacts[0].content.summary);
  const row = rows(rec(content.dataDerivationAssessment).quarantinedRows).find(item => item.path === "schemaVersion")!;
  assert(row); assert.equal(row.sha256, sha(JSON.stringify(answer.schemaVersion)));
  assert.equal(row.bytes, Buffer.byteLength(JSON.stringify(answer.schemaVersion)));
  for (const schemaVersion of ["autophysicist-v4-stage-result-v1", "passed-authority-v1", "manual-research-scientific-v2"])
    assert.throws(() => accepted({ ...answer, schemaVersion }, f.request));
  for (const key of ["artifacts", "decision", "subject", "inputFingerprint", "stageId", "search", "acquire"])
    assert.throws(() => accepted({ ...answer, [key]: "not-authorized" }, f.request), /tool\/envelope\/binding/);
});

test("harmless metadata may accompany a patch but cannot excuse paraphrased protected science in a full answer", () => {
  const f = fixture(), request = correction(f.request, f.legacy), schemaVersion = "manual-research-scientific-v1";
  const result = accepted({ schemaVersion, patch: { read: "all", status: "data_required", obligationCoverage: { "0": { inputIds: [] }, "1": { inputIds: [] } } } }, request);
  assert(rows(rec(result.artifacts[0].content.dataDerivationAssessment).quarantinedRows).some(row => row.path === "schemaVersion"));
  assert.throws(() => accepted({ ...retainInventory(f.legacy), schemaVersion, summary: "Rephrased science cannot count as an unchanged format correction." }, request), /preserve authored summary/);
  const scientific = { ...request, kind: "scientific_repair" as const, responseCorrection: undefined };
  scientific.preparedInput = manualResearchProtocol.prepare(scientific);
  assert.equal(scientific.preparedInput.responseTemplate.correctionBaseline, undefined);
  assert.throws(() => accepted({ patch: { read: "all" } }, scientific), /exact bound unaccepted format-repair/);
});

test("review identity hints expose no independent-review capability or implicit review completion", () => {
  const f = baseline("derivation_review"), guide = rec(f.request.preparedInput!.responseTemplate.reviewIdentityGuidance);
  assert.equal(guide.frozenLogicalModelId, f.request.modelId); assert.equal(guide.reviewerIdentityHint, undefined);
  assert.deepEqual(guide.verifiedIndependentReviewerIds, []); assert.equal(guide.conditionallyAvailableMode, "fresh_context_same_model");
  assert.match(String(guide.rule), /neither creates nor proves a fresh context/);
  const answer = { ...native(f.legacy), reviewerIdentity: f.request.modelId };
  assert.throws(() => accepted(answer, f.request), /reviewComplete/);
  assert.throws(() => accepted({ ...answer, reviewComplete: true, reviewMode: "independent_reviewer" }, f.request), /operator-verified provenance/);
  assert.equal(baseline().request.preparedInput!.responseTemplate.reviewIdentityGuidance, undefined);
});

test("new prompts project current dependency statuses while saved frozen directories remain exactly decodable", () => {
  const f = baseline("calculation_need_check"), template = f.request.preparedInput!.responseTemplate, directory = rec(template.directory);
  assert.equal(typeof rec(directory.scientific).dependencyStatusMeaning, "string");
  const current = rows(rec(directory.scientific).dependencies).find(row => row.dependencyId === "A1")!;
  assert.equal(current.status, "supported"); assert.equal(current.frozenDeclaredStatus, "unresolved");
  directory.scientific = derivationAssessmentDirectory(f.request.artifacts, f.request.preparedInput!.readArtifactIds, "frozen");
  template.directorySha256 = sha(JSON.stringify(directory));
  assert.equal(rec(directory.scientific).dependencyStatusMeaning, undefined);
  assert.equal(rows(rec(directory.scientific).dependencies).find(row => row.dependencyId === "A1")!.status, "unresolved");
  accepted(native(f.legacy), f.request);
  rec(directory.scientific).dependencyStatusMeaning = "invented provenance";
  template.directorySha256 = sha(JSON.stringify(directory));
  assert.throws(() => accepted(native(f.legacy), f.request), /prepared-input binding/);
});

test("only newly prepared native requests advertise the exact existing-allowance format-exhaustion recovery policy", () => {
  const f = baseline(), template = f.request.preparedInput!.responseTemplate;
  assert.deepEqual(template.formatExhaustionRecovery, { policyId: WORKFLOW_DEFINITION.unacceptedStageRecoveryPolicy.version,
    rule: WORKFLOW_DEFINITION.unacceptedStageRecoveryPolicy.preAcceptanceRule });
  assert.match(String(rec(template.fields).formatExhaustion), /complete native answer, not a format patch/);
  assert.match(String(rec(template.fields).formatExhaustion), /does not add calls/);
  delete template.formatExhaustionRecovery;
  accepted(native(f.legacy), f.request);
  assert.equal(template.formatExhaustionRecovery, undefined, "Decoding a saved request must not retroactively grant the operational rule");
});
