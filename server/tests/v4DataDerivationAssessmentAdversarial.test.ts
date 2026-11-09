/** Adversarial offline adapter checks. No provider, disk research state or scientific execution. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { V4_STAGE_IDS } from "../src/v4/contract.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_STAGES, decodeDataDerivationAssessment, nativeDataDerivationRequest } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { DERIVATION_INITIAL_REVIEW_KIND, DERIVATION_REVISION_KIND, DERIVATION_REPAIR_REQUEST, derivationWindowPhase, parseDerivationWindowResponse, validateDerivationFinalReview } from "../src/v4/derivationAcceptanceWindow.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { researchFixtureInitialArtifacts, researchFixtureRequest, providedResearchTestResult, researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const rec = (v: unknown) => v as Record<string, unknown>;
function fixture(stageId = "derivation_plan") {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of V4_STAGE_IDS.slice(V4_STAGE_IDS.indexOf("idea_generation"), V4_STAGE_IDS.indexOf(stageId))) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    for (const a of result.artifacts) artifacts.push(researchFixtureArtifact(a.kind, a.content, stage));
  }
  const request = researchFixtureRequest(stageId, artifacts);
  request.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING };
  request.manualProvider = fixedManualProvider(request.modelId);
  request.preparedInput = manualResearchProtocol.prepare(request);
  const result = providedResearchTestResult(request);
  const body: Record<string, unknown> = { action: result.disposition, read: "all", reason: "Synthetic complete adapter assessment.", ...result.artifacts[0].content,
    ...(stageId === "derivation_review" ? { reviewComplete: true, reviewedArtifactIds: "all_required" } : {}) };
  return { request, body };
}
function decode(body: unknown, request: V4ProviderRequest) {
  return decodeManualResearchResponse(JSON.stringify(body), request);
}
function accepted(body: unknown, request: V4ProviderRequest) {
  const result = decode(body, request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
function repair(request: V4ProviderRequest, original: Record<string, unknown>): V4ProviderRequest {
  const raw = JSON.stringify(original), next: V4ProviderRequest = { ...request, kind: "format_repair",
    responseCorrection: { sourceAttemptId: "rejected-native", sourcePromptSha256: request.preparedInput!.promptSha256,
      sourceInputBytes: request.preparedInput!.inputBytes, sourceResponseSha256: sha(raw), sourceResponse: raw,
      inputFingerprint: request.inputFingerprint, stageId: request.stageId, modelId: request.modelId,
      repairIssuesSha256: "a".repeat(64), authoritySha256: "b".repeat(64), providerSha256: "c".repeat(64) } };
  return next;
}
function suppliedDataFixture(stageId: "data_auto_acquisition" | "data_intake_validation") {
  const { request, body } = fixture(stageId);
  const replace = (kind: string, content: Record<string, unknown>) => {
    const index = request.artifacts.findIndex(a => a.kind === kind), prior = request.artifacts[index]; assert(prior);
    request.artifacts[index] = researchFixtureArtifact(kind, content, prior.stageId, prior.id);
  };
  const need = request.artifacts.find(a => a.kind === "data_need_check")!;
  replace("data_need_check", { ...need.content, status: "data_required", inputs: [{ id: "DATA-EXISTING", obligationIds: ["R1"], purpose: "comparison",
    description: "Previously supplied synthetic comparator.", requirement: "optional", availability: "supplied", evidenceIds: ["external:method"] }],
    obligationCoverage: (need.content.obligationCoverage as Record<string, unknown>[]).map(row => row.obligationId === "R1"
      ? { ...row, disposition: "input", inputIds: ["DATA-EXISTING"], evidenceIds: ["external:method"] } : row) });
  const contract = request.artifacts.find(a => a.kind === "data_contract")!;
  replace("data_contract", { ...contract.content, requirements: [{ dataNeedId: "DATA-EXISTING", sourceIdentity: "synthetic-method-v1", requiredAccess: "full_text",
    quantities: ["The disclosed symbolic comparison."], unitsAndNormalization: "Dimensionless synthetic scalars.", uncertaintyRequirement: "No empirical uncertainty claimed.",
    domainCoverage: "Only the exact synthetic relation.", independenceRequirement: "Not an empirical holdout.", disjointFromDataNeedIds: [],
    acceptanceChecks: ["Inspect the actual supplied comparison text."], fallbackBoundary: "Withdraw this optional comparison if unavailable." }] });
  const acquisitions = [{ dataNeedId: "DATA-EXISTING", status: "supplied", evidenceArtifactIds: ["external:method"], sourceIdentity: "synthetic-method-v1", accessLevel: "full_text", reason: "Existing supplied text, not a new download." }];
  if (stageId === "data_auto_acquisition") body.acquisitions = acquisitions;
  else {
    replace("data_auto_acquisition", { ...request.artifacts.find(a => a.kind === "data_auto_acquisition")!.content, acquisitions });
    body.validations = [{ dataNeedId: "DATA-EXISTING", status: "usable", evidenceArtifactIds: ["external:method"],
      checks: [{ id: "CHECK-TEXT", subjectId: "DATA-EXISTING", status: "passed", method: "Read the actual synthetic text.", finding: "The exact relation is disclosed.", evidenceIds: ["external:method"] }],
      unitsAndNormalization: "Dimensionless synthetic scalars.", uncertaintyAssessment: "No empirical uncertainty claimed.", independenceAssessment: "Not an empirical holdout.",
      independenceStatus: "not_applicable", usableSelectors: ["/text"], reason: "Only the actually supplied comparison is usable." }];
  }
  request.preparedInput = manualResearchProtocol.prepare(request);
  return { request, body };
}

for (const stage of DATA_DERIVATION_ASSESSMENT_STAGES) test(`native ${stage} preserves a complete canonical synthetic answer`, () => {
  const { request, body } = fixture(stage), before = JSON.stringify([request.artifacts, body]);
  const result = accepted(body, request), content = { ...result.artifacts[0].content }; delete content.dataDerivationAssessment;
  const expected = { ...body }; for (const k of ["action", "read", "reason", "reviewComplete"]) delete expected[k];
  if (stage === "derivation_review") expected.reviewedArtifactIds = request.preparedInput!.responseTemplate.requiredReviewArtifactIds;
  assert.deepEqual(content, expected); assert.equal(JSON.stringify([request.artifacts, body]), before);
});

test("single object plan step preserves every authored field while assigning its omitted administrative id", () => {
  const { request, body } = fixture(), step = structuredClone((body.steps as Record<string, unknown>[])[0]);
  delete step.id; body.steps = step;
  const content = accepted(body, request).artifacts[0].content;
  assert.deepEqual({ ...(content.steps as Record<string, unknown>[])[0], id: undefined }, { ...step, id: undefined });
  assert.equal(typeof (content.steps as Record<string, unknown>[])[0].id, "string");
});

test("format correction cannot erase a native singleton limitation while repairing an unrelated missing slot", () => {
  const { request, body } = fixture(), old = structuredClone(body); old.limitations = "Adverse retained fact: the central assumption remains unverified.";
  delete old.conventions;
  assert.throws(() => decodeDataDerivationAssessment(JSON.stringify({ patch: { conventions: body.conventions, limitations: [] } }), repair(request, old)), /preserve|erase|omit/i);
});

test("format correction cannot replace a singleton proof step's adverse conclusion", () => {
  const { request, body } = fixture("derivation_execution"), old = structuredClone(body);
  const prior = structuredClone((old.stepResults as Record<string, unknown>[])[0]); prior.status = "conditional"; prior.fullArgument = "Adverse fact: this conclusion depends on an unverified physical premise.";
  old.stepResults = prior; delete rec(old.analysis).serializationStatus;
  assert.throws(() => decodeDataDerivationAssessment(JSON.stringify({ patch: { analysis: { serializationStatus: "complete" }, stepResults: body.stepResults } }), repair(request, old)), /preserve|erase|omit/i);
});

test("format correction retains a normal array's valid adverse proof conclusion", () => {
  const { request, body } = fixture("derivation_execution"), old = structuredClone(body);
  const prior = (old.stepResults as Record<string, unknown>[])[0]; prior.status = "conditional"; prior.fullArgument = "An adverse unverified premise remains.";
  delete rec(old.analysis).serializationStatus;
  assert.throws(() => decodeDataDerivationAssessment(JSON.stringify({ patch: { analysis: { serializationStatus: "complete" }, stepResults: body.stepResults } }), repair(request, old)), /preserve|erase|omit/i);
});

test("format replacement cannot silently discard the original scientific fields for an artifact-free diagnostic", () => {
  const { request, body } = fixture("derivation_execution"), old = structuredClone(body); delete rec(old.analysis).serializationStatus;
  assert.throws(() => decodeDataDerivationAssessment(JSON.stringify({ action: "close_evidence_insufficient", read: "all", reason: "Insufficient evidence.",
    boundaryComplete: true, evidence: [request.preparedInput!.readArtifactIds[0]], issues: ["Missing premise evidence."] }), repair(request, old)), /preserve|erase|omit/i);
});

test("format patch may not erase explicit adverse decision issues", () => {
  const { request, body } = fixture(), old = structuredClone(body); delete old.conventions;
  old.issues = ["A required argument has not yet established its assumptions."];
  assert.throws(() => decodeDataDerivationAssessment(JSON.stringify({ patch: { conventions: body.conventions, issues: [] } }), repair(request, old)), /preserve|erase|omit/i);
});

test("format patch may repair a malformed issues container without inventing or changing valid stage science", () => {
  const { request, body } = fixture(), old = structuredClone(body); old.issues = 42;
  const result = accepted({ patch: { issues: [] } }, repair(request, old));
  assert.deepEqual(result.decision.unresolvedIssues, []);
});

test("native mapping rejects edited displayed policy and identity directories", () => {
  for (const change of [
    (r: V4ProviderRequest) => { rec(r.preparedInput!.responseTemplate.dataDerivationAssessmentPolicy).sha256 = "f".repeat(64); },
    (r: V4ProviderRequest) => { r.preparedInput!.responseTemplate.directorySha256 = "f".repeat(64); },
    (r: V4ProviderRequest) => { rec((rec(r.preparedInput!.responseTemplate.directory).artifacts as unknown[])[0]).artifactId = "forged-displayed-identity"; },
  ]) {
    const { request, body } = fixture(); request.preparedInput = structuredClone(request.preparedInput!); change(request);
    assert.throws(() => decode(body, request), /policy|directory|binding/i);
  }
});

test("explicit all-required review does not manufacture independent-reviewer provenance", () => {
  const { request, body } = fixture("derivation_review"); body.reviewMode = "independent_reviewer"; body.reviewerIdentity = "invented-independent-reviewer";
  const result = decode(body, request);
  assert(manualResearchProtocol.validate(result, request).some(issue => /operator-verified provenance/.test(issue)));
  delete body.reviewComplete; assert.throws(() => decode(body, request), /reviewComplete/);
});

test("author revision remains outside native review mode, while final review retains all three exact records", () => {
  const { request, body } = fixture("derivation_review"); request.flowHardeningPolicy = { ...FLOW_HARDENING_BINDING };
  assert.equal(derivationWindowPhase(request), "initial_review"); assert.equal(nativeDataDerivationRequest(request), true);
  request.artifacts.push(researchFixtureArtifact(DERIVATION_INITIAL_REVIEW_KIND, { failedCheckIds: ["CHECK1"] }, "derivation_review"));
  assert.equal(derivationWindowPhase(request), "author_revision"); assert.equal(nativeDataDerivationRequest(request), false);
  assert.throws(() => decodeDataDerivationAssessment(JSON.stringify(body), request), /not enabled/);
  request.artifacts.push(researchFixtureArtifact(DERIVATION_REVISION_KIND, { content: structuredClone(request.artifacts.find(a => a.kind === "derivation_execution")!.content) }, "derivation_review"));
  assert.equal(derivationWindowPhase(request), "final_review"); request.preparedInput = manualResearchProtocol.prepare(request);
  const result = decode(body, request); validateDerivationFinalReview(result, request);
  result.disposition = "retry_current"; assert.throws(() => validateDerivationFinalReview(result, request), /cannot request another/);
});

test("compact native audit binds exactly the wire bytes and mapped science, without duplicate full proof responses", () => {
  const { request, body } = fixture("derivation_execution"), raw = JSON.stringify(body), result = decodeDataDerivationAssessment(raw, request);
  const content = { ...result.artifacts[0].content }, audit = rec(content.dataDerivationAssessment); delete content.dataDerivationAssessment;
  assert.equal(audit.rawResponseSha256, sha(raw)); assert.equal(audit.mappedContentSha256, sha(JSON.stringify(content)));
  assert.equal(audit.rawResponse, undefined); assert.equal(audit.mergedResponseJson, undefined);
  const tampered = structuredClone(result); rec(tampered.artifacts[0].content.analysis).derivation = "Different proof.";
  assert(manualResearchProtocol.validate(tampered, request).some(issue => /mapping audit/.test(issue)));
});

test("large unknown proof content is quarantined by exact hash and size without duplicating its original text", () => {
  const { request, body } = fixture("derivation_execution");
  const unknown = { misplacedProof: "UNIQUE_UNACCEPTED_PROOF_BLOCK ".repeat(12000), warning: "This is unrecognized response content, not accepted science." };
  body.unrecognizedLongForm = unknown;
  const raw = JSON.stringify(body), before = raw, result = accepted(body, request);
  const audit = rec(result.artifacts[0].content.dataDerivationAssessment);
  const quarantined = audit.quarantinedRows as Record<string, unknown>[];
  assert.equal(quarantined.length, 1); assert.deepEqual(quarantined[0], {
    path: "unrecognizedLongForm", bytes: Buffer.byteLength(JSON.stringify(unknown)), sha256: sha(JSON.stringify(unknown)),
  });
  assert.equal(audit.rawResponseSha256, sha(raw)); assert.equal(JSON.stringify(body), before);
  assert(!JSON.stringify(result).includes("UNIQUE_UNACCEPTED_PROOF_BLOCK"));
  assert(Buffer.byteLength(JSON.stringify(audit)) < 1500, "Unknown full proof must not inflate every downstream audit.");
});

test("legacy response cannot forge an engine-native audit with unrelated original-response hash", () => {
  const { request, body } = fixture("derivation_execution"), native = decodeDataDerivationAssessment(JSON.stringify(body), request);
  rec(native.artifacts[0].content.dataDerivationAssessment).rawResponseSha256 = "f".repeat(64);
  assert.throws(() => decode(native, request), /audit|native|mapping|response|journal/i);
});

test("already supplied data keeps the exact frozen identity without extra acquisition or manufactured support", () => {
  const { request, body } = suppliedDataFixture("data_auto_acquisition");
  delete (body.acquisitions as Record<string, unknown>[])[0].sourceIdentity;
  const result = accepted(body, request), item = (result.artifacts[0].content.acquisitions as Record<string, unknown>[])[0];
  assert.equal(item.sourceIdentity, "synthetic-method-v1"); assert.equal(item.status, "supplied"); assert.equal(item.accessLevel, "full_text");
  assert.deepEqual(result.artifacts[0].content.scopeChanges, []);
});

test("intake cannot promote supplied full text to numeric access through an exact selector alias", () => {
  const { request, body } = suppliedDataFixture("data_intake_validation");
  const contract = request.artifacts.find(a => a.kind === "data_contract")!;
  (contract.content.requirements as Record<string, unknown>[])[0].requiredAccess = "numeric_payload";
  request.preparedInput = manualResearchProtocol.prepare(request);
  const directory = rec(rec(request.preparedInput!.responseTemplate.directory).data);
  const selector = (directory.selectorRows as Record<string, unknown>[]).find(row => row.artifactId === "external:method" && row.selector === "/text")!; assert(selector);
  (body.validations as Record<string, unknown>[])[0].usableSelectors = selector.ref;
  assert(manualResearchProtocol.validate(decode(body, request), request).some(issue => /numeric evidence/.test(issue)));
});

test("native Intake preserves an otherwise valid descriptive scientific check subject", () => {
  const { request, body } = suppliedDataFixture("data_intake_validation");
  rec((rec((body.validations as unknown[])[0]).checks as unknown[])[0]).subjectId = "units and normalization";
  const legacy = providedResearchTestResult(request); legacy.artifacts[0].content = Object.fromEntries(Object.entries(body).filter(([key]) => !["action", "read", "reason"].includes(key)));
  assert.deepEqual(manualResearchProtocol.validate(legacy, request), [], "Descriptive check subjects are valid in the unchanged scientific schema.");
  accepted(body, request);
});

test("a legacy-envelope format repair cannot bypass native adverse-science preservation", () => {
  const { request, body } = fixture("derivation_execution"), old = structuredClone(body);
  (old.stepResults as Record<string, unknown>[])[0].status = "conditional";
  (old.stepResults as Record<string, unknown>[])[0].fullArgument = "Adverse fact: the central premise is unverified.";
  delete rec(old.analysis).serializationStatus;
  const canonical = providedResearchTestResult(request);
  assert.throws(() => decode(canonical, repair(request, old)), /preserve|erase|omit|format|legacy|native/i);
});

test("a failed native review remains failed and the initial local repair wrapper binds its exact adverse checks", () => {
  const { request, body } = fixture("derivation_review"); request.flowHardeningPolicy = { ...FLOW_HARDENING_BINDING };
  request.remainingReadingBudget = { requests: 3, artifactAccess: 2, scientificRepairs: 2 };
  request.preparedInput = manualResearchProtocol.prepare(request);
  body.action = "close_evidence_insufficient"; body.boundaryComplete = true; body.status = "failed"; body.scopeChanges = [];
  body.evidence = request.preparedInput.readArtifactIds; body.issues = ["Actual synthetic local defect remains."];
  const check = (body.checks as Record<string, unknown>[])[0]; check.status = "failed"; check.finding = "Local exact algebra is incorrect.";
  const review = accepted(body, request); assert.equal(review.artifacts[0].content.status, "failed");
  const raw = JSON.stringify({ schemaVersion: DERIVATION_REPAIR_REQUEST, inputFingerprint: request.inputFingerprint, failedCheckIds: [check.id],
    repairReason: "Fix this local derivation defect without changing frozen standards.", review: body });
  const window = parseDerivationWindowResponse(raw, request, nested => {
    const result = decodeManualResearchResponse(nested, request); assert.deepEqual(manualResearchProtocol.validate(result, request), []); return result;
  });
  assert.equal(window?.kind, DERIVATION_INITIAL_REVIEW_KIND); assert.equal(rec(window!.content.review).status, "failed");
});

test("the controller's preliminary derivation-window probe must not reject a valid fenced ordinary native answer", () => {
  const { request, body } = fixture("data_need_check"), raw = `\`\`\`json\n${JSON.stringify(body)}\n\`\`\``;
  const result = decodeManualResearchResponse(raw, request); assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  assert.equal(parseDerivationWindowResponse(raw, request, () => { throw new Error("An ordinary Data answer is not a review wrapper."); }), null);
});
