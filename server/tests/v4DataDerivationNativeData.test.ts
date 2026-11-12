/** Complete offline protocol validation with synthetic data, never a provider or a scientific paper. */
import assert from "node:assert/strict";
import test from "node:test";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND, dataDerivationCanonicalResult } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { researchRecord as rec, researchRows as rows, projectResearchScope } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";

type Json = Record<string, unknown>;
const stages = ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation"] as const;
const dataId = "external:native-data", needId = "INPUT-THEORY-17";
function initial(data = false, pendingData = false): V4Artifact[] {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts)), output = result.artifacts[0];
    if (stageId === "research_target_contract" && pendingData) {
      const contract = rec(output.content.claimEvidenceContract);
      contract.dependencies = [...rows(contract.dependencies), { id: "D-DATA-1", kind: "data", description: "Synthetic optional comparison needs explicit data assessment.", dependsOn: [], status: "unresolved", evidenceIds: [] }];
      contract.claims = [...rows(contract.claims), { id: "C3", role: "optional", statement: "Synthetic optional comparison only.", dependencyIds: ["D-DATA-1"], successCriterion: "Validate the actual toy data.", evidenceRequirementIds: ["R1"] }];
    }
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stageId));
  }
  if (data) artifacts.push(researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", sourceInputFingerprint: "a".repeat(64),
    record: { sourceIdentity: "synthetic-dataset-v17", accessLevel: "numeric_payload", payload: { rows: [{ x: 1, y: 2, error: 0.1 }], units: "synthetic arbitrary units" } } }, "data_auto_acquisition", dataId));
  return artifacts;
}
function prepare(stageId: string, artifacts: V4Artifact[], native = true): V4ProviderRequest {
  const request: V4ProviderRequest = { ...researchFixtureRequest(stageId, artifacts),
    manualProvider: { modelId: "test-only-author", contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 },
    forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, stageContinuityPolicy: STAGE_CONTINUITY_BINDING,
    evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING, responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    remainingReadingBudget: { requests: 8, artifactAccess: 2 }, workspaceRetrievalBudget: { limit: 4, used: 0, remaining: 4 },
    ...(native ? { dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING } : {}) };
  request.preparedInput = manualResearchProtocol.prepare(request);
  return request;
}
function content(request: V4ProviderRequest, data: boolean, supported = false): Json {
  const answer = structuredClone(providedResearchTestResult(request).artifacts[0].content);
  if (data) switch (request.stageId) {
    case "data_need_check":
      answer.status = "data_required";
      answer.inputs = [{ id: needId, obligationIds: ["R1"], purpose: "comparison", description: "One supplied toy comparison dataset, not a physical experiment.", requirement: "optional", availability: "supplied", evidenceIds: [dataId] }];
      rows(answer.obligationCoverage).forEach(row => { if (row.obligationId === "R1") Object.assign(row, { disposition: "input", inputIds: [needId], evidenceIds: [dataId], reason: "Validate the supplied synthetic comparison." }); });
      break;
    case "data_contract": answer.requirements = [{ dataNeedId: needId, sourceIdentity: "synthetic-dataset-v17", requiredAccess: "numeric_payload", quantities: ["x", "y", "error"],
      unitsAndNormalization: "The exact stipulated toy units; no conversion.", uncertaintyRequirement: "Check that error exists; not an empirical standard deviation.", domainCoverage: "Only the single supplied toy row.",
      independenceRequirement: "No fit or holdout claim in this synthetic comparison.", disjointFromDataNeedIds: [], acceptanceChecks: ["Inspect the actual fields and toy conventions."], fallbackBoundary: "Missing comparison remains unresolved, not an invalid physical premise." }]; break;
    case "data_auto_acquisition": answer.acquisitions = [{ dataNeedId: needId, status: "supplied", evidenceArtifactIds: [dataId], sourceIdentity: "synthetic-dataset-v17", accessLevel: "numeric_payload", reason: "Actual supplied test bytes, not a claimed live download." }]; break;
    case "data_intake_validation": answer.validations = [{ dataNeedId: needId, status: "usable", evidenceArtifactIds: [dataId],
      checks: [{ id: "CHECK-17", subjectId: needId, status: "passed", method: "Read the exact supplied toy numeric fields.", finding: "Declared x/y/error fields and convention are present in this test fixture.", evidenceIds: [dataId] }],
      unitsAndNormalization: "Unchanged synthetic units.", uncertaintyAssessment: "The error scalar exists; it is not an empirically calibrated uncertainty.", independenceAssessment: "No independent holdout is claimed.",
      independenceStatus: "not_applicable", usableSelectors: ["/payload/rows"], reason: "Actual toy data satisfies its narrowly stated synthetic input contract." }]; break;
  }
  if (supported && request.stageId === "data_intake_validation") answer.scopeChanges = [dataEvent("supported", [dataId])];
  return answer;
}
function dataEvent(status: string, evidenceIds: string[] = []): Json {
  return { kind: "dependency", id: "D-DATA-1", status, reason: "Explicit synthetic data assessment; no automatic scientific support from acquisition or usability.", evidenceIds };
}
function native(content: Json): Json {
  return { action: "advance", read: "all", reason: "Complete explicitly synthetic current-stage assessment; not journal-level certification.", ...structuredClone(content) };
}
function decode(request: V4ProviderRequest, answer: Json): V4StageResult { return decodeManualResearchResponse(JSON.stringify(answer), request); }
function accepted(request: V4ProviderRequest, answer: Json): V4StageResult {
  const result = decode(request, answer);
  assert.deepEqual(manualResearchProtocol.validate(result, request), [], request.stageId);
  return result;
}
function append(artifacts: V4Artifact[], result: V4StageResult): void {
  for (const output of result.artifacts) artifacts.push(researchFixtureArtifact(output.kind, output.content, result.stageId));
}
function at(stageId: typeof stages[number], data = false, pending = false) {
  const artifacts = initial(data, pending);
  for (const stage of stages) {
    if (stage === stageId) break;
    const request = prepare(stage, artifacts);
    append(artifacts, accepted(request, native(content(request, data))));
  }
  const request = prepare(stageId, artifacts);
  return { artifacts, request, content: content(request, data) };
}
function directory(request: V4ProviderRequest) { return rec(request.preparedInput!.responseTemplate.directory); }

test("native Data four-stage empty-input path uses actual prepare/decode/scientific validation and preserves upstream", () => {
  const artifacts = initial(), upstream = structuredClone(artifacts);
  for (const stageId of stages) {
    const request = prepare(stageId, artifacts), template = request.preparedInput!.responseTemplate;
    assert.equal(template.templateKind, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
    assert.deepEqual(template.dataDerivationAssessmentPolicy, DATA_DERIVATION_ASSESSMENT_BINDING);
    const literal = Object.fromEntries(Object.entries(template).filter(([key]) => key !== "canonicalContentSchema"));
    assert(request.preparedInput!.prompt.includes(`RESPONSE_STRUCTURE ${JSON.stringify(literal)}`));
    assert(template.canonicalContentSchema, "The exact canonical schema stays bound in prepared metadata.");
    assert(!request.preparedInput!.prompt.includes('"canonicalContentSchema"'), "Do not print a duplicate scientific schema in the model prompt.");
    const body = native(content(request, false)); delete body.scopeChanges; delete body.limitations;
    const before = JSON.stringify(body), result = accepted(request, body), output = dataDerivationCanonicalResult(result).artifacts[0].content;
    assert.equal(JSON.stringify(body), before); assert.deepEqual(output.scopeChanges, []);
    assert.deepEqual(output[{ data_need_check: "inputs", data_contract: "requirements", data_auto_acquisition: "acquisitions", data_intake_validation: "validations" }[stageId]], []);
    append(artifacts, result);
  }
  assert.deepEqual(artifacts.slice(0, upstream.length), upstream);
  assert.equal(projectResearchScope(artifacts).dependencyStatuses.A1, "unresolved");
  assert.equal(projectResearchScope(artifacts).dependencyStatuses.X1, "unresolved");
});

test("native Data four-stage supplied-numeric path maps exact aliases and accepts explicit data support only at Intake", () => {
  const artifacts = initial(true, true), upstream = structuredClone(artifacts);
  for (const stageId of stages) {
    const request = prepare(stageId, artifacts), body = native(content(request, true, stageId === "data_intake_validation"));
    const dirs = directory(request), scientific = rec(dirs.scientific), data = rec(dirs.data);
    const artifactRef = rows(dirs.artifacts).find(row => row.artifactId === dataId)!.ref;
    if (stageId === "data_need_check") {
      for (const row of rows(body.inputs)) { row.evidenceIds = artifactRef; row.obligationIds = rows(scientific.obligations).find(value => value.obligationId === "R1")!.ref; }
    } else {
      const group = stageId === "data_contract" ? body.requirements : stageId === "data_auto_acquisition" ? body.acquisitions : body.validations;
      for (const row of rows(group)) row.dataNeedId = rows(scientific.dataNeeds).find(value => value.dataNeedId === needId)!.ref;
    }
    if (stageId === "data_contract") {
      const row = rows(body.requirements)[0]; delete row.sourceIdentity;
      row.sourceRef = rows(data.sourceRows).find(value => value.artifactId === dataId && value.identityField === "sourceIdentity")!.ref;
    }
    if (stageId === "data_auto_acquisition") { delete rows(body.acquisitions)[0].sourceIdentity; rows(body.acquisitions)[0].evidenceArtifactIds = artifactRef; }
    if (stageId === "data_intake_validation") {
      const row = rows(body.validations)[0]; row.evidenceArtifactIds = artifactRef;
      row.usableSelectors = [rows(data.selectorRows).find(value => value.artifactId === dataId && value.selector === "/payload/rows")!.ref];
      rows(body.scopeChanges)[0].id = rows(scientific.dependencies).find(value => value.dependencyId === "D-DATA-1")!.ref;
    }
    const result = accepted(request, body); append(artifacts, result);
    assert.equal(projectResearchScope(artifacts).dependencyStatuses["D-DATA-1"], stageId === "data_intake_validation" ? "supported" : "unresolved");
  }
  assert.deepEqual(artifacts.slice(0, upstream.length), upstream);
});

test("native Data Need mechanically assigns only new input IDs and resolves authored obligation links", () => {
  const x = at("data_need_check", true), body = native(x.content);
  delete rows(body.inputs)[0].id; rows(body.obligationCoverage)[0].inputIds = ["N1"];
  const result = accepted(x.request, body), clean = dataDerivationCanonicalResult(result).artifacts[0].content;
  assert.equal(rows(clean.inputs)[0].id, "N1"); assert.deepEqual(rows(clean.obligationCoverage)[0].inputIds, ["N1"]);
  assert.equal(rows(clean.inputs)[0].purpose, "comparison"); assert.equal(rows(clean.inputs)[0].availability, "supplied");
});

test("native missing scientific fields or entire science cannot manufacture an advancing stage artifact", () => {
  for (const stageId of stages) {
    const x = at(stageId), body = native(x.content); delete body.summary;
    assert.throws(() => decode(x.request, body), /summary is required/);
    assert.throws(() => decode(x.request, { action: "advance", read: "all", reason: "No stage science supplied." }), /requires actual stage science/);
  }
  const x = at("data_contract", true), body = native(x.content); delete rows(body.requirements)[0].uncertaintyRequirement;
  assert.throws(() => decode(x.request, body), /uncertaintyRequirement is required/);
});

test("native Data Need missing obligation coverage remains a scientific rejection", () => {
  const x = at("data_need_check"), body = native(x.content);
  body.obligationCoverage = rows(x.content.obligationCoverage).slice(0, -1);
  const result = decode(x.request, body);
  assert.match(manualResearchProtocol.validate(result, x.request).join(" "), /coverage.*missing|exact accepted IDs/i);
});

test("Data Contract conflicting or unknown explicit source refs and Acquisition source swaps are rejected", () => {
  const x = at("data_contract", true), data = rec(directory(x.request).data), sourceRef = rows(data.sourceRows).find(row => row.artifactId === dataId)!.ref;
  for (const edit of [
    (row: Json) => { row.sourceRef = sourceRef; row.sourceIdentity = "wrong-original"; },
    (row: Json) => { delete row.sourceIdentity; row.sourceRef = "S999999"; },
  ]) {
    const body = native(x.content); edit(rows(body.requirements)[0]);
    assert.throws(() => decode(x.request, body), /sourceRef.*conflicts|does not select one/);
  }
  const acquired = at("data_auto_acquisition", true), body = native(acquired.content);
  rows(body.acquisitions)[0].sourceIdentity = "other-dataset";
  assert.throws(() => decode(acquired.request, body), /sourceIdentity conflicts/);
});

test("Intake usable cannot auto-support a pending dependency; explicit unresolved can pass honestly", () => {
  const x = at("data_intake_validation", true, true), before = structuredClone(x.artifacts), body = native(x.content);
  let result = decode(x.request, body);
  assert.match(manualResearchProtocol.validate(result, x.request).join(" "), /D-DATA-1 needs exactly one explicit/);
  assert.deepEqual(result.artifacts[0].content.scopeChanges, []);
  body.scopeChanges = [dataEvent("unresolved")]; result = accepted(x.request, body);
  const projected = [...x.artifacts]; append(projected, result);
  assert.equal(projectResearchScope(projected).dependencyStatuses["D-DATA-1"], "unresolved");
  assert.deepEqual(x.artifacts, before);
});

test("Intake explicit supported without evidence is still rejected by unchanged scientific gates", () => {
  const x = at("data_intake_validation", true, true), body = native(x.content); body.scopeChanges = [dataEvent("supported")];
  const result = decode(x.request, body);
  assert.match(manualResearchProtocol.validate(result, x.request).join(" "), /support.*evidence|evidence.*support/i);
});

test("numeric data cannot become usable with failed checks, invented selectors or violated independence", () => {
  const x = at("data_intake_validation", true);
  for (const [edit, pattern] of [
    [(row: Json) => { rows(row.checks)[0].status = "failed"; }, /failed\/unresolved/],
    [(row: Json) => { row.usableSelectors = ["/does-not-exist"]; }, /does not resolve/],
    [(row: Json) => { row.independenceStatus = "violated"; }, /independence/],
  ] as const) {
    const body = native(x.content); edit(rows(body.validations)[0]);
    const result = decode(x.request, body); assert.match(manualResearchProtocol.validate(result, x.request).join(" "), pattern);
  }
});

test("diagnostic native closure retains no fabricated Intake, support or scientific pass", () => {
  const x = at("data_intake_validation", true, true), before = structuredClone(x.artifacts);
  const body = { action: "close_evidence_insufficient", read: "all", reason: "The provided facts do not permit a complete scientific Intake assessment.", boundaryComplete: true,
    evidence: ["external:method"], issues: ["Actual scientific data assessment remains incomplete."] };
  const result = accepted(x.request, body);
  assert.deepEqual(result.artifacts, []); assert.equal(result.decision.reviewStatus, "complete");
  assert.equal(result.disposition, "close_evidence_insufficient"); assert.deepEqual(x.artifacts, before);
  assert.equal(projectResearchScope(x.artifacts).dependencyStatuses["D-DATA-1"], "unresolved");
});

test("legacy complete Data envelopes remain exact and valid with or without new native binding", () => {
  for (const nativeBinding of [false, true]) {
    const artifacts = initial(true);
    for (const stageId of stages) {
      const request = prepare(stageId, artifacts, nativeBinding), result = providedResearchTestResult(request);
      result.artifacts[0].content = content(request, true);
      result.subject = structuredClone(request.subject); result.inputFingerprint = request.inputFingerprint;
      const raw = JSON.stringify(result), decoded = decodeManualResearchResponse(raw, request);
      assert.deepEqual(decoded, result); assert.deepEqual(manualResearchProtocol.validate(decoded, request), [], `${stageId}:${nativeBinding}`);
      assert.ok(!Object.hasOwn(decoded.artifacts[0].content, "dataDerivationAssessment")); append(artifacts, decoded);
    }
  }
});

test("accepted native audit rejects mutation and new native payload is not retroactively accepted by an old request", () => {
  const x = at("data_need_check"), body = native(x.content), result = accepted(x.request, body);
  result.artifacts[0].content.summary = "Mutated scientific result after decoding.";
  assert.match(manualResearchProtocol.validate(result, x.request).join(" "), /mapping audit/);
  const old = prepare("data_need_check", initial(), false);
  assert.throws(() => decode(old, body));
});

test("native Intake omitted check ID is a mechanical completion, not an invented check verdict", () => {
  const x = at("data_intake_validation", true), body = native(x.content);
  delete rows(rows(body.validations)[0].checks)[0].id;
  const result = accepted(x.request, body), check = rows(rows(result.artifacts[0].content.validations)[0].checks)[0];
  assert.equal(typeof check.id, "string"); assert.equal(check.status, "passed");
  assert.equal(check.finding, "Declared x/y/error fields and convention are present in this test fixture.");
});
