import assert from "node:assert/strict";
import test from "node:test";
import { DERIVATION_ASSESSMENT_STAGES, bindDerivationAssessmentContent, derivationAssessmentDirectory,
  resolveDerivationReference, type DerivationReferenceKind } from "../src/v4/derivationAssessmentBindings.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { projectResearchScope } from "../src/v4/scientificScope.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts,
  researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function fixture() {
  const artifacts = [
    researchFixtureArtifact("source_formula_ledger", { equations: [{ id: "equation-one", sourceExactTex: "q=2r" }],
      inlineMathEntries: [{ id: "inline-two" }], statementsAndConstraints: [{ id: "statement-three" }],
      parametersAndQuantities: [{ id: "parameter-four" }],
      reportedTables: [{ id: "table-container-not-source", rows: [{ id: "row-five", cells: [{ value: 3 }] }] }] }),
    researchFixtureArtifact("research_contract_bundle", { claimEvidenceContract: {
      claims: [{ id: "claim-main", role: "central" }],
      dependencies: [{ id: "premise-source", kind: "premise", status: "supported", dependsOn: [] },
        { id: "proof-later", kind: "derivation", status: "unresolved", dependsOn: ["premise-source"] }],
      obligations: [{ id: "obligation-proof", type: "derivation", claimIds: ["claim-main"] }],
    } }),
    researchFixtureArtifact("derivation_plan", { steps: [{ id: "step-alpha", claimIds: ["claim-main"], sourceEntryIds: ["equation-one"] }] }),
    researchFixtureArtifact("data_need_check", { inputs: [{ id: "data-exact", purpose: "comparison", requirement: "optional", availability: "supplied" }] }),
  ];
  return { artifacts, directory: derivationAssessmentDirectory(artifacts, artifacts.map(row => row.id)) };
}

test("complete supplied F/P/C/D/O/N directories copy exact identities and locators without ranking or support changes", () => {
  const { artifacts, directory } = fixture();
  assert.deepEqual(directory.sourceEntries.map(row => row.locator), ["/equations/0", "/inlineMathEntries/0",
    "/parametersAndQuantities/0", "/statementsAndConstraints/0", "/reportedTables/0/rows/0"]);
  assert(!directory.sourceEntries.some(row => row.sourceEntryId === "table-container-not-source"));
  assert.equal(directory.dependencies[1].status, "unresolved");
  assert.equal(directory.dependencies[1].frozenDeclaredStatus, "unresolved");
  assert.equal(directory.dependencies[1].kind, "derivation");
  assert.equal(directory.dataNeeds[0].dataNeedId, "data-exact");
  assert.deepEqual(derivationAssessmentDirectory(artifacts, []).sourceEntries, []);
  assert.deepEqual(derivationAssessmentDirectory(artifacts, [artifacts[0].id]).planSteps, []);
});

test("current directory distinguishes accepted Intake/Review support from the untouched frozen declaration", () => {
  const { artifacts } = fixture();
  const bundle = artifacts.find(a => a.kind === "research_contract_bundle")!;
  const cec = bundle.content.claimEvidenceContract as Record<string, unknown>;
  (cec.dependencies as unknown[]).push({ id: "data-support", kind: "data", status: "unresolved", dependsOn: [] });
  artifacts.push(researchFixtureArtifact("data_intake_validation", { status: "usable", scopeChanges: [
    { kind: "dependency", id: "data-support", status: "supported", evidenceIds: [artifacts[0].id], reason: "Synthetic accepted Intake event only." },
  ] }, "data_intake_validation"));
  artifacts.push(researchFixtureArtifact("derivation_review", { status: "passed", scopeChanges: [
    { kind: "dependency", id: "proof-later", status: "supported", evidenceIds: [artifacts[0].id], reason: "Synthetic accepted Review event only." },
  ] }, "derivation_review"));
  const original = JSON.stringify(artifacts), directory = derivationAssessmentDirectory(artifacts, artifacts.map(a => a.id));
  for (const id of ["data-support", "proof-later"]) {
    const row = directory.dependencies.find(d => d.dependencyId === id)!;
    assert.equal(row.frozenDeclaredStatus, "unresolved"); assert.equal(row.status, "supported");
    assert.equal(row.status, projectResearchScope(artifacts).dependencyStatuses[id]);
  }
  assert.match(directory.dependencyStatusMeaning!, /not new science or support/);
  assert.equal(JSON.stringify(artifacts), original, "Neither original contract nor accepted events are rewritten by the directory");
});

test("current directory keeps invalidation and revoked support adverse without deriving new child support", () => {
  const { artifacts } = fixture();
  artifacts.push(researchFixtureArtifact("derivation_review", { scopeChanges: [
    { kind: "dependency", id: "proof-later", status: "supported", evidenceIds: [artifacts[0].id], reason: "Synthetic accepted event." },
  ] }, "derivation_review"));
  const revoked = researchFixtureArtifact("calculation_need_check", { scopeChanges: [
    { kind: "dependency", id: "proof-later", status: "unresolved", evidenceIds: [], reason: "Synthetic recorded withdrawal of support." },
  ] }, "calculation_need_check");
  artifacts.push(revoked);
  let directory = derivationAssessmentDirectory(artifacts, artifacts.map(a => a.id));
  assert.equal(directory.dependencies.find(d => d.dependencyId === "proof-later")!.status, "unresolved");
  revoked.content.scopeChanges = [{ kind: "dependency", id: "proof-later", status: "invalid", evidenceIds: [], reason: "Synthetic recorded invalidation." }];
  directory = derivationAssessmentDirectory(artifacts, artifacts.map(a => a.id));
  assert.equal(directory.dependencies.find(d => d.dependencyId === "proof-later")!.status, "invalid");
  assert.equal(directory.dependencies.find(d => d.dependencyId === "proof-later")!.frozenDeclaredStatus, "unresolved");
  const initial = fixture().directory;
  assert.equal(initial.dependencies[0].status, "supported");
  assert.equal(initial.dependencies[1].status, "unresolved", "A supported parent never supplies the child's missing support event");
});

test("unread or merely acquired evidence does not enter the supplied current status projection", () => {
  const { artifacts } = fixture(), reads = artifacts.map(a => a.id);
  artifacts.push(researchFixtureArtifact("external_evidence", { record: { accessLevel: "full_text", status: "supported" } }, "data_auto_acquisition"));
  const review = researchFixtureArtifact("derivation_review", { scopeChanges: [
    { kind: "dependency", id: "proof-later", status: "supported", evidenceIds: [artifacts[0].id], reason: "Excluded from this test's read manifest." },
  ] }, "derivation_review");
  artifacts.push(review);
  assert.equal(derivationAssessmentDirectory(artifacts, reads).dependencies[1].status, "unresolved");
  assert.equal(derivationAssessmentDirectory(artifacts, [...reads, review.id]).dependencies[1].status, "supported");
});

test("frozen status view retains the historical directory wire for already prepared requests", () => {
  const { artifacts } = fixture(), reads = artifacts.map(a => a.id);
  const before = derivationAssessmentDirectory(artifacts, reads, "frozen");
  artifacts.push(researchFixtureArtifact("derivation_review", { scopeChanges: [
    { kind: "dependency", id: "proof-later", status: "supported", evidenceIds: [artifacts[0].id], reason: "Synthetic accepted review." },
  ] }, "derivation_review"));
  const frozen = derivationAssessmentDirectory(artifacts, artifacts.map(a => a.id), "frozen");
  assert.deepEqual(frozen, before);
  assert.equal(frozen.dependencyStatusMeaning, undefined);
  assert(!Object.hasOwn(frozen.dependencies[1], "frozenDeclaredStatus"));
  assert.equal(frozen.dependencies[1].status, "unresolved");
  assert.equal(derivationAssessmentDirectory(artifacts, artifacts.map(a => a.id)).dependencies[1].status, "supported");
});

test("real native CNC preparation reflects accepted review support without modifying its frozen contract or science", () => {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "calculation_need_check") break;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    for (const artifact of result.artifacts) artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stageId));
  }
  const original = JSON.stringify(artifacts), request = researchFixtureRequest("calculation_need_check", artifacts);
  request.dataDerivationAssessmentPolicy = { ...DATA_DERIVATION_ASSESSMENT_BINDING };
  request.manualProvider = fixedManualProvider(request.modelId);
  const prepared = manualResearchProtocol.prepare(request);
  const directory = (prepared.responseTemplate.directory as { scientific: ReturnType<typeof derivationAssessmentDirectory> }).scientific;
  const proof = directory.dependencies.find(row => row.dependencyId === "A1")!;
  assert.equal(proof.frozenDeclaredStatus, "unresolved"); assert.equal(proof.status, "supported");
  assert.equal(proof.status, projectResearchScope(artifacts).dependencyStatuses.A1);
  assert.match(prepared.prompt, /dependencyStatusMeaning/);
  assert.equal(JSON.stringify(artifacts), original);
});

test("shared reference resolver supports Data-stage scientific IDs but never swaps reference kinds", () => {
  const { directory } = fixture();
  const expected: Array<[DerivationReferenceKind, string, string]> = [
    ["source", "F1", "equation-one"], ["planStep", "P1", "step-alpha"], ["claim", "C1", "claim-main"],
    ["dependency", "D2", "proof-later"], ["obligation", "O1", "obligation-proof"], ["dataNeed", "N1", "data-exact"],
  ];
  for (const [kind, alias, exact] of expected) {
    assert.equal(resolveDerivationReference(kind, alias, directory), exact);
    assert.equal(resolveDerivationReference(kind, exact, directory), exact);
  }
  assert.throws(() => resolveDerivationReference("dependency", "F1", directory), /unknown or ambiguous/);
  assert.throws(() => resolveDerivationReference("dataNeed", "N999", directory), /unknown or ambiguous/);
  assert.throws(() => resolveDerivationReference("claim", "", directory), /explicit nonempty/);
});

test("directory aliases avoid original IDs across kinds; explicit original IDs retain priority", () => {
  const { artifacts } = fixture();
  artifacts[0].content.equations = [{ id: "F2" }, { id: "F1" }, { id: "P1" }, { id: "D1" }];
  const directory = derivationAssessmentDirectory(artifacts, artifacts.map(row => row.id));
  assert.equal(resolveDerivationReference("source", "F1", directory), "F1");
  assert.equal(directory.planSteps[0].ref, "P2");
  assert.equal(resolveDerivationReference("planStep", "P2", directory), "step-alpha");
  assert.equal(directory.dependencies[0].ref, "D2");
  for (const row of directory.sourceEntries)
    assert.equal(resolveDerivationReference("source", row.ref, directory), row.sourceEntryId);
});

test("ambiguous accepted source/authority identities do not silently collapse into one directory row", () => {
  const { artifacts } = fixture();
  artifacts[0].content.inlineMathEntries = [{ id: "equation-one" }];
  assert.throws(() => derivationAssessmentDirectory(artifacts, artifacts.map(row => row.id)), /Ambiguous F/);
  const fresh = fixture().artifacts;
  assert.throws(() => derivationAssessmentDirectory([...fresh, fresh[0]], fresh.map(row => row.id)), /Ambiguous supplied artifact/);
});

test("plan binder adds only missing collision-free IDs and translates explicitly authored reference lists", () => {
  const { directory } = fixture();
  const content = { summary: "No science may be invented.", steps: [
    { objective: "First authored objective", assumptionIds: "D1", sourceEntryIds: "F1", claimIds: "C1" },
    { id: "P1", objective: "Second authored objective", assumptionIds: ["proof-later"], sourceEntryIds: [], claimIds: ["claim-main"] },
  ] };
  const before = structuredClone(content), result = bindDerivationAssessmentContent("derivation_plan", content, directory);
  const steps = result.steps as Array<Record<string, unknown>>;
  assert.deepEqual(content, before);
  assert.deepEqual(steps.map(row => row.id), ["P2", "P1"]);
  assert.deepEqual(steps[0].assumptionIds, ["premise-source"]);
  assert.deepEqual(steps[0].sourceEntryIds, ["equation-one"]);
  assert.deepEqual(steps[0].claimIds, ["claim-main"]);
  assert.equal(steps[0].method, undefined);
  assert.equal(steps[0].successCriterion, undefined);
  assert.equal(result.fatalPremiseChecks, undefined);
  assert.throws(() => bindDerivationAssessmentContent("derivation_plan", { steps: [{ id: "same" }, { id: "same" }] }, directory), /Duplicate authored/);
});

test("execution binds only explicitly supplied steps and selected-source locators, not coverage or scientific statuses", () => {
  const { directory } = fixture();
  const content = { analysis: { title: "Authored proof", sourceDependencyClosure: [
    { sourceEntryId: "F1", dependencyRole: "unresolved", reason: "Actual unresolved premise", downstreamUses: "P1" },
  ], coverageManifest: [{ planStepId: "P1", status: "unresolved", unresolvedReason: "Actual missing premise", evidence: [] }],
  sourceRegressionManifest: [{ quantityOrBehavior: "Authored baseline", referenceType: "not_available", status: "unresolved" }] },
  stepResults: [{ planStepId: "P1", status: "unresolved", fullArgument: "Cannot derive without the named premise.", claimIds: "C1" }] };
  const before = structuredClone(content), result = bindDerivationAssessmentContent("derivation_execution", content, directory);
  const analysis = result.analysis as Record<string, unknown>;
  const closure = (analysis.sourceDependencyClosure as Array<Record<string, unknown>>)[0];
  assert.deepEqual(content, before);
  assert.equal(analysis.stage, "derivation_execution");
  assert.equal(analysis.serializationStatus, undefined);
  assert.equal(analysis.derivation, undefined);
  assert.equal(analysis.continuationItems, undefined);
  assert.equal(closure.sourceEntryId, "equation-one");
  assert.equal(closure.sourceLocator, "/equations/0");
  assert.deepEqual(closure.downstreamUses, ["step-alpha"]);
  assert.equal(closure.dependencyRole, "unresolved");
  assert.equal((analysis.coverageManifest as Array<Record<string, unknown>>)[0].status, "unresolved");
  assert.equal((analysis.sourceRegressionManifest as Array<Record<string, unknown>>)[0].targetId, "REG1");
  assert.equal((result.stepResults as Array<Record<string, unknown>>)[0].status, "unresolved");
});

test("read-all or parseable JSON cannot declare complete proof, fabricate missing closure rows or upgrade unresolved sources", () => {
  const { directory } = fixture();
  const result = bindDerivationAssessmentContent("derivation_execution", { read: "all", analysis: {},
    stepResults: [{ planStepId: "P1", status: "derived" }] }, directory);
  assert.deepEqual(result.analysis, { stage: "derivation_execution" });
  assert.equal(result.scopeChanges, undefined);
  assert.equal((result.stepResults as Array<Record<string, unknown>>)[0].claimIds, undefined);
  assert.throws(() => bindDerivationAssessmentContent("derivation_execution", { analysis: { stage: "manuscript_draft" } }, directory), /conflicts/);
  const explicit = bindDerivationAssessmentContent("derivation_execution", { analysis: { serializationStatus: "needs_continuation",
    sourceDependencyClosure: [{ sourceEntryId: "F1", sourceLocator: "Authored exact source explanation", downstreamUses: [] }] } }, directory);
  const analysis = explicit.analysis as Record<string, unknown>;
  assert.equal(analysis.serializationStatus, "needs_continuation", "The unchanged canonical validator rejects this; binder never silently claims complete");
  assert.equal((analysis.sourceDependencyClosure as Array<Record<string, unknown>>)[0].sourceLocator, "Authored exact source explanation");
});

test("review binder preserves failed review and explicit reviewer provenance without inventing qualification or support", () => {
  const { directory } = fixture();
  const content = { status: "failed", reviewMode: "independent_reviewer", reviewerIdentity: "unverified-reviewer",
    reviewedArtifactIds: ["authored-reviewed-id"], checks: [{ subjectId: "P1", status: "failed", finding: "Authored adverse finding" }],
    planStepAssessments: [{ planStepId: "P1", algebra: "incorrect", targetConsequence: "invalidates" }],
    scopeChanges: [{ kind: "dependency", id: "D2", status: "unresolved", reason: "Not independently established", evidenceIds: [] }] };
  const result = bindDerivationAssessmentContent("derivation_review", content, directory);
  assert.equal(result.status, "failed");
  assert.equal(result.reviewMode, "independent_reviewer");
  assert.equal(result.reviewerIdentity, "unverified-reviewer");
  assert.deepEqual(result.reviewedArtifactIds, content.reviewedArtifactIds);
  assert.deepEqual((result.checks as Array<Record<string, unknown>>)[0], { id: "CHECK1", subjectId: "step-alpha", status: "failed", finding: "Authored adverse finding" });
  assert.equal((result.scopeChanges as Array<Record<string, unknown>>)[0].id, "proof-later");
  assert.equal((result.scopeChanges as Array<Record<string, unknown>>)[0].status, "unresolved");
  const empty = bindDerivationAssessmentContent("derivation_review", {}, directory);
  assert.deepEqual(empty, {});
});

test("review global subjects are not confused with scientific identities and existing check IDs stay fixed", () => {
  const { directory } = fixture();
  const result = bindDerivationAssessmentContent("derivation_review", { checks: [
    { id: "CHECK2", subjectId: "whole_proof", status: "passed" },
    { subjectId: "D2", status: "unresolved" },
    { subjectId: "claim-main", status: "not_applicable" },
  ] }, directory);
  const checks = result.checks as Array<Record<string, unknown>>;
  assert.deepEqual(checks.map(row => row.id), ["CHECK2", "CHECK3", "CHECK4"]);
  assert.deepEqual(checks.map(row => row.subjectId), ["whole_proof", "proof-later", "claim-main"]);
});

test("CNC binds declared calculation/claim/data/obligation IDs without deciding whether numerical work is necessary", () => {
  const { directory } = fixture();
  const result = bindDerivationAssessmentContent("calculation_need_check", { status: "blocked", calculations: [
    { objective: "Authored comparison", claimIds: "C1", requiredDataNeedIds: "N1", executionRole: "diagnostic_only" },
  ], unresolvedObligations: "O1", nonNumericalEvidenceIds: ["A1"],
  scopeChanges: [{ kind: "claim", id: "C1", status: "blocked", reason: "Missing evidence", evidenceIds: [] }] }, directory);
  assert.equal(result.status, "blocked");
  const calculation = (result.calculations as Array<Record<string, unknown>>)[0];
  assert.equal(calculation.id, "CALC1");
  assert.deepEqual(calculation.claimIds, ["claim-main"]);
  assert.deepEqual(calculation.requiredDataNeedIds, ["data-exact"]);
  assert.equal(calculation.executionRole, "diagnostic_only");
  assert.equal(calculation.acceptanceCriterion, undefined);
  assert.deepEqual(result.unresolvedObligations, ["obligation-proof"]);
  assert.deepEqual(result.nonNumericalEvidenceIds, ["A1"], "Artifact aliases belong to the common native wrapper");
  assert.equal((result.scopeChanges as Array<Record<string, unknown>>)[0].id, "claim-main");
  assert.deepEqual(bindDerivationAssessmentContent("calculation_need_check", {}, directory), {});
});

test("missing IDs are not repaired by invented steps, dropped obligations, default source roles or fabricated review metadata", () => {
  const { directory } = fixture();
  assert.throws(() => bindDerivationAssessmentContent("derivation_execution", { stepResults: [{ planStepId: "unknown" }] }, directory), /unknown or ambiguous/);
  assert.throws(() => bindDerivationAssessmentContent("calculation_need_check", { unresolvedObligations: ["unknown"] }, directory), /unknown or ambiguous/);
  assert.throws(() => bindDerivationAssessmentContent("derivation_plan", { steps: [{ assumptionIds: ["F1"] }] }, directory), /unknown or ambiguous/);
  assert.throws(() => bindDerivationAssessmentContent("data_contract", {}, directory), /Data stages can reuse/);
});

for (const stageId of DERIVATION_ASSESSMENT_STAGES) {
  test(`${stageId}: complete canonical scientific fixture survives binding and unchanged stage validator`, () => {
    const artifacts = researchFixtureInitialArtifacts();
    for (const current of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
      const result = providedResearchTestResult(researchFixtureRequest(current, artifacts));
      const content = result.artifacts[0].content;
      if (current === stageId) {
        const directory = derivationAssessmentDirectory(artifacts, artifacts.map(row => row.id));
        const bound = bindDerivationAssessmentContent(stageId, content, directory);
        assert.deepEqual(bound, content);
        assert.deepEqual(validateResearchStageContent(stageId, bound, { artifacts, readArtifactIds: artifacts.map(row => row.id) }), []);
        return;
      }
      artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, content, current));
    }
    assert.fail("Stage fixture not reached");
  });
}
