/** Prompt-only guidance and immutable old-request compatibility; synthetic science only. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { dataAssessmentDirectory } from "../src/v4/dataAssessmentBindings.js";
import { derivationAssessmentDirectory } from "../src/v4/derivationAssessmentBindings.js";
import { researchRecord as rec } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
function fixture() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  const request: V4ProviderRequest = { ...researchFixtureRequest("data_need_check", artifacts),
    manualProvider: fixedManualProvider("test-only-author"), responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const result = providedResearchTestResult(request);
  const body: Record<string, unknown> = { action: "advance", read: "all", reason: result.decision.summary, ...structuredClone(result.artifacts[0].content) };
  return { request, body };
}
function rebindSyntheticTemplate(request: V4ProviderRequest) {
  const prepared = request.preparedInput!, template = prepared.responseTemplate;
  template.directorySha256 = sha(JSON.stringify(template.directory));
  const literal = Object.fromEntries(Object.entries(template).filter(([key]) => key !== "canonicalContentSchema"));
  prepared.prompt = prepared.prompt.split("\n").map(line => line.startsWith("RESPONSE_STRUCTURE ") ? `RESPONSE_STRUCTURE ${JSON.stringify(literal)}` : line).join("\n");
  prepared.promptSha256 = sha(prepared.prompt); prepared.inputBytes = Buffer.byteLength(prepared.prompt);
}
function accepted(request: V4ProviderRequest, body: unknown) {
  const result = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
function correction(request: V4ProviderRequest, body: unknown): V4ProviderRequest {
  const raw = JSON.stringify(body), next: V4ProviderRequest = { ...request, kind: "format_repair", repairIssues: ["Historical synthetic identity diagnostic, not a scientific finding."],
    responseCorrection: { sourceAttemptId: "synthetic-rejected-native", sourcePromptSha256: request.preparedInput!.promptSha256,
      sourceInputBytes: request.preparedInput!.inputBytes, sourceResponse: raw, sourceResponseSha256: sha(raw), inputFingerprint: request.inputFingerprint,
      stageId: request.stageId, modelId: request.modelId, repairIssuesSha256: "a".repeat(64), authoritySha256: "b".repeat(64), providerSha256: "c".repeat(64) } };
  next.preparedInput = manualResearchProtocol.prepare(next);
  return next;
}

test("new native requests bind the current identity guidance without new scientific answer fields", () => {
  const { request, body } = fixture(), before = structuredClone(request.artifacts);
  assert.equal(rec(rec(request.preparedInput!.responseTemplate.directory).data).version, "data-assessment-bindings-v2");
  assert(!Object.hasOwn(rec(rec(request.preparedInput!.responseTemplate.contentSchema).properties), "contractIdentityMatches"));
  accepted(request, body); assert.deepEqual(request.artifacts, before);
});

for (const oldScientificView of [false, true]) test(`saved v1 data directory remains valid with ${oldScientificView ? "historical" : "current"} dependency-status view`, () => {
  const { request, body } = fixture(), prepared = request.preparedInput!, directory = rec(prepared.responseTemplate.directory);
  directory.data = dataAssessmentDirectory(request.artifacts, prepared.readArtifactIds, "frozen");
  if (oldScientificView) directory.scientific = derivationAssessmentDirectory(request.artifacts, prepared.readArtifactIds, "frozen");
  rebindSyntheticTemplate(request);
  const originalSignal = request.signal, before = structuredClone({ ...request, signal: undefined }), result = accepted(request, body);
  assert.equal(rec(directory.data).version, "data-assessment-bindings-v1");
  assert.deepEqual({ ...request, signal: undefined }, before, "Historical prepared bytes and metadata were not regenerated");
  assert.equal(request.signal, originalSignal); assert.equal(request.signal.aborted, false);
  assert.equal(result.artifacts[0].content.summary, body.summary);
});

test("changing an old directory version or adding unsupported identity matches still fails exact binding", () => {
  for (const tamper of ["version", "rows"] as const) {
    const { request, body } = fixture(), prepared = request.preparedInput!, directory = rec(prepared.responseTemplate.directory);
    directory.data = dataAssessmentDirectory(request.artifacts, prepared.readArtifactIds, "frozen");
    const data = rec(directory.data);
    if (tamper === "version") data.version = "data-assessment-bindings-v2";
    else data.contractIdentityMatches = [{ artifactId: "invented", sourceIdentity: "invented", dataNeedId: "invented" }];
    rebindSyntheticTemplate(request);
    assert.throws(() => accepted(request, body), /exact policy, directory, schema or prepared-input binding/);
  }
});

test("bound format correction offers preserved-science patch, not an empty closure or retry shape", () => {
  const { request, body } = fixture(), next = correction(request, body), template = next.preparedInput!.responseTemplate;
  assert.equal(template.diagnosticShape, undefined); assert.equal(template.retryShape, undefined);
  assert.match(String(template.formatCorrectionScope), /must preserve.*summary.*reason/);
  assert.match(String(template.formatCorrectionScope), /Historical rejection messages remain history/);
  assert.match(String(template.formatCorrectionScope), /only your explicit current read declaration is permitted/);
  assert(Object.hasOwn(rec(rec(template.preferredCorrectionShape).patch), "read"));
  const raw = next.responseCorrection!.sourceResponse, result = accepted(next, { patch: { read: "all" } });
  assert.equal(result.artifacts[0].content.summary, body.summary);
  assert.equal(result.decision.summary, body.reason);
  assert.equal(next.responseCorrection!.sourceResponse, raw); assert.equal(sha(raw), next.responseCorrection!.sourceResponseSha256);
  assert.throws(() => accepted(next, { patch: { read: [] } }), /read declaration|reading|read:/i);
  assert.throws(() => accepted(next, { action: "close_evidence_insufficient", read: "all", boundaryComplete: true,
    reason: "An empty diagnostic cannot discard the bound work.", evidence: [next.preparedInput!.readArtifactIds[0]], issues: ["Synthetic technical issue."] }), /Format repair cannot omit authored/);
});

test("ordinary and scientific-author requests retain the explicit diagnostic option without inventing science", () => {
  for (const kind of ["author", "scientific_repair"] as const) {
    const { request } = fixture(); request.kind = kind; delete request.preparedInput;
    request.preparedInput = manualResearchProtocol.prepare(request);
    const template = request.preparedInput.responseTemplate;
    assert(template.diagnosticShape); assert(template.retryShape); assert.equal(template.formatCorrectionScope, undefined);
    const result = accepted(request, { action: "close_evidence_insufficient", read: "all", boundaryComplete: true,
      reason: "This synthetic current scientific assessment remains incomplete.", evidence: [request.preparedInput.readArtifactIds[0]], issues: ["No additional result claimed."] });
    assert.deepEqual(result.artifacts, []); assert.equal(result.disposition, "close_evidence_insufficient");
  }
});
