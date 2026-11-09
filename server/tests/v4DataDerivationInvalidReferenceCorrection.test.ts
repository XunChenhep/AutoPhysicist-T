/** Synthetic future-prepared requests only. No provider, service or research mutations. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_REFERENCE_CORRECTION_POLICY, prepareDataDerivationAssessment } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const adverse = "The result is conditional; numerical verification was not performed and support remains unresolved.";
function fixture(extra?: V4Artifact) {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "derivation_execution") break;
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  if (extra) artifacts.push(extra);
  const request: V4ProviderRequest = { ...researchFixtureRequest("derivation_execution", artifacts),
    manualProvider: fixedManualProvider("test-only-author"), responseRecoveryPolicy: RESPONSE_RECOVERY_BINDING,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING };
  request.preparedInput = manualResearchProtocol.prepare(request);
  const result = providedResearchTestResult(request);
  const body: Record<string, unknown> = { action: "advance", read: "all", reason: result.decision.summary, ...structuredClone(result.artifacts[0].content) };
  const directory = rec(request.preparedInput.responseTemplate.directory), artifactsDirectory = rows(directory.artifacts), scientific = rec(directory.scientific);
  return { request, body, scientific,
    source: rows(scientific.sourceEntries)[0],
    ledger: artifactsDirectory.find(row => row.artifactId === "source_formula_ledger:source_formula_ledger")!,
    plan: artifactsDirectory.find(row => row.artifactId === "derivation_plan:derivation_plan")! };
}
const coverage = (body: Record<string, unknown>) => rows(rec(body.analysis).coverageManifest)[0];
const step = (body: Record<string, unknown>) => rows(body.stepResults)[0];
function correction(request: V4ProviderRequest, body: Record<string, unknown>): V4ProviderRequest {
  const raw = JSON.stringify(body), next: V4ProviderRequest = { ...request, kind: "format_repair", repairIssues: ["Synthetic wrong-type artifact-reference correction."],
    responseCorrection: { sourceAttemptId: "synthetic-invalid-reference", sourcePromptSha256: request.preparedInput!.promptSha256,
      sourceInputBytes: request.preparedInput!.inputBytes, sourceResponse: raw, sourceResponseSha256: sha(raw), inputFingerprint: request.inputFingerprint,
      stageId: request.stageId, modelId: request.modelId, repairIssuesSha256: "a".repeat(64), authoritySha256: "b".repeat(64), providerSha256: "c".repeat(64) } };
  next.preparedInput = manualResearchProtocol.prepare(next);
  return next;
}
function patch(evidence: unknown[], evidenceIds?: unknown[]) {
  return { patch: { analysis: { coverageManifest: { "0": { evidence } } }, ...(evidenceIds ? { stepResults: { "0": { evidenceIds } } } : {}) } };
}
function accepted(body: unknown, request: V4ProviderRequest) {
  const result = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
  return result;
}
function misfile(f: ReturnType<typeof fixture>) {
  coverage(f.body).evidence = [f.source.ref, f.ledger.ref, adverse];
  step(f.body).evidenceIds = [f.source.ref, f.ledger.ref];
}

test("future-bound format repair clears known wrong-type references in all selected arrays without rewriting science", () => {
  const f = fixture(); misfile(f);
  const request = correction(f.request, f.body), original = request.responseCorrection!.sourceResponse;
  const response = patch([f.ledger.ref, f.plan.ref, adverse], [f.ledger.ref, f.plan.ref]);
  const result = accepted(response, request), content = result.artifacts[0].content;
  assert.deepEqual(coverage(content).evidence, [f.ledger.ref, f.plan.ref, adverse]);
  assert.deepEqual(step(content).evidenceIds, [f.ledger.artifactId, f.plan.artifactId]);
  assert.deepEqual(content.scopeChanges, f.body.scopeChanges);
  assert.deepEqual(content.limitations, f.body.limitations);
  assert.equal(content.summary, f.body.summary);
  assert.equal(rec(content.analysis).derivation, rec(f.body.analysis).derivation);
  assert.equal(step(content).status, step(f.body).status);
  assert.equal(request.responseCorrection!.sourceResponse, original);
  const audit = rec(content.dataDerivationAssessment), source = rec(audit.correctionSource);
  assert.equal(audit.rawResponseSha256, sha(JSON.stringify(response)));
  assert.equal(source.sourceResponseSha256, sha(original));
  assert.deepEqual(rows(source.clearedInvalidReferences).map(row => row.sourcePath), ["/analysis/coverageManifest/0/evidence/0", "/stepResults/0/evidenceIds/0"]);
  for (const row of rows(source.clearedInvalidReferences)) {
    assert.equal(row.sourceValueSha256, sha(JSON.stringify(f.source.ref)));
    assert.deepEqual(row.wrongTypes, ["source_entry"]);
  }
});

test("valid artifact identities retain their full multiset while exact spellings and order may differ", () => {
  const f = fixture(); coverage(f.body).evidence = [f.source.ref, f.ledger.ref, f.ledger.ref, f.plan.ref];
  const request = correction(f.request, f.body);
  accepted(patch([f.plan.artifactId, f.ledger.artifactId, `${f.ledger.ref}:${f.ledger.artifactId}`]), request);
  assert.throws(() => accepted(patch([f.plan.ref, f.ledger.ref]), request), /retain every valid reference/);
});

test("the same future marker permits explicitly inserting an artifact before valid references without a false positional prose change", () => {
  const f = fixture(); coverage(f.body).evidence = [f.plan.ref, adverse]; step(f.body).evidenceIds = [f.plan.ref];
  const request = correction(f.request, f.body);
  const result = accepted(patch([f.ledger.ref, f.plan.artifactId, adverse], [f.ledger.ref, f.plan.artifactId]), request);
  assert.deepEqual(coverage(result.artifacts[0].content).evidence, [f.ledger.ref, f.plan.artifactId, adverse]);
  assert.deepEqual(rec(rec(result.artifacts[0].content.dataDerivationAssessment).correctionSource).clearedInvalidReferences, []);
  delete request.preparedInput!.responseTemplate.artifactReferenceCorrectionPolicy;
  assert.throws(() => accepted(patch([f.ledger.ref, f.plan.ref, adverse], [f.ledger.ref, f.plan.ref]), request), /must preserve authored analysis.coverageManifest/);
});

test("cleanup cannot erase or substitute any valid artifact, even when the resulting array has enough rows", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  for (const references of [[f.plan.ref], [f.plan.ref, f.plan.ref], []])
    assert.throws(() => accepted(patch([f.ledger.ref, adverse], references), request), /retain every valid reference/);
});

test("negative scientific evidence text is kept verbatim, not mistaken for invalid identity or paraphrased", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  for (const evidence of [[f.ledger.ref], [f.ledger.ref, "The result was verified."], [f.ledger.ref, "F1 was not verified."]])
    assert.throws(() => accepted(patch(evidence, [f.ledger.ref]), request), /retain every valid reference and authored scientific statement/);
});

test("unknown prefix-looking strings, unknown A aliases and annotated references cannot be discarded", () => {
  const f = fixture();
  for (const unknown of ["F999999", "A999999", `${f.source.ref}: not verified`, `${f.source.ref} `, "numerical failure"]) {
    coverage(f.body).evidence = [f.source.ref, f.ledger.ref, unknown];
    const request = correction(f.request, f.body);
    assert.throws(() => accepted(patch([f.ledger.ref]), request), /retain every valid reference/, unknown);
    if (unknown !== "A999999") accepted(patch([f.ledger.ref, unknown]), request);
  }
});

test("cleanup handles only known identities from other typed directories and invents no cross-type mapping", () => {
  const f = fixture(), wrong = [f.source.ref, rows(f.scientific.planSteps)[0].ref, rows(f.scientific.claims)[0].ref,
    rows(f.scientific.dependencies)[0].ref, rows(f.scientific.obligations)[0].ref];
  coverage(f.body).evidence = [...wrong, f.ledger.ref];
  const request = correction(f.request, f.body), result = accepted(patch([f.ledger.ref]), request);
  assert.equal(rows(rec(rec(result.artifacts[0].content.dataDerivationAssessment).correctionSource).clearedInvalidReferences).length, wrong.length);
  assert.deepEqual(rec(result.artifacts[0].content.analysis).sourceDependencyClosure, rec(f.body.analysis).sourceDependencyClosure);
});

test("known wrong identities do not authorize removing scientific rows or source closure rows", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  const base = patch([f.ledger.ref, adverse], [f.ledger.ref]).patch;
  for (const mutation of [{ ...base, stepResults: [] }, { ...base, analysis: { coverageManifest: [] } },
    { ...base, analysis: { ...base.analysis, sourceDependencyClosure: [] } }])
    assert.throws(() => accepted({ patch: mutation }, request), /cannot erase/);
});

test("format cleanup does not relax required evidence count or scientific support validation", () => {
  const f = fixture(); coverage(f.body).evidence = [f.source.ref]; step(f.body).evidenceIds = [f.source.ref];
  const request = correction(f.request, f.body);
  const result = decodeManualResearchResponse(JSON.stringify(patch([], [])), request);
  assert.ok(manualResearchProtocol.validate(result, request).length > 0, "Empty required evidence must not become a passed result");
});

test("successful mechanical cleanup cannot promote an unresolved selected source into a covered derivation", () => {
  const f = fixture(); misfile(f);
  const ledger = f.request.artifacts.find(row => row.kind === "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded" });
  ledger.sha256 = researchFixtureArtifact(ledger.kind, ledger.content, ledger.stageId, ledger.id).sha256;
  f.request.sourceAssessmentPolicy = SOURCE_ASSESSMENT_BINDING;
  f.request.preparedInput = manualResearchProtocol.prepare(f.request);
  const closure = rows(rec(f.body.analysis).sourceDependencyClosure)[0];
  closure.dependencyRole = "unresolved";
  const request = correction(f.request, f.body);
  const result = decodeManualResearchResponse(JSON.stringify(patch([f.ledger.ref, adverse], [f.ledger.ref])), request);
  const errors = manualResearchProtocol.validate(result, request);
  assert.match(errors.join("\n"), /remains unresolved|cannot be covered/, "Unresolved source support remains a scientific issue after reference spelling is fixed");
  assert.deepEqual(rows(rec(result.artifacts[0].content.analysis).sourceDependencyClosure)[0].dependencyRole, "unresolved");
  assert.equal(step(result.artifacts[0].content).status, step(f.body).status);
});

test("valid scalar science and adverse decision facts still require separate scientific revision", () => {
  const f = fixture(); misfile(f); f.body.issues = [adverse]; const request = correction(f.request, f.body);
  assert.throws(() => accepted({ patch: { ...patch([f.ledger.ref, adverse], [f.ledger.ref]).patch, summary: "Everything passed." } }, request), /must preserve authored summary/);
  assert.throws(() => accepted({ patch: { ...patch([f.ledger.ref, adverse], [f.ledger.ref]).patch, issues: [] } }, request), /preserve the authored issues/);
});

test("saved requests without the new prepared marker retain their old refusal and do not acquire an audit exemption", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  delete request.preparedInput!.responseTemplate.artifactReferenceCorrectionPolicy;
  delete request.preparedInput!.responseTemplate.invalidArtifactReferenceGuidance;
  assert.throws(() => accepted(patch([f.ledger.ref, adverse], [f.ledger.ref]), request), /cannot erase analysis.coverageManifest/);
});

test("unknown or response-authored policy markers cannot turn on the new correction rule", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  request.preparedInput!.responseTemplate.artifactReferenceCorrectionPolicy = "permit_all_deletions";
  assert.throws(() => accepted(patch([f.ledger.ref, adverse], [f.ledger.ref]), request), /policy differs from its prepared binding/);
  delete request.preparedInput!.responseTemplate.artifactReferenceCorrectionPolicy;
  assert.throws(() => accepted({ ...patch([f.ledger.ref, adverse], [f.ledger.ref]), artifactReferenceCorrectionPolicy: DATA_DERIVATION_REFERENCE_CORRECTION_POLICY }, request), /exact bound unaccepted format-repair/);
});

test("reference removal audit is rederived from the exact original values and raw JSON pointers", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  const result = accepted(patch([f.ledger.ref, adverse], [f.ledger.ref]), request);
  const audit = rec(result.artifacts[0].content.dataDerivationAssessment), source = rec(audit.correctionSource);
  rows(source.clearedInvalidReferences)[0].sourceValueSha256 = "0".repeat(64);
  assert.match(manualResearchProtocol.validate(result, request).join(" "), /retention differs/);
});

test("recomputing a mapping hash cannot forge cleanup that drops an originally valid reference", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body);
  const result = accepted(patch([f.ledger.ref, adverse], [f.ledger.ref]), request), content = result.artifacts[0].content;
  step(content).evidenceIds = [f.plan.artifactId];
  const canonical = { ...content }; delete canonical.dataDerivationAssessment;
  rec(content.dataDerivationAssessment).mappedContentSha256 = sha(JSON.stringify(canonical));
  assert.match(manualResearchProtocol.validate(result, request).join(" "), /retain every valid reference/);
});

test("canonical audit protects initially all-valid reference arrays even when their removal audit is empty", () => {
  const f = fixture(); coverage(f.body).evidence = [f.ledger.ref]; step(f.body).evidenceIds = [f.ledger.ref];
  const request = correction(f.request, f.body);
  for (const path of ["coverage", "step"]) {
    const result = accepted({ patch: { read: "all" } }, request), content = result.artifacts[0].content;
    assert.deepEqual(rec(rec(content.dataDerivationAssessment).correctionSource).clearedInvalidReferences, []);
    if (path === "coverage") coverage(content).evidence = [f.plan.artifactId];
    else step(content).evidenceIds = [f.plan.artifactId];
    const canonical = { ...content }; delete canonical.dataDerivationAssessment;
    rec(content.dataDerivationAssessment).mappedContentSha256 = sha(JSON.stringify(canonical));
    assert.match(manualResearchProtocol.validate(result, request).join(" "), /retain every valid reference/, path);
  }
});

test("canonical audit accepts legal all-valid-reference insertion and reordering without inventing removals", () => {
  const f = fixture(); coverage(f.body).evidence = [f.ledger.ref, f.ledger.ref, f.plan.ref, adverse];
  step(f.body).evidenceIds = [f.ledger.ref, f.plan.ref];
  const request = correction(f.request, f.body);
  const result = accepted(patch([f.plan.artifactId, f.ledger.artifactId, adverse, f.ledger.ref, f.plan.ref],
    [f.plan.artifactId, f.plan.ref, f.ledger.artifactId]), request);
  assert.deepEqual(rec(rec(result.artifacts[0].content.dataDerivationAssessment).correctionSource).clearedInvalidReferences, []);
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
});

test("no correction is performed automatically: the API must explicitly remove every wrong-type reference", () => {
  const f = fixture(); misfile(f);
  assert.throws(() => accepted(f.body, f.request), /wrong-type references remain at.*coverageManifest.*stepResults/);
  const request = correction(f.request, f.body);
  assert.throws(() => accepted({ patch: { read: "all" } }, request), /only actually supplied artifact identities/);
  assert.throws(() => accepted(patch([f.ledger.ref, adverse]), request), /only actually supplied artifact identities/);
});

test("a literal artifact identity wins over another directory alias and remains protected", () => {
  const initial = fixture(), literal = String(initial.source.ref);
  const f = fixture(researchFixtureArtifact("external_evidence", { note: "A real artifact with a source-like literal ID." }, "literature_survey", literal));
  const other = rows(f.scientific.planSteps)[0].ref;
  coverage(f.body).evidence = [other, literal, f.ledger.ref];
  const request = correction(f.request, f.body);
  accepted(patch([literal, f.ledger.ref]), request);
  assert.throws(() => accepted(patch([f.ledger.ref]), request), /retain every valid reference/);
});

test("newly selected unread or unknown artifacts and new prose cannot enter through cleanup", () => {
  const extra = researchFixtureArtifact("external_evidence", { note: "Not included in the current read set." }, "literature_survey", "external:not-read");
  const f = fixture(extra); misfile(f);
  const request = correction(f.request, f.body), selected = request.artifacts.filter(a => a.id !== extra.id);
  const prepared = prepareDataDerivationAssessment(request, selected, {});
  request.preparedInput = { ...request.preparedInput!, ...prepared, promptSha256: sha(prepared.prompt), inputBytes: Buffer.byteLength(prepared.prompt), readArtifactIds: selected.map(a => a.id) };
  for (const value of [extra.id, "A999999", "This newly establishes support."])
    assert.throws(() => accepted(patch([f.ledger.ref, adverse, value], [f.ledger.ref]), request), /may add only actually supplied artifact identities/);
});

test("new preparation lists all invalid array indices once and explains the artifact/source distinction at both fields", () => {
  const f = fixture(); misfile(f); const request = correction(f.request, f.body), template = request.preparedInput!.responseTemplate;
  assert.equal(template.artifactReferenceCorrectionPolicy, DATA_DERIVATION_REFERENCE_CORRECTION_POLICY);
  assert.deepEqual(rows(rec(template.invalidArtifactReferenceGuidance).arrays).map(row => row.path), ["analysis.coverageManifest[0].evidence", "stepResults[0].evidenceIds"]);
  for (const row of rows(rec(template.invalidArtifactReferenceGuidance).arrays))
    assert.deepEqual(row.wrongTypeEntries, [{ index: 0, wrongTypes: ["source_entry"] }]);
  const field = (schema: unknown, first: string, array: string) => rec(rec(rec(rec(rec(rec(schema).properties)[first]).properties)[array]).items).properties;
  const compact = rec(rec(field(template.contentSchema, "analysis", "coverageManifest")).evidence);
  const canonical = rec(rec(field(template.canonicalContentSchema, "analysis", "coverageManifest")).evidence);
  assert.match(String(compact.description), /only displayed A aliases or exact supplied artifact IDs/);
  assert.match(String(compact.description), /not F source-entry/);
  assert.equal(canonical.description, undefined);
  const stepFields = rec(rec(rec(rec(template.contentSchema).properties).stepResults).items).properties;
  assert.match(String(rec(rec(stepFields).evidenceIds).description), /only displayed A aliases/);
});

test("the request-only derivation reminder exposes the existing unresolved-source gate without choosing its scientific outcome", () => {
  const f = fixture(), guide = String(rec(f.request.preparedInput!.responseTemplate.fields).derivation);
  assert.match(guide, /selected source marked unresolved/);
  assert.match(guide, /named by the plan or downstreamUses/);
  assert.match(guide, /derived\/source_adopted\/conditional cannot bypass/);
  assert.match(guide, /coverage must not be covered/);
  assert.match(guide, /Scientifically resolve that source use or honestly retain/);
  accepted(f.body, f.request);
});

test("singleton containers retain exact original JSON pointers in the removal audit", () => {
  const f = fixture(); coverage(f.body).evidence = f.source.ref; step(f.body).evidenceIds = f.source.ref;
  f.body.stepResults = step(f.body);
  const request = correction(f.request, f.body);
  const response = { patch: { analysis: { coverageManifest: { "0": { evidence: [f.ledger.ref] } } }, stepResults: { evidenceIds: [f.ledger.ref] } } };
  const content = accepted(response, request).artifacts[0].content;
  assert.deepEqual(rows(rec(rec(content.dataDerivationAssessment).correctionSource).clearedInvalidReferences).map(row => row.sourcePath),
    ["/analysis/coverageManifest/0/evidence", "/stepResults/evidenceIds"]);
});
