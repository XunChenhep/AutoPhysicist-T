import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS, researchAllowedContentKeys } from "../src/v4/scientificSchemas.js";
import { validateResearchStageContent, validateResearchStageDisposition, validateResearchValue, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { researchRecord as rec, researchRows as rows, projectResearchScope } from "../src/v4/scientificScope.js";
import { stageContract } from "../src/v4/contract.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest, researchFixtureVerifiedIds } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";
import { executionHash } from "../src/v4/programPackage.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { intakeManualSource, manualSourceContext, materializeManualSource, validateManualSource } from "../src/v4/manualSourceStages.js";
import { providedSourceTestResult, PROVIDED_SOURCE_TEST_TEXT } from "./helpers/v4ProvidedSourceFixture.js";

interface StageCase { request: V4ProviderRequest; result: V4StageResult; context: ResearchValidationContext }
function chain(computational = true): Map<string, StageCase> {
  const artifacts = researchFixtureInitialArtifacts(); const cases = new Map<string, StageCase>();
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (!computational && ["programming_plan", "program_data_preparation", "program_execution", "computation_review"].includes(stage)) continue;
    if (stage === "program_execution") artifacts.push(researchFixtureReceipt(artifacts));
    const request = researchFixtureRequest(stage, structuredClone(artifacts));
    const result = providedResearchTestResult(request, { calculationRequired: computational });
    const context = { artifacts: request.artifacts, readArtifactIds: request.artifacts.map(x => x.id), verifiedExternalEvidenceIds: researchFixtureVerifiedIds(request.artifacts) };
    cases.set(stage, { request, result, context });
    const output = result.artifacts[0]; artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  return cases;
}
const cases = chain();
function check(stage: string, mutate: (content: Record<string, unknown>, item: StageCase) => void): string[] {
  const item = structuredClone({ ...cases.get(stage)!, request: undefined }) as unknown as StageCase;
  mutate(item.result.artifacts[0].content, item);
  return validateResearchStageContent(stage, item.result.artifacts[0].content, item.context);
}

test("21 explicit scientific descriptors match registry atomic artifact kinds; not mock id/title contracts", () => {
  assert.equal(Object.keys(RESEARCH_STAGE_SCHEMAS).length, 21);
  for (const [stage, schema] of Object.entries(RESEARCH_STAGE_SCHEMAS)) {
    assert.deepEqual([schema.artifactKind], stageContract(stage).requiredArtifactKinds);
    assert.ok(schema.scientificInstructions.length);
    assert.equal(schema.content.additionalProperties, false);
    assert.deepEqual(researchAllowedContentKeys(stage), Object.keys(schema.content.properties!));
  }
  assert.equal(Object.isFrozen(RESEARCH_STAGE_SCHEMAS.idea_generation.content), true);
});
for (const [stage, item] of cases) test(`structured synthetic ${stage} fixture passes complete content/disposition contract, without certifying real science`, () => {
  assert.deepEqual(validateResearchStageContent(stage, item.result.artifacts[0].content, item.context), []);
  assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
});
test("legitimate non-numerical branch reaches candidate structure with no fabricated program artifacts", () => {
  const short = chain(false);
  assert.equal(short.size, 17);
  for (const [stage, item] of short) {
    assert.deepEqual(validateResearchStageContent(stage, item.result.artifacts[0].content, item.context), [], stage);
    assert.deepEqual(validateResearchStageDisposition(item.result, item.context), [], stage);
  }
});
test("declared schemas reject unknown science fields, upstream-route smuggling and non-finite/deep values", () => {
  assert.match(check("idea_generation", c => { c.repairRoute = "Research Contract"; }).join(" "), /not a declared/);
  assert.match(validateResearchValue(Infinity, { type: "number" }).join(" "), /finite/);
  assert.match(validateResearchValue([], { type: "array" }, "content", 65).join(" "), /depth/);
});
test("five-board count, IDs and exact ledger references cannot drift", () => {
  assert.match(check("idea_generation", c => { (c.candidates as unknown[]).pop(); }).join(" "), /number of items/);
  assert.match(check("idea_generation", c => { rows(c.candidates)[1].id = "I1"; }).join(" "), /repeated \["I1"\]/);
  assert.match(check("idea_generation", c => { rows(c.candidates)[0].sourceEntryIds = ["invented-E42"]; }).join(" "), /unknown/);
});
test("novelty covers all five and cannot convert metadata to full text or no-live to live", () => {
  assert.match(check("novelty_context_check", c => { rows(c.assessments)[4].candidateId = "other"; }).join(" "), /exact accepted/);
  assert.match(check("novelty_context_check", (_c, item) => { const m = item.context.artifacts.find(x => x.id === "external:method")!; rec(m.content.record).accessLevel = "metadata"; }).join(" "), /higher access/);
  assert.match(check("novelty_context_check", c => { c.searchCoverage = "live_receipt_verified"; }).join(" "), /actually verified retrieval/);
});
test("selection accepts one to three same-board candidates only and never hard-excluded candidates", () => {
  assert.match(check("idea_confirmation", c => { c.selectedCandidateIds = ["I1", "I2", "I3", "I4"]; }).join(" "), /number of items/);
  assert.match(check("idea_confirmation", c => { c.selectedCandidateIds = ["new-board-idea"]; }).join(" "), /unknown/);
  assert.match(check("idea_confirmation", (_c, item) => { rows(item.context.artifacts.find(x => x.kind === "novelty_context_check")!.content.assessments)[0].status = "excluded"; }).join(" "), /Excluded/);
  for (const count of [2, 3]) {
    const item = structuredClone({ result: cases.get("idea_confirmation")!.result, context: cases.get("idea_confirmation")!.context });
    const c = item.result.artifacts[0].content;
    c.selectedCandidateIds = Array.from({ length: count }, (_, i) => `I${i + 1}`);
    c.contributionRoles = (c.selectedCandidateIds as string[]).map(candidateId => ({ candidateId, contribution: "One necessary part of the same synthetic question." }));
    c.rejectedAlternatives = [1, 2, 3, 4, 5].filter(n => n > count).map(n => ({ candidateId: `I${n}`, reason: "Not needed." }));
    assert.deepEqual(validateResearchStageContent("idea_confirmation", c, item.context), []);
  }
});
test("atomic Target exact-novelty/CEC binding rejects model drift, changed question and premature computation support", () => {
  assert.match(check("research_target_contract", c => { rec(rec(c.targetNovelty).assessedTarget).model = "Different physical model"; }).join(" "), /complete target/);
  assert.match(check("research_target_contract", c => { rec(c.claimEvidenceContract).targetQuestion = "Changed central goal"; }).join(" "), /exactly bind/);
  assert.match(check("research_target_contract", c => { rows(rec(c.claimEvidenceContract).dependencies).find(x => x.id === "X1")!.status = "supported"; }).join(" "), /predeclared supported/);
});
test("read coverage requires actual complete inputs and rejects catalog-only or invented evidence", () => {
  assert.match(check("derivation_review", (_c, item) => { item.context.readArtifactIds = ["source_formula_ledger:source_formula_ledger"]; }).join(" "), /not actually supplied/);
  assert.match(check("idea_generation", c => { rows(c.candidates)[0].sourceEntryIds = ["metadata-only-source"]; }).join(" "), /unknown/);
});
test("data obligation coverage remains exact, no data needed never means missing a declared dataset", () => {
  assert.match(check("data_need_check", c => { (c.obligationCoverage as unknown[]).pop(); }).join(" "), /exact accepted/);
  assert.match(check("data_need_check", c => { c.inputs = [{ id: "D1", obligationIds: ["R1"], purpose: "fit", description: "Missing observations.", requirement: "central", availability: "unresolved", evidenceIds: [] }]; }).join(" "), /must not hide/);
});
test("complete derivation closure includes every actual ledger item and step without fabricated source pass", () => {
  assert.match(check("derivation_execution", c => { rec(c.analysis).sourceDependencyClosure = []; }).join(" "), /ledger|Ledger/);
  assert.match(check("derivation_execution", c => { rows(rec(c.analysis).sourceDependencyClosure)[0].sourceEntryId = "unknown"; }).join(" "), /exact accepted/);
  assert.match(check("derivation_execution", c => { rows(c.stepResults)[0].status = "unresolved"; }).join(" "), /Unresolved step/);
});
test("correct negative proof is preserved as failed target review, never pass by algebra alone", () => {
  assert.match(check("derivation_review", c => { rows(c.planStepAssessments)[0].targetConsequence = "invalidates"; }).join(" "), /unchanged target/);
  const item = cases.get("derivation_review")!; const result = structuredClone(item.result);
  result.artifacts[0].content.status = "failed"; result.artifacts[0].content.blockingIssues = ["Source premise invalid."];
  assert.match(validateResearchStageDisposition(result, item.context).join(" "), /Nonpass/);
  result.disposition = "close_invalid_premise";
  assert.deepEqual(validateResearchStageDisposition(result, item.context), []);
});

test("analytic review may pass with future computation pending without discharging that dependency", () => {
  const item = cases.get("derivation_review")!;
  const result = structuredClone(item.result), content = result.artifacts[0].content;
  content.limitations = ["R3 / X1 computation is not yet executed; full-claim support and journal readiness remain unassessed."];
  result.decision.unresolvedIssues = ["R3 / X1 requires future engine execution and computation review."];
  result.decision.remainingClaims = "unassessed";
  result.decision.remainingContribution = "unassessed";
  assert.deepEqual(validateResearchStageContent("derivation_review", content, item.context), []);
  assert.deepEqual(validateResearchStageDisposition(result, item.context), []);
  const projected = projectResearchScope([...item.context.artifacts, researchFixtureArtifact("derivation_review", content)]);
  assert.equal(projected.dependencyStatuses.A1, "supported");
  assert.equal(projected.dependencyStatuses.X1, "unresolved");
  assert.equal(projected.retainedDependenciesSupported, false);
  rows(content.checks)[0].status = "unresolved";
  assert.match(validateResearchStageContent("derivation_review", content, item.context).join(" "), /passed review cannot retain failed or unresolved/);
  rows(content.checks)[0].status = "passed";
  rows(content.planStepAssessments)[0].targetConsequence = "conditional";
  assert.match(validateResearchStageContent("derivation_review", content, item.context).join(" "), /unchanged target/);
});
test("unresolved computation cannot be disguised as no-calculation skip", () => {
  assert.match(check("calculation_need_check", c => { c.status = "no_calculation_required"; }).join(" "), /No-calculation skip/);
  const item = cases.get("calculation_need_check")!; const result = structuredClone(item.result); result.disposition = "no_calculation_required";
  assert.match(validateResearchStageDisposition(result, item.context).join(" "), /must match exactly/);
});
test("program package paths, empty argv and selectors respect explicit portable execution contract", () => {
  assert.match(check("program_data_preparation", c => { rows(rec(c.programPackage).files)[0].path = "../escape.py"; }).join(" "), /safe portable/);
  assert.deepEqual(check("program_data_preparation", c => { rec(c.programPackage).arguments = [""]; }), []);
  assert.match(check("program_data_preparation", c => { rec(c.programPackage).arguments = ["bad\0arg"]; }).join(" "), /without NUL/);
});

test("logical supplied theory can reach code without fabricated external runtime file bindings", async () => {
  const seed = await buildSourcePackage({ files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const artifacts: V4Artifact[] = [{ ...researchFixtureArtifact("source_seed", seed, "reference_intake", "seed:test"), author: "user_seed" }];
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const request: V4ProviderRequest = { sessionId: "theory-code-handoff", attemptId: stageId, stageId, kind: "author", modelId: "test-only",
      inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts,
      requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal };
    const authored = stageId === "reference_intake" ? intakeManualSource(request) : providedSourceTestResult(request, manualSourceContext(request));
    const result = materializeManualSource(authored, request);
    assert.deepEqual(validateManualSource(result, request), [], stageId);
    artifacts.push(researchFixtureArtifact(stageId, result.artifacts[0].content));
  }
  artifacts.push(...researchFixtureInitialArtifacts().filter(x => ["literature_survey", "external_evidence"].includes(x.kind)));
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "program_execution") break;
    const request = researchFixtureRequest(stage, artifacts), result = providedResearchTestResult(request);
    const c = result.artifacts[0].content, ledger = artifacts.find(x => x.kind === "source_formula_ledger")!;
    if (stage === "data_need_check") {
      c.status = "data_required";
      c.inputs = [{ id: "T1", obligationIds: ["R1"], purpose: "theory", description: "Already supplied exact source relation, not an external file.", requirement: "central", availability: "supplied", evidenceIds: [ledger.id] }];
      Object.assign(rows(c.obligationCoverage).find(x => x.obligationId === "R1")!, { disposition: "input", inputIds: ["T1"] });
    }
    if (stage === "data_contract") c.requirements = [{ dataNeedId: "T1", sourceIdentity: ledger.id, requiredAccess: "numeric_payload", quantities: ["Exact source scalar equality"], unitsAndNormalization: "Unchanged source convention.", uncertaintyRequirement: "Exact test premise, not observed data.", domainCoverage: "Test scalars.", independenceRequirement: "Not independent reproduction.", disjointFromDataNeedIds: [], acceptanceChecks: ["Read complete supplied ledger and exact equality."], fallbackBoundary: "No inferred measurements." }];
    if (stage === "data_auto_acquisition") c.acquisitions = [{ dataNeedId: "T1", status: "supplied", evidenceArtifactIds: [ledger.id], accessLevel: "numeric_payload", sourceIdentity: ledger.id, reason: "Complete immutable theory ledger already supplied; no download." }];
    if (stage === "data_intake_validation") c.validations = [{ dataNeedId: "T1", status: "usable", evidenceArtifactIds: [ledger.id], checks: [{ id: "TC1", subjectId: "T1", status: "passed", method: "Read exact test equality.", finding: "Supplied theory is suitable for this test substitution only.", evidenceIds: [ledger.id] }], unitsAndNormalization: "Original conventions retained.", uncertaintyAssessment: "Not an observed value.", independenceAssessment: "Not independent reproduction.", independenceStatus: "not_applicable", usableSelectors: ["/equations"], reason: "Complete supplied theory is read, not downloaded." }];
    if (stage === "calculation_need_check") rows(c.calculations)[0].requiredDataNeedIds = ["T1"];
    if (stage === "programming_plan") {
      rows(c.algorithms)[0].method = `Implement the stipulated test calculation using ${ledger.id}, SHA256 ${ledger.sha256}, source entry ${rows(ledger.content.equations)[0].id}; retain the stipulated units, not a measured dataset. This fixture tests handoff mechanics, not scientific correctness.`;
      assert.deepEqual(rows(c.algorithms)[0].inputDataNeedIds, []);
    }
    const context = { artifacts, readArtifactIds: artifacts.map(x => x.id), verifiedExternalEvidenceIds: researchFixtureVerifiedIds(artifacts) };
    assert.deepEqual(validateResearchStageContent(stage, c, context), [], stage);
    assert.deepEqual(validateResearchStageDisposition(result, context), [], stage);
    if (stage === "program_data_preparation") {
      assert.deepEqual(rec(c.programPackage).inputBindings, []);
      assert.ok(rows(rec(c.programPackage).files).length > 0);
      const requiredFileContext = structuredClone(context);
      rows(requiredFileContext.artifacts.find(x => x.kind === "programming_plan")!.content.algorithms)[0].inputDataNeedIds = ["T1"];
      assert.match(validateResearchStageContent(stage, c, requiredFileContext).join(" "), /required input coverage/);
      const fake = structuredClone(c);
      rec(fake.programPackage).inputBindings = [{ dataNeedId: "T1", evidenceArtifactId: ledger.id, selector: "/equations", relativePath: "pretend-download.json" }];
      assert.match(validateResearchStageContent(stage, fake, requiredFileContext).join(" "), /original \/contentBase64/);
    }
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, c, stage));
  }
});
test("API/operator-authored receipts cannot impersonate engine observations or a different package", () => {
  assert.match(check("program_execution", (_c, item) => { item.context.verifiedExternalEvidenceIds = []; }).join(" "), /engine-verified/);
  assert.match(check("program_execution", (_c, item) => { item.context.artifacts.find(x => x.id === "external:receipt")!.content.admission = "operator_supplied"; }).join(" "), /engine-verified/);
  assert.match(check("program_execution", (_c, item) => { rec(item.context.artifacts.find(x => x.id === "external:receipt")!.content.record).packageArtifactSha256 = "f".repeat(64); }).join(" "), /exact accepted program package/);
  assert.match(check("program_execution", (_c, item) => { rec(item.context.artifacts.find(x => x.id === "external:receipt")!.content.record).processStarted = false; }).join(" "), /confirmed process/);
  assert.match(check("program_execution", (_c, item) => { rows(rec(item.context.artifacts.find(x => x.id === "external:receipt")!.content.record).outputs)[0].text = "invented output"; }).join(" "), /actual output bytes/);
});
test("accepted complete UTF-8 input can bind original execution bytes; unsupported JSON subset cannot strand an accepted package", () => {
  const setupInput = (c: Record<string, unknown>, item: StageCase) => {
    const text = '{"r":3}\n';
    const external = researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", record: { accessLevel: "numeric_payload", sourceIdentity: "test-input", contentBase64: Buffer.from(text).toString("base64"), rawBytes: Buffer.byteLength(text), rawSha256: executionHash(text), text } }, "data_intake_validation", "external:input");
    item.context.artifacts = [...item.context.artifacts, external]; item.context.readArtifactIds = [...item.context.readArtifactIds, external.id];
    const intake = item.context.artifacts.find(x => x.kind === "data_intake_validation")!;
    intake.content.validations = [{ dataNeedId: "D1", status: "usable", evidenceArtifactIds: [external.id], usableSelectors: ["/text"] }];
    rows(item.context.artifacts.find(x => x.kind === "programming_plan")!.content.algorithms)[0].inputDataNeedIds = ["D1"];
    rec(c.programPackage).inputBindings = [{ dataNeedId: "D1", evidenceArtifactId: external.id, selector: "/contentBase64", relativePath: "input.json" }];
  };
  assert.deepEqual(check("program_data_preparation", setupInput), []);
  assert.match(check("program_data_preparation", (c, item) => { setupInput(c, item); rows(rec(c.programPackage).inputBindings)[0].selector = "/text"; }).join(" "), /original \/contentBase64/);
  assert.match(check("program_data_preparation", (c, item) => { setupInput(c, item); rows(rec(c.programPackage).inputBindings)[0].selector = "/payload/subset"; }).join(" "), /arbitrary JSON subsets/);
});
test("binary-only output cannot be declared reviewed as numeric text or a visually inspected figure", () => {
  assert.match(check("computation_review", (_c, item) => { delete rows(rec(item.context.artifacts.find(x => x.id === "external:receipt")!.content.record).outputs)[0].text; }).join(" "), /binary metadata/);
});
test("fresh same-model context cannot masquerade as independent reviewer identity", () => {
  assert.match(check("manuscript_review", c => { c.reviewMode = "independent_reviewer"; }).join(" "), /operator-verified/);
});
test("review and journal gates cannot average away blockers or unsupported novelty", () => {
  assert.match(check("manuscript_review", c => { c.blockingIssues = ["Unsupported central claim"]; }).join(" "), /passed review/);
  assert.match(check("journal_fit_review", c => { rows(c.dimensions)[0].status = "insufficient"; }).join(" "), /average away/);
  assert.match(check("evidence_synthesis", c => { rows(c.dependencyAssessments).find(x => x.dependencyId === "N1")!.evidenceIds = ["source_formula_ledger:source_formula_ledger"]; }).join(" "), /full-text comparison/);
});

function adverseSynthesis(reviewStatus: "missing" | "failed" | "inconclusive") {
  const item = structuredClone(cases.get("evidence_synthesis")!);
  const c = item.result.artifacts[0].content;
  const review = item.context.artifacts.find(x => x.kind === "computation_review")!;
  if (reviewStatus === "missing") item.context.artifacts = item.context.artifacts.filter(x => x.id !== review.id);
  else { review.content.status = reviewStatus; review.content.scopeChanges = []; }
  item.context.readArtifactIds = item.context.artifacts.map(x => x.id);
  c.contributionStatus = "insufficient";
  c.contributionReason = "Synthetic nonpass: executed results lack a passed computation review.";
  rows(c.claimAssessments)[0].status = "insufficient";
  rows(c.claimAssessments)[0].evidenceIds = ["program_execution:program_execution"];
  const computationalDependency = rows(c.dependencyAssessments).find(x => x.dependencyId === "X1")!;
  computationalDependency.status = "unresolved";
  computationalDependency.evidenceIds = ["program_execution:program_execution"];
  const computedObligation = rows(c.obligationAssessments).find(x => x.obligationId === "R3")!;
  computedObligation.status = "unresolved";
  computedObligation.evidenceIds = ["program_execution:program_execution"];
  item.result.disposition = "close_evidence_insufficient";
  return item;
}

for (const status of ["missing", "failed", "inconclusive"] as const) test(`adverse synthesis preserves a complete insufficient assessment after ${status} computation review`, () => {
  const item = adverseSynthesis(status), c = item.result.artifacts[0].content;
  const original = JSON.stringify(item.context.artifacts);
  assert.deepEqual(validateResearchStageContent("evidence_synthesis", c, item.context), []);
  assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
  assert.equal(JSON.stringify(item.context.artifacts), original);
  item.result.disposition = "advance";
  assert.match(validateResearchStageDisposition(item.result, item.context).join(" "), /Insufficient contribution cannot advance/);
});

test("adverse synthesis cannot use an insufficient label to certify computational evidence", () => {
  for (const mutate of [
    (c: Record<string, unknown>) => { c.contributionStatus = "supported"; },
    (c: Record<string, unknown>) => { rows(c.claimAssessments)[0].status = "supported"; },
    (c: Record<string, unknown>) => { rows(c.dependencyAssessments).find(x => x.dependencyId === "X1")!.status = "supported"; },
    (c: Record<string, unknown>) => { rows(c.obligationAssessments).find(x => x.obligationId === "R3")!.status = "fulfilled"; },
  ]) {
    const item = adverseSynthesis("failed"); mutate(item.result.artifacts[0].content);
    assert.match(validateResearchStageContent("evidence_synthesis", item.result.artifacts[0].content, item.context).join(" "), /actual complete passed computation review/);
  }
});

test("adverse synthesis may preserve an unaffected analytic claim without certifying computed claims", () => {
  const item = adverseSynthesis("missing"), c = item.result.artifacts[0].content;
  const cec = rec(item.context.artifacts.find(x => x.kind === "research_contract_bundle")!.content.claimEvidenceContract);
  cec.claims = [...rows(cec.claims), { id: "C2", role: "optional", statement: "Synthetic unaffected analytic assertion.", dependencyIds: ["P1", "A1"], successCriterion: "Exact toy substitution.", evidenceRequirementIds: ["R1", "R2"] }];
  c.claimAssessments = [...rows(c.claimAssessments), { claimId: "C2", status: "supported", reason: "Synthetic analytic-only dependency closure.", evidenceIds: ["derivation_review:derivation_review"] }];
  assert.deepEqual(validateResearchStageContent("evidence_synthesis", c, item.context), []);
  assert.deepEqual(validateResearchStageDisposition(item.result, item.context), []);
});

test("adverse synthesis still requires the complete read review for a positive computational assertion", () => {
  const item = structuredClone(cases.get("evidence_synthesis")!);
  item.context.readArtifactIds = item.context.readArtifactIds.filter(id => id !== "computation_review:computation_review");
  assert.match(validateResearchStageContent("evidence_synthesis", item.result.artifacts[0].content, item.context).join(" "), /actual complete passed computation review/);
});

test("adverse synthesis guards transitive computation-dependent interpretation support", () => {
  const item = adverseSynthesis("failed"), c = item.result.artifacts[0].content;
  const cec = rec(item.context.artifacts.find(x => x.kind === "research_contract_bundle")!.content.claimEvidenceContract);
  cec.dependencies = [...rows(cec.dependencies), { id: "I1", kind: "derivation", description: "Synthetic numerical interpretation.", dependsOn: ["X1"], status: "unresolved", evidenceIds: [] }];
  rows(cec.claims)[0].dependencyIds = ["I1"];
  c.dependencyAssessments = [...rows(c.dependencyAssessments), { dependencyId: "I1", status: "unresolved", evidenceIds: [], reason: "Synthetic future interpretation." }];
  rows(c.claimAssessments)[0].status = "supported";
  assert.match(validateResearchStageContent("evidence_synthesis", c, item.context).join(" "), /actual complete passed computation review/);
  rows(c.claimAssessments)[0].status = "insufficient";
  rows(c.dependencyAssessments).find(x => x.dependencyId === "I1")!.status = "supported";
  assert.match(validateResearchStageContent("evidence_synthesis", c, item.context).join(" "), /actual complete passed computation review/);
});
test("final candidate requires recursive supported dependencies and exact outcome, not merely non-invalid scope", () => {
  assert.match(check("final_report", (_c, item) => { const rev = item.context.artifacts.find(x => x.kind === "derivation_review")!; rev.content.scopeChanges = []; }).join(" "), /unsupported retained/);
  const item = cases.get("final_report")!; const result = structuredClone(item.result); result.artifacts[0].content.outcome = "evidence_insufficient";
  assert.match(validateResearchStageDisposition(result, item.context).join(" "), /outcome must match/);
});
test("diagnostic retry/closure need no fabricated accepted stage artifact", () => {
  const item = cases.get("program_execution")!;
  const result = { ...item.result, disposition: "close_evidence_insufficient" as const, artifacts: [] };
  assert.deepEqual(validateResearchStageDisposition(result, item.context), []);
});
test("scope projection leaves exact accepted RC and all input bytes unchanged", () => {
  const item = cases.get("final_report")!;
  const before = JSON.stringify(item.context.artifacts);
  const projected = projectResearchScope(item.context.artifacts);
  assert.equal(projected.retainedDependenciesSupported, true);
  assert.equal(JSON.stringify(item.context.artifacts), before);
});
