/** Synthetic control tests only: no provider dispatch or scientific execution. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { manualResearchProtocol, admittedExecutionArtifacts } from "../src/v4/manualResearchProtocol.js";
import { PROGRAM_AMENDMENT_BINDING } from "../src/v4/programAmendmentPolicy.js";
import { PROGRAM_AMENDMENT_REPAIR_REQUEST, PROGRAM_AMENDMENT_REVISION, programAmendmentPhase,
  parseProgramAmendmentResponse, pendingProgramAmendmentReviewArtifacts, validateProgramAmendmentFinalAssessment,
  programAmendmentVersionArtifacts } from "../src/v4/programAmendment.js";
import { PROGRAM_AMENDMENT_INITIAL_KIND, PROGRAM_AMENDMENT_CANDIDATE_KIND, PROGRAM_AMENDMENT_VERSION_KIND,
  currentProgramAmendment, matchingProgramAmendmentReceipt, programArtifactHash, programRecord as rec } from "../src/v4/programAmendmentBindings.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { CONTEXT_RECOVERY_BINDING } from "../src/v4/contextRecoveryPolicy.js";
import { CONTEXT_READING_KIND, CONTEXT_READING_VERSION, recoverContextInput, materializeContextReading } from "../src/v4/contextEvidenceReading.js";
import { evidenceTextRepresentation } from "../src/v4/evidenceTextRepresentation.js";
import { encodeResearchPromptSections } from "../src/v4/losslessPromptSections.js";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import { researchArtifact, projectResearchScope } from "../src/v4/scientificScope.js";
import { researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest,
  providedResearchTestResult } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

function prepared(stageId: string, artifacts: V4Artifact[]): V4ProviderRequest {
  const request = { ...researchFixtureRequest(stageId, artifacts), programAmendmentPolicy: PROGRAM_AMENDMENT_BINDING,
    manualProvider: fixedManualProvider("test-only-author"),
    remainingReadingBudget: { requests: 6, artifactAccess: 2, scientificRepairs: 2 } };
  return { ...request, preparedInput: manualResearchProtocol.prepare(request) };
}
function fixture(stageId = "computation_review"): V4ProviderRequest {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf(stageId))) {
    if (stage === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    for (const artifact of result.artifacts) artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stage));
  }
  if (stageId === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
  return prepared(stageId, artifacts);
}
function adverse(request: V4ProviderRequest): V4StageResult {
  const result = providedResearchTestResult(request), content = result.artifacts[0].content;
  result.disposition = "close_evidence_insufficient"; result.decision.remainingClaims = "insufficient"; result.decision.remainingContribution = "insufficient";
  result.decision.reviewStatus = "complete"; result.decision.unresolvedIssues = ["Synthetic implementation defect."];
  content.status = "failed"; content.scopeChanges = [];
  if (request.stageId === "computation_review") {
    content.checks = [{ id: "check-local", subjectId: "O1", status: "failed", method: "Synthetic exact control.", finding: "Synthetic local defect.",
      evidenceIds: [researchArtifact(request.artifacts, "program_data_preparation")!.id] }];
    (content.outputAssessments as Array<Record<string, unknown>>)[0].status = "invalid";
  } else (content.outputAssessments as Array<Record<string, unknown>>)[0].status = "invalid";
  return result;
}
function initial(request: V4ProviderRequest): V4ProviderRequest {
  const body = { schemaVersion: PROGRAM_AMENDMENT_REPAIR_REQUEST, inputFingerprint: request.inputFingerprint,
    failedCheckIds: [request.stageId === "program_execution" ? "O1" : "check-local"], repairReason: "Correct a local implementation defect and rerun the unchanged exact control.", assessment: adverse(request) };
  const parsed = parseProgramAmendmentResponse(JSON.stringify(body), request, raw => {
    const result = JSON.parse(raw) as V4StageResult;
    assert.deepEqual(manualResearchProtocol.validate(result, request), []); return result;
  })!;
  return prepared(request.stageId, [...request.artifacts, researchFixtureArtifact(parsed.kind, parsed.content, request.stageId)]);
}
function revisionBody(request: V4ProviderRequest): Record<string, unknown> {
  const original = request.artifacts.find(artifact => artifact.kind === "program_data_preparation")!;
  const assessment = request.artifacts.find(artifact => artifact.kind === PROGRAM_AMENDMENT_INITIAL_KIND)!;
  const content = structuredClone(original.content), files = rec(content.programPackage).files as Array<{ path: string; content: string }>;
  files[0].content += "# Synthetic revised implementation fixture; never executed by these tests.\n";
  return { schemaVersion: PROGRAM_AMENDMENT_REVISION, inputFingerprint: request.inputFingerprint,
    originalArtifactId: original.id, originalSha256: original.sha256, assessmentArtifactId: assessment.id, assessmentSha256: assessment.sha256,
    unchangedTargetAndStandards: true, changes: [{ checkId: request.stageId === "program_execution" ? "O1" : "check-local", filePaths: [files[0].path],
      description: "Bounded synthetic implementation revision.", verificationMethod: "Rerun unchanged exact synthetic control." }], content };
}
function revised(request: V4ProviderRequest): V4ProviderRequest {
  const parsed = parseProgramAmendmentResponse(JSON.stringify(revisionBody(request)), request, () => { throw new Error("Author is not a reviewer"); })!;
  return { ...request, artifacts: [...request.artifacts, researchFixtureArtifact(parsed.kind, parsed.content, request.stageId)] };
}
function executed(request: V4ProviderRequest): V4ProviderRequest {
  const candidate = request.artifacts.find(artifact => artifact.kind === PROGRAM_AMENDMENT_CANDIDATE_KIND)!;
  const original = request.artifacts.find(artifact => artifact.kind === "program_data_preparation")!;
  const pkg = rec(rec(candidate.content.content).programPackage), old = researchFixtureReceipt(request.artifacts);
  const body = structuredClone(rec(old.content.record)); delete body.receiptSha256;
  Object.assign(body, { runId: "amendment-fixture", stageId: request.stageId, packageArtifactId: candidate.id, packageArtifactSha256: candidate.sha256,
    packageSha256: executionHash(executionCanonical(pkg)), programAmendment: { basePackageArtifactId: original.id, basePackageArtifactSha256: original.sha256 },
    codeFiles: (pkg.files as Array<{ path: string; content: string }>).map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: executionHash(file.content) })) });
  const receipt = researchFixtureArtifact("external_evidence", { ...old.content, record: { ...body, receiptSha256: executionHash(executionCanonical(body)) } }, request.stageId, "external:amendment-receipt");
  receipt.author = "local_mechanical";
  return prepared(request.stageId, [...request.artifacts, receipt]);
}
function finalResult(request: V4ProviderRequest): V4StageResult {
  const receipt = matchingProgramAmendmentReceipt(request)!;
  const result = JSON.parse(JSON.stringify(providedResearchTestResult(request)).replaceAll("external:receipt", receipt.id)) as V4StageResult;
  const content = result.artifacts[0].content;
  if (request.stageId === "computation_review") {
    content.reviewedArtifactIds = request.preparedInput!.readArtifactIds;
    (content.checks as Array<Record<string, unknown>>)[0].id = "check-local";
    scopeCheck(result, request);
  }
  return result;
}
function scopeCheck(result: V4StageResult, request: V4ProviderRequest): void {
  const candidate = request.artifacts.find(artifact => artifact.kind === PROGRAM_AMENDMENT_CANDIDATE_KIND)!;
  (result.artifacts[0].content.checks as Array<Record<string, unknown>>).push({ id: "program-amendment-frozen-scope", subjectId: candidate.id,
    status: "passed", method: "Independent synthetic comparison of full original/revised code and fixed declarations.",
    finding: "The synthetic candidate preserves the declared toy method; no real science assertion.",
    evidenceIds: [String(candidate.content.originalArtifactId), String(candidate.content.assessmentArtifactId), candidate.id, "external:amendment-receipt"] });
}
function accepted(request: V4ProviderRequest): V4Artifact[] {
  const result = finalResult(request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  validateProgramAmendmentFinalAssessment(result, request);
  return [...request.artifacts, ...result.artifacts.map(artifact => researchFixtureArtifact(artifact.kind, artifact.content, request.stageId)),
    ...programAmendmentVersionArtifacts(result, request)];
}

test("same-stage CR amendment preserves original/failed history, requires new execution and binds one reviewed downstream version", () => {
  const original = fixture(), oldBytes = JSON.stringify(original.artifacts), author = initial(original);
  assert.equal(programAmendmentPhase(original), "initial_assessment"); assert.equal(programAmendmentPhase(author), "author_revision");
  assert.equal(projectResearchScope(author.artifacts).dependencyStatuses.X1, "unresolved");
  const candidate = revised(author);
  assert.equal(programAmendmentPhase(candidate), "awaiting_execution"); assert(currentProgramAmendment(candidate)?.needsExecution);
  assert.equal(researchArtifact(candidate.artifacts, "program_data_preparation")!.id, researchArtifact(original.artifacts, "program_data_preparation")!.id);
  assert.throws(() => manualResearchProtocol.prepare(candidate), /awaits the actual new candidate execution/);
  const final = executed(candidate); assert.equal(programAmendmentPhase(final), "final_assessment");
  assert.equal(currentProgramAmendment(final)?.needsExecution, false);
  assert(admittedExecutionArtifacts(final.artifacts).some(artifact => artifact.id === "external:amendment-receipt"));
  const all = accepted(final), effective = researchArtifact(all, "program_data_preparation")!;
  assert.equal(effective.id, `${final.stageId}:${PROGRAM_AMENDMENT_CANDIDATE_KIND}`);
  assert.equal(researchArtifact(all, "program_execution")!.content.receiptArtifactId, "external:amendment-receipt");
  assert.equal(JSON.stringify(all.slice(0, original.artifacts.length)), oldBytes);
  assert.equal(programAmendmentPhase({ ...final, artifacts: all }), null);
  assert.equal(projectResearchScope(all).dependencyStatuses.X1, "supported");
  const next = prepared("evidence_synthesis", all);
  for (const kind of [PROGRAM_AMENDMENT_INITIAL_KIND, PROGRAM_AMENDMENT_CANDIDATE_KIND, PROGRAM_AMENDMENT_VERSION_KIND])
    assert(next.preparedInput!.readArtifactIds.includes(all.find(artifact => artifact.kind === kind)!.id));
  assert.deepEqual(manualResearchProtocol.validate(providedResearchTestResult(next), next), []);
});
test("PE acceptance records only executed version and leaves scientific computation support unresolved until CR", () => {
  const final = executed(revised(initial(fixture("program_execution")))), all = accepted(final);
  assert.equal(projectResearchScope(all).dependencyStatuses.X1, "unresolved");
  assert.equal(all.find(artifact => artifact.kind === PROGRAM_AMENDMENT_VERSION_KIND)!.content.acceptance, "execution_assessed");
  const next = prepared("computation_review", all);
  assert.equal(programAmendmentPhase(next), null, "One task cannot gain a second amendment at the following stage");
  const review = providedResearchTestResult(next); scopeCheck(review, next);
  assert.deepEqual(manualResearchProtocol.validate(review, next), []);
});
test("historical task and forward downgrade never gain amendment authority", () => {
  const request = fixture(), historic = { ...request }; delete historic.programAmendmentPolicy;
  assert.equal(programAmendmentPhase(historic), null);
  assert.equal(manualResearchProtocol.prepare(historic).responseTemplate.programAmendmentPolicy, undefined);
  assert.equal(programAmendmentPhase({ ...request, forwardCompletion: {} }), null);
  assert.equal(programAmendmentPhase({ ...request, artifacts: [...request.artifacts, researchFixtureArtifact("workflow_downgrade", {})] }), null);
});
test("opening amendment requires exact failed checks, full failed assessment and both remaining scientific repair calls", () => {
  const request = fixture(), assessment = adverse(request);
  const body = { schemaVersion: PROGRAM_AMENDMENT_REPAIR_REQUEST, inputFingerprint: request.inputFingerprint,
    failedCheckIds: ["invented"], repairReason: "Bounded defect", assessment };
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(body), request, () => assessment), /exact adverse checks/);
  body.failedCheckIds = ["check-local"];
  const lowBudget = { ...request, remainingReadingBudget: { requests: 6, artifactAccess: 0, scientificRepairs: 1 } };
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(body), lowBudget, () => assessment), /allowance/);
  (assessment.artifacts[0].content.checks as Array<Record<string, unknown>>).push({ ...(assessment.artifacts[0].content.checks as Array<Record<string, unknown>>)[0], id: "second-failure" });
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(body), request, () => assessment), /exact adverse checks/, "Cannot select only an easy subset of failed checks");
  (assessment.artifacts[0].content.checks as Array<Record<string, unknown>>).pop();
  assessment.artifacts[0].content.scopeChanges = [{ kind: "dependency", id: "X1", status: "invalid" }];
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(body), request, () => assessment), /complete failed assessment/);
});
for (const field of ["arguments", "requirements", "inputBindings", "outputContracts", "smokeChecks", "entryPoint"]) {
  test(`revision rejects changing frozen ${field} even with rehashed complete wrapper`, () => {
    const request = initial(fixture()), body = revisionBody(request), pkg = rec(rec(body.content).programPackage);
    pkg[field] = field === "entryPoint" ? "other.py" : ["changed"];
    assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(body), request, () => adverse(request)), /only existing source-file contents/);
  });
}
test("revision rejects path changes, missing requested defect responses and unexplained extra file changes", () => {
  const request = initial(fixture()), path = revisionBody(request);
  (rec(rec(path.content).programPackage).files as Array<Record<string, unknown>>)[0].path = "new.py";
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(path), request, () => adverse(request)), /exact original ordered paths/);
  const missing = revisionBody(request); missing.changes = [];
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(missing), request, () => adverse(request)), /every requested defect/);
  const identity = revisionBody(request); identity.originalSha256 = "b".repeat(64);
  assert.throws(() => parseProgramAmendmentResponse(JSON.stringify(identity), request, () => adverse(request)), /binding/);
});
test("final assessment cannot reuse old receipt, skip failed history, or request another review", () => {
  const request = executed(revised(initial(fixture()))), result = finalResult(request);
  result.disposition = "retry_current";
  assert.throws(() => validateProgramAmendmentFinalAssessment(result, request), /another review/);
  result.disposition = "advance"; result.decision.readArtifactIds = result.decision.readArtifactIds.filter(id => id !== "external:amendment-receipt");
  assert.throws(() => validateProgramAmendmentFinalAssessment(result, request), /omitted complete failed history/);
  const incomplete = { ...request, preparedInput: { ...request.preparedInput!, readArtifactIds: request.preparedInput!.readArtifactIds.filter(id => id !== "external:amendment-receipt") } };
  assert.throws(() => pendingProgramAmendmentReviewArtifacts(incomplete), /requires complete/);
  const execution = executed(revised(initial(fixture("program_execution")))), stale = finalResult(execution);
  stale.artifacts[0].content.receiptArtifactId = "external:receipt";
  assert.throws(() => validateProgramAmendmentFinalAssessment(stale, execution), /new candidate receipt/);
});
test("a passing final review must independently record frozen-science preservation and recheck all original defects", () => {
  const request = executed(revised(initial(fixture()))), result = finalResult(request);
  const checks = result.artifacts[0].content.checks as Array<Record<string, unknown>>;
  result.artifacts[0].content.checks = checks.filter(check => check.id !== "program-amendment-frozen-scope");
  assert(manualResearchProtocol.validate(result, request).some(issue => issue.includes("program-amendment-frozen-scope")));
  result.artifacts[0].content.checks = checks.filter(check => check.id !== "check-local");
  assert.throws(() => validateProgramAmendmentFinalAssessment(result, request), /every originally failed check/);
});
test("wrong-stage receipt, wrong base binding, duplicate receipt and forged version fail closed", () => {
  const request = executed(revised(initial(fixture())));
  const wrongStage = structuredClone(request.artifacts), receipt = wrongStage.find(artifact => artifact.id === "external:amendment-receipt")!;
  receipt.stageId = "program_execution";
  assert.throws(() => matchingProgramAmendmentReceipt({ artifacts: wrongStage }), /binding/);
  const wrongBase = structuredClone(request.artifacts), record = rec(wrongBase.find(artifact => artifact.id === receipt.id)!.content.record);
  record.programAmendment = { basePackageArtifactId: "wrong", basePackageArtifactSha256: "a".repeat(64) };
  const receiptBody = { ...record }; delete receiptBody.receiptSha256;
  record.receiptSha256 = executionHash(executionCanonical(receiptBody));
  wrongBase.find(artifact => artifact.id === receipt.id)!.sha256 = programArtifactHash(wrongBase.find(artifact => artifact.id === receipt.id)!.content);
  assert.throws(() => matchingProgramAmendmentReceipt({ artifacts: wrongBase }), /binding/);
  assert.throws(() => matchingProgramAmendmentReceipt({ artifacts: [...request.artifacts, { ...request.artifacts.find(artifact => artifact.id === receipt.id)!, id: "external:duplicate" }] }), /multiple amendment executions/);
  const all = accepted(request), binding = all.find(artifact => artifact.kind === PROGRAM_AMENDMENT_VERSION_KIND)!;
  binding.content.receiptId = "external:receipt"; binding.sha256 = programArtifactHash(binding.content);
  assert.throws(() => researchArtifact(all, "program_data_preparation"), /version binding/);
});
test("failed final review creates no replacement authority and no new attempt at another stage", () => {
  const request = executed(revised(initial(fixture()))), result = adverse(request);
  result.artifacts[0].content.reviewedArtifactIds = request.preparedInput!.readArtifactIds;
  assert.deepEqual(programAmendmentVersionArtifacts(result, request), []);
  assert.equal(researchArtifact(request.artifacts, "program_data_preparation")!.kind, "program_data_preparation");
  assert.equal(programAmendmentPhase({ ...request, stageId: "evidence_synthesis" }), null);
});

test("old same-stage reading note cannot cover an identical output from the new candidate receipt", () => {
  let request = executed(revised(initial(fixture())));
  const text = Array.from({ length: 1900 }, (_, index) => executionHash(`Synthetic immutable reading unit ${index}`)).join("\n");
  for (const artifact of request.artifacts.filter(artifact => ["external:receipt", "external:amendment-receipt"].includes(artifact.id))) {
    const record = rec(artifact.content.record), output = (record.outputs as Array<Record<string, unknown>>)[0];
    Object.assign(output, { text, contentBase64: Buffer.from(text).toString("base64"), sha256: executionHash(text), bytes: Buffer.byteLength(text) });
    const body = { ...record }; delete body.receiptSha256; record.receiptSha256 = executionHash(executionCanonical(body)); artifact.sha256 = programArtifactHash(artifact.content);
  }
  // Build a real old-receipt reading record using the public materializer, then
  // introduce the new version with the same output ID and exactly equal bytes.
  const oldOnly = { ...request, artifacts: request.artifacts.filter(artifact => artifact.id !== "external:amendment-receipt"),
    contextRecoveryPolicy: CONTEXT_RECOVERY_BINDING, contextRecoveryLimit: { stageId: request.stageId, inputBytes: 200000, attemptId: "synthetic-rejection", receiptSha256: "a".repeat(64) },
    remainingReadingBudget: { requests: 6, artifactAccess: 2, scientificRepairs: 2 } };
  const packet = (value: V4ProviderRequest) => {
    const selected = value.artifacts.map(evidenceTextRepresentation), fields = { readArtifactIds: selected.map(artifact => artifact.id), sourceReceipts: [], responseTemplate: { normalStage: value.stageId } };
    return recoverContextInput(value, encodeResearchPromptSections({ AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS: selected,
      READ_MANIFEST: selected.map(artifact => ({ id: artifact.id, representation: "complete_json" })), OMITTED_IDENTITIES_NOT_READ: [], RESPONSE_STRUCTURE: fields.responseTemplate }), fields);
  };
  const oldReceipt = oldOnly.artifacts.find(artifact => artifact.id === "external:receipt")!;
  const units = [{ unitId: executionHash(JSON.stringify([oldReceipt.id, oldReceipt.sha256, "O1", executionHash(text)])),
    artifactId: oldReceipt.id, artifactSha256: oldReceipt.sha256, outputId: "O1", sha256: executionHash(text), bytes: Buffer.byteLength(text) }];
  const template = { templateKind: CONTEXT_READING_VERSION, batchId: executionHash(JSON.stringify(units)), mode: "fresh_context_same_model", units };
  const saved = { ...oldOnly, preparedInput: { responseTemplate: template, prompt: "Synthetic exact old-output reading packet.",
    promptSha256: executionHash("Synthetic exact old-output reading packet.") } as unknown as V4PreparedInput };
  const note = materializeContextReading(JSON.stringify({ schemaVersion: CONTEXT_READING_VERSION, batchId: template.batchId,
    inputFingerprint: oldOnly.inputFingerprint, mode: template.mode,
    notes: units.map(unit => ({ unitId: unit.unitId, status: "read", findings: "Synthetic exact old bytes read.", limitations: ["Old execution only."], excerpts: [{ start: 0, end: 48, text: text.slice(0, 48) }] })) }), saved)!;
  request = { ...oldOnly, attemptId: "synthetic-next-reading", artifacts: [...request.artifacts, researchFixtureArtifact(CONTEXT_READING_KIND, note.content, request.stageId, note.id)] };
  const next = packet(request);
  assert.equal(next.fields.responseTemplate.templateKind, CONTEXT_READING_VERSION, "An old note cannot authorize the final new-output assessment");
  const freshUnits = next.fields.responseTemplate.units as Array<{ unitId: string; artifactId: string }>;
  assert(freshUnits.some(unit => unit.artifactId === "external:amendment-receipt"));
  assert(freshUnits.every(unit => !units.some(old => old.unitId === unit.unitId)), "Receipt identity and full artifact hash distinguish even equal output bytes");
});
