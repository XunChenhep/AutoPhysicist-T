import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent, researchEvidenceAccessLevel, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { programmingSourceBindingIssues } from "../src/v4/scientificEvidenceIntegrity.js";
import { researchRequiredInputKinds } from "../src/v4/researchRequiredInputs.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact } from "../src/v4/types.js";

type Case = { content: Record<string, unknown>; context: ResearchValidationContext };
const rehash = (artifact: V4Artifact) => { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256; };
function fixture(target = "derivation_execution"): Case {
  const artifacts = researchFixtureInitialArtifacts();
  const ledger = artifacts.find(artifact => artifact.kind === "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded",
    equations: [{ id: "E1", sourceChunkId: "chunk-1", sourceExactTex: "q=2r", assessmentStatus: "unassessed" },
      { id: "E-unused", sourceChunkId: "chunk-1", sourceExactTex: "s=7t", assessmentStatus: "unassessed" }],
    inlineMathEntries: [{ id: "I-unused", sourceChunkId: "chunk-1", sourceExactTex: "r", assessmentStatus: "unassessed" }] });
  rehash(ledger);
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    const request = researchFixtureRequest(stageId, artifacts), result = providedResearchTestResult(request), content = result.artifacts[0].content;
    if (stageId === "derivation_plan") rows(content.steps)[0].sourceEntryIds = ["E1"];
    if (stageId === "derivation_execution") rec(content.analysis).sourceDependencyClosure = rows(rec(content.analysis).sourceDependencyClosure).filter(row => row.sourceEntryId === "E1");
    if (stageId === "programming_plan") for (const algorithm of rows(content.algorithms))
      algorithm.sourceBindings = [{ artifactId: ledger.id, sha256: ledger.sha256, locator: "/equations/0" }];
    if (stageId === target) return { content, context: { artifacts, readArtifactIds: artifacts.map(artifact => artifact.id),
      sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING, allowEvidenceIntegrity: true, allowSupplementaryOutputs: true } };
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, content, stageId));
  }
  throw new Error(`Unsupported synthetic selected-source fixture stage ${target}.`);
}
const upstream = (f: Case, kind: string) => f.context.artifacts.find(artifact => artifact.kind === kind)!;
const validate = (f: Case, stageId = "derivation_execution") => validateResearchStageContent(stageId, f.content, f.context);

test("bound Literature accepts its valid Digest/Intake without inventing a Ledger prerequisite; legacy remains exact", () => {
  const request = { stageId: "literature_survey", artifacts: researchFixtureInitialArtifacts().filter(artifact => artifact.kind !== "source_formula_ledger") };
  assert.deepEqual(researchRequiredInputKinds(request), ["source_resolution_digest", "source_formula_ledger", "reference_intake"]);
  assert.deepEqual(researchRequiredInputKinds({ ...request, sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING }), ["source_resolution_digest", "reference_intake"]);
  const present = { ...request, artifacts: researchFixtureInitialArtifacts(), sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING };
  assert.deepEqual(researchRequiredInputKinds(present), ["source_resolution_digest", "reference_intake", "source_formula_ledger"]);
});

test("new selected-source execution assesses only planned/actually used entries without altering the full unassessed catalog", () => {
  const f = fixture(), before = structuredClone(f);
  assert.deepEqual(validate(f), []);
  assert.deepEqual(f, before);
  assert.equal(rows(upstream(f, "source_formula_ledger").content.equations)[0].assessmentStatus, "unassessed");
});

test("an authored new schema alone cannot enable sparse closure and a bound request cannot reinterpret a legacy Ledger", () => {
  const unbound = fixture(); delete unbound.context.sourceAssessmentPolicy;
  assert.match(validate(unbound).join(" "), /E-unused.*I-unused/);
  const legacy = fixture(); delete upstream(legacy, "source_formula_ledger").content.schemaVersion;
  assert.match(validate(legacy).join(" "), /E-unused.*I-unused/);
});

test("omitted planned source and unknown actual-use source remain rejected", () => {
  const omitted = fixture(); rec(omitted.content.analysis).sourceDependencyClosure = [];
  assert.match(validate(omitted).join(" "), /E1/);
  const unknown = fixture(), closure = rows(rec(unknown.content.analysis).sourceDependencyClosure);
  closure.push({ ...structuredClone(closure[0]), sourceEntryId: "invented-source" });
  rec(unknown.content.analysis).sourceDependencyClosure = closure;
  assert.match(validate(unknown).join(" "), /Selected source closure must be distinct accepted IDs; unknown \["invented-source"\]/);
});

test("actual extra known source use can be assessed in existing execution without revising the plan or Source", () => {
  const f = fixture(), closure = rows(rec(f.content.analysis).sourceDependencyClosure);
  closure.push({ ...structuredClone(closure[0]), sourceEntryId: "E-unused", reason: "The test author explicitly selected this extra source while checking the same step." });
  rec(f.content.analysis).sourceDependencyClosure = closure;
  assert.deepEqual(validate(f), []);
  assert.deepEqual(rows(upstream(f, "derivation_plan").content.steps)[0].sourceEntryIds, ["E1"]);
});

test("unresolved selected source blocks its dependent derived/conditional status and covered manifest but honest unresolved work is retainable", () => {
  const f = fixture(), analysis = rec(f.content.analysis), row = rows(analysis.sourceDependencyClosure)[0];
  row.dependencyRole = "unresolved";
  assert.match(validate(f).join(" "), /cannot be derived, source_adopted or conditional/);
  rows(f.content.stepResults)[0].status = "conditional";
  assert.match(validate(f).join(" "), /cannot be derived, source_adopted or conditional/);
  rows(f.content.stepResults)[0].status = "unresolved";
  Object.assign(rows(analysis.coverageManifest)[0], { status: "unresolved", unresolvedReason: "The selected premise was not resolved." });
  assert.deepEqual(validate(f), []);
});

test("selected-use assessment needs explicit locator and actual uses; not_applicable cannot conceal actual usage", () => {
  const f = fixture(), row = rows(rec(f.content.analysis).sourceDependencyClosure)[0];
  row.sourceLocator = "";
  assert.match(validate(f).join(" "), /actual locator/);
  row.sourceLocator = "ledger:E1"; row.downstreamUses = [];
  assert.match(validate(f).join(" "), /downstream step uses/);
  row.downstreamUses = ["D-1"]; row.dependencyRole = "not_applicable";
  assert.match(validate(f).join(" "), /not_applicable while declaring actual/);
});

test("a fresh passed review cannot validate an unresolved selected premise hidden behind a derived result", () => {
  const f = fixture("derivation_review");
  const execution = upstream(f, "derivation_execution");
  rows(rec(execution.content.analysis).sourceDependencyClosure)[0].dependencyRole = "unresolved"; rehash(execution);
  assert.match(validate(f, "derivation_review").join(" "), /remains unresolved/);
});

test("catalog-only Source remains non-numeric evidence, and selected assessed use plus fresh review permits programming without rewriting its unassessed label", () => {
  const f = fixture("programming_plan"), before = structuredClone(f);
  assert.deepEqual(validate(f, "programming_plan"), []);
  assert.deepEqual(f, before);
  const ledger = upstream(f, "source_formula_ledger");
  assert.equal(researchEvidenceAccessLevel(ledger), "none");
  ledger.content.accessLevel = "numeric_payload";
  assert.equal(researchEvidenceAccessLevel(ledger), "none");
});

test("actual conditional selected-source assessment can enter its declared numerical test without inventing computation support", () => {
  const f = fixture("programming_plan"), execution = upstream(f, "derivation_execution");
  rows(execution.content.stepResults)[0].status = "conditional"; rehash(execution);
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
});

test("selected use honors the existing immutable corrected-proof projection without requiring its later ID in the earlier final review", () => {
  const f = fixture("programming_plan"), original = upstream(f, "derivation_execution"), review = upstream(f, "derivation_review");
  const candidate = researchFixtureArtifact("derivation_revision_candidate", { originalArtifactId: original.id, originalSha256: original.sha256,
    content: { ...structuredClone(original.content), summary: "Complete synthetic corrected proof; same selected source." } },
  "derivation_review", "derivation_review:revision_candidate");
  (review.content.reviewedArtifactIds as string[]).push(candidate.id); rehash(review);
  const proof = researchFixtureArtifact("reviewed_derivation", structuredClone(rec(candidate.content.content)), "derivation_review");
  const binding = researchFixtureArtifact("derivation_accepted_version", { schemaVersion: "v4-derivation-accepted-version-v1",
    candidateId: candidate.id, candidateSha256: candidate.sha256, proofId: proof.id, proofSha256: proof.sha256,
    reviewId: review.id, reviewSha256: review.sha256, originalArtifactId: original.id, originalSha256: original.sha256 },
  "derivation_review", "derivation_review:accepted_version");
  binding.author = "local_mechanical";
  f.context.artifacts = [...f.context.artifacts, candidate, proof, binding];
  f.context.readArtifactIds = f.context.artifacts.map(artifact => artifact.id);
  assert.equal((review.content.reviewedArtifactIds as string[]).includes(proof.id), false);
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
  assert.deepEqual(upstream(f, "derivation_execution"), original);
});

test("catalog pointer, source annotation or container presence cannot replace a current fresh reviewed selected-use assessment", () => {
  for (const modification of ["unused", "container", "annotation", "unread", "review-failed", "review-not-fresh", "hash", "invalid-premise"] as const) {
    const f = fixture("programming_plan"), ledger = upstream(f, "source_formula_ledger");
    const binding = rows(rows(f.content.algorithms)[0].sourceBindings)[0];
    if (modification === "unused") binding.locator = "/equations/1";
    if (modification === "container") binding.locator = "/equations";
    if (modification === "annotation") {
      rows(ledger.content.equations)[1].assessmentStatus = "assessed"; rehash(ledger);
      binding.sha256 = ledger.sha256; binding.locator = "/equations/1";
    }
    if (modification === "unread") f.context.readArtifactIds = f.context.readArtifactIds.filter(id => id !== upstream(f, "derivation_execution").id);
    if (modification === "review-failed" || modification === "review-not-fresh") {
      const review = upstream(f, "derivation_review");
      if (modification === "review-failed") review.content.status = "failed";
      else review.content.reviewMode = "same_context_author";
      rehash(review);
    }
    if (modification === "hash") upstream(f, "derivation_execution").sha256 = "0".repeat(64);
    if (modification === "invalid-premise") {
      const execution = upstream(f, "derivation_execution"); rows(execution.content.stepResults)[0].status = "invalid_premise"; rehash(execution);
    }
    assert.match(programmingSourceBindingIssues(f.content, f.context).join(" "), /sparse Source binding|actual selected-use derivation|No sourceBindings entry/, modification);
  }
});

test("new catalog guards do not change historical programming source bindings", () => {
  const f = fixture("programming_plan"), binding = rows(rows(f.content.algorithms)[0].sourceBindings)[0];
  delete f.context.sourceAssessmentPolicy; binding.locator = "/equations/1";
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
});

test("source formulas cannot be laundered through an unresolved or unreviewed derivation output pointer", () => {
  for (const scenario of ["valid", "conditional", "unresolved", "failed-review", "unread-review", "unresolved-source"] as const) {
    const f = fixture("programming_plan"), execution = upstream(f, "derivation_execution"), review = upstream(f, "derivation_review");
    if (scenario === "conditional" || scenario === "unresolved") {
      rows(execution.content.stepResults)[0].status = scenario; rehash(execution);
    }
    if (scenario === "failed-review") { review.content.status = "failed"; rehash(review); }
    if (scenario === "unread-review") f.context.readArtifactIds = f.context.readArtifactIds.filter(id => id !== review.id);
    if (scenario === "unresolved-source") {
      rows(rec(execution.content.analysis).sourceDependencyClosure)[0].dependencyRole = "unresolved"; rehash(execution);
    }
    rows(f.content.algorithms)[0].sourceBindings = [{ artifactId: execution.id, sha256: execution.sha256, locator: "/analysis/equations/0" }];
    const issues = programmingSourceBindingIssues(f.content, f.context);
    if (scenario === "valid" || scenario === "conditional") assert.deepEqual(issues, [], scenario);
    else assert.match(issues.join(" "), /derivation binding|unresolved\/invalid|actual selected-use derivation|No sourceBindings entry/, scenario);
  }
});

test("exact derivation step binding assesses its selected sources without requiring unrelated catalog entries", () => {
  const f = fixture("programming_plan"), execution = upstream(f, "derivation_execution");
  rows(execution.content.stepResults)[0].status = "conditional"; rehash(execution);
  rows(f.content.algorithms)[0].sourceBindings = [{ artifactId: execution.id, sha256: execution.sha256, locator: "/stepResults/0/fullArgument" }];
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
  assert.equal(rows(upstream(f, "source_formula_ledger").content.equations)[1].assessmentStatus, "unassessed");
});

test("canonical source-bound statements from non-TeX input can be assessed later; raw authoring notes never gain that authority", () => {
  const f = fixture("programming_plan"), ledger = upstream(f, "source_formula_ledger");
  ledger.content.statementsAndConstraints = [{ id: "S-source", sourceChunkId: "chunk-1", sourceLocation: "chunk-1",
    statement: "The supplied text states the synthetic exact relation q=2r.", assessmentStatus: "assessed", scientificReview: "not_performed" }];
  ledger.content.sourceAuthoring = { notes: [{ ref: "C1", text: "Original raw API note; not the admitted scientific locator." }] }; rehash(ledger);
  const plan = upstream(f, "derivation_plan"); rows(plan.content.steps)[0].sourceEntryIds = ["S-source"]; rehash(plan);
  const execution = upstream(f, "derivation_execution");
  Object.assign(rows(rec(execution.content.analysis).sourceDependencyClosure)[0], { sourceEntryId: "S-source", sourceLocator: "chunk-1" }); rehash(execution);
  const algorithm = rows(f.content.algorithms)[0];
  algorithm.sourceBindings = [{ artifactId: ledger.id, sha256: ledger.sha256, locator: "/statementsAndConstraints/0" }];
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
  algorithm.sourceBindings = [{ artifactId: execution.id, sha256: execution.sha256, locator: "/stepResults/0/fullArgument" }];
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
  algorithm.sourceBindings = [{ artifactId: ledger.id, sha256: ledger.sha256, locator: "/sourceAuthoring/notes/0" }];
  assert.match(programmingSourceBindingIssues(f.content, f.context).join(" "), /raw authoring note/);
});

test("actual native Programming Plan preparation exposes its source-binding guard beside the response shape without adding source-entry response fields", () => {
  const f = fixture("programming_plan"), request = researchFixtureRequest("programming_plan", [...f.context.artifacts]);
  request.sourceAssessmentPolicy = SOURCE_ASSESSMENT_BINDING;
  request.evidenceIntegrityPolicy = EVIDENCE_INTEGRITY_BINDING;
  request.manualProvider = { modelId: request.modelId, contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
  const prepared = manualResearchProtocol.prepare(request), catalog = rec(prepared.responseTemplate.mechanicalReferenceCatalog);
  assert.deepEqual(catalog.referenceFields, []);
  assert.deepEqual(catalog.bindingFields, ["content.algorithms[].sourceBindings"]);
  assert.equal(catalog.sourceLedgerArtifactId, upstream(f, "source_formula_ledger").id);
  assert.match(String(catalog.programmingBindingRule), /\/equations\/<index>/);
  assert.match(String(catalog.programmingBindingRule), /\/statementsAndConstraints\/<index>/);
  assert.match(String(catalog.programmingBindingRule), /passed fresh-context review/);
  assert.match(String(catalog.programmingBindingRule), /derivation_execution.*does not bypass/);
  assert.match(String(catalog.programmingBindingRule), /blocks every binding to this Ledger/);
  assert(prepared.prompt.includes("programmingBindingRule"));
  assert(prepared.prompt.includes("content.algorithms[].sourceBindings"));
  assert.deepEqual(prepared.responseTemplate.contentSchema, researchStageSchema("programming_plan", false, true).content);
  assert.equal(JSON.stringify(prepared.responseTemplate.contentSchema).includes('"sourceEntryIds"'), false);
});

test("actual historical Programming Plan preparation does not acquire the native source-binding directory", () => {
  const f = fixture("programming_plan"), request = researchFixtureRequest("programming_plan", [...f.context.artifacts]);
  request.evidenceIntegrityPolicy = EVIDENCE_INTEGRITY_BINDING;
  request.manualProvider = { modelId: request.modelId, contextTokens: 1_000_000, maxOutputTokens: 384_000, safetyTokens: 32_000 };
  const prepared = manualResearchProtocol.prepare(request);
  assert.equal(Object.hasOwn(prepared.responseTemplate, "mechanicalReferenceCatalog"), false);
  assert.equal(prepared.prompt.includes("programmingBindingRule"), false);
  assert.equal(Object.hasOwn(prepared.responseTemplate, "sourceAssessmentBoundary"), false);
  assert.deepEqual(prepared.responseTemplate.contentSchema, researchStageSchema("programming_plan", false, true).content);
});
