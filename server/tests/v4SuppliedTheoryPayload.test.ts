import assert from "node:assert/strict";
import test from "node:test";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { intakeManualSource, manualSourceContext, materializeManualSource, validateManualSource } from "../src/v4/manualSourceStages.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { researchEvidenceAccessLevel, validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedSourceTestResult, PROVIDED_SOURCE_TEST_TEXT } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

const ledgerId = "source_formula_ledger:source_formula_ledger";
const hashAgain = (artifact: V4Artifact) => { artifact.sha256 = executionHash(executionCanonical(artifact.content)); };

async function setup() {
  const seed = await buildSourcePackage({ files: [{ fileName: "source.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const artifacts: V4Artifact[] = [{ ...researchFixtureArtifact("source_seed", seed, "reference_intake", "seed:test"), author: "user_seed" }];
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const request: V4ProviderRequest = { sessionId: "source-theory-test", attemptId: `attempt-${stageId}`, stageId, kind: "author", modelId: "test-only-author",
      inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts,
      requiredArtifactKinds: [stageId], repairIssues: [], signal: new AbortController().signal };
    const authored = stageId === "reference_intake" ? intakeManualSource(request) : providedSourceTestResult(request, manualSourceContext(request));
    const result = materializeManualSource(authored, request);
    assert.deepEqual(validateManualSource(result, request), [], `Actual complete Source fixture: ${stageId}`);
    artifacts.push(researchFixtureArtifact(stageId, result.artifacts[0].content));
  }
  artifacts.push(...researchFixtureInitialArtifacts().filter(item => ["literature_survey", "external_evidence"].includes(item.kind)));
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  const common = { summary: "Synthetic regression: reuse a supplied theory payload, never invent external data.", limitations: ["Test-only source, no scientific result."], scopeChanges: [] };
  const need = researchFixtureArtifact("data_need_check", { ...common, status: "data_required", inputs: [{ id: "T1", obligationIds: ["R1"], purpose: "theory", description: "Exact existing structured model input.", requirement: "central", availability: "supplied", evidenceIds: [ledgerId] }],
    obligationCoverage: [{ obligationId: "R1", disposition: "input", inputIds: ["T1"], evidenceIds: [ledgerId], reason: "Retain exact source definitions." },
      { obligationId: "R2", disposition: "future_derivation", inputIds: [], evidenceIds: [], reason: "Derivation not yet performed." },
      { obligationId: "R3", disposition: "future_computation", inputIds: [], evidenceIds: [], reason: "Execution not yet performed." }] });
  const contract = researchFixtureArtifact("data_contract", { ...common, requirements: [{ dataNeedId: "T1", sourceIdentity: ledgerId, requiredAccess: "numeric_payload", quantities: ["Complete structured toy relation and constants."], unitsAndNormalization: "Exact source convention.", uncertaintyRequirement: "No empirical uncertainty is asserted.", domainCoverage: "Declared source only.", independenceRequirement: "Source being audited, not independent corroboration.", disjointFromDataNeedIds: [], acceptanceChecks: ["Verify immutable complete model and source receipt."], fallbackBoundary: "Keep affected work unresolved if the source identity fails." }] });
  artifacts.push(need, contract);
  const acquisition = { ...common, acquisitions: [{ dataNeedId: "T1", status: "supplied", evidenceArtifactIds: [ledgerId], sourceIdentity: ledgerId, accessLevel: "numeric_payload", reason: "Reuse existing structured theory, not a download or measured dataset." }] };
  const intake = { ...common, status: "usable", validations: [{ dataNeedId: "T1", status: "usable", evidenceArtifactIds: [ledgerId], checks: [{ id: "check-source", subjectId: "T1", status: "passed", method: "Read exact structured payload and receipt.", finding: "The stipulated toy model is present, not validated as physics.", evidenceIds: [ledgerId] }],
    unitsAndNormalization: "Source convention retained.", uncertaintyAssessment: "No measurement uncertainty or computed result claimed.", independenceAssessment: "Original theory, not corroboration.", independenceStatus: "not_applicable", usableSelectors: ["/equations", "/parametersAndQuantities"], reason: "Complete accepted toy theory payload." }] };
  artifacts.push(researchFixtureArtifact("data_auto_acquisition", acquisition));
  return { artifacts, ledger: artifacts.find(item => item.id === ledgerId)!, need, contract, acquisition, intake,
    context: { artifacts, readArtifactIds: artifacts.map(item => item.id) } };
}
type Fixture = Awaited<ReturnType<typeof setup>>;
function rejectedInBoth(x: Fixture, pattern = /access level|numeric evidence/) {
  assert.match(validateResearchStageContent("data_auto_acquisition", x.acquisition, x.context).join(" "), pattern);
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), pattern);
}

test("complete accepted structured theory is reusable without external evidence or protocol/schema migration", async () => {
  const x = await setup(); const before = JSON.stringify(x.artifacts);
  assert.equal(manualResearchProtocol.definitionSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  assert.equal(researchEvidenceAccessLevel(x.ledger), "none");
  assert.deepEqual(validateResearchStageContent("data_contract", x.contract.content, x.context), []);
  assert.deepEqual(validateResearchStageContent("data_auto_acquisition", x.acquisition, x.context), []);
  assert.deepEqual(validateResearchStageContent("data_intake_validation", x.intake, x.context), []);
  assert.equal(JSON.stringify(x.artifacts), before, "Integrity validation never changes accepted evidence or creates a reading record.");
  assert.equal(researchEvidenceAccessLevel(x.ledger), "none", "There is no global access-level escalation.");
});

test("theory reuse cannot claim downloaded full text, even with a forged accessLevel field", async () => {
  for (const forge of [false, true]) {
    const x = await setup(); rows(x.contract.content.requirements)[0].requiredAccess = "full_text"; hashAgain(x.contract);
    x.acquisition.acquisitions[0].accessLevel = "full_text";
    if (forge) { x.ledger.content.accessLevel = "full_text"; hashAgain(x.ledger); }
    rejectedInBoth(x);
  }
});

for (const [name, mutate] of [
  ["comparison input", (x: Fixture) => { rows(x.need.content.inputs)[0].purpose = "comparison"; hashAgain(x.need); }],
  ["fit input", (x: Fixture) => { rows(x.need.content.inputs)[0].purpose = "fit"; hashAgain(x.need); }],
  ["input still to acquire", (x: Fixture) => { rows(x.need.content.inputs)[0].availability = "to_acquire"; hashAgain(x.need); }],
  ["input names another source", (x: Fixture) => { rows(x.need.content.inputs)[0].evidenceIds = ["external:method"]; hashAgain(x.need); }],
  ["contract source identity changed", (x: Fixture) => { rows(x.contract.content.requirements)[0].sourceIdentity = "external:method"; hashAgain(x.contract); }],
  ["unread source", (x: Fixture) => { x.context.readArtifactIds = x.context.readArtifactIds.filter(id => id !== ledgerId); }],
  ["unread Data Need", (x: Fixture) => { x.context.readArtifactIds = x.context.readArtifactIds.filter(id => id !== x.need.id); }],
  ["unread contract", (x: Fixture) => { x.context.readArtifactIds = x.context.readArtifactIds.filter(id => id !== x.contract.id); }],
  ["wrong artifact kind", (x: Fixture) => { x.ledger.kind = "external_evidence"; }],
  ["wrong artifact stage", (x: Fixture) => { x.ledger.stageId = "literature_survey"; }],
  ["wrong author", (x: Fixture) => { x.ledger.author = "local_mechanical"; }],
  ["incomplete ledger", (x: Fixture) => { x.ledger.content.status = "partial"; hashAgain(x.ledger); }],
  ["changed payload hash", (x: Fixture) => { x.ledger.content.downstreamUseRules = ["Changed without immutable acceptance."]; }],
  ["forged receipt with recomputed hash", (x: Fixture) => { rec(x.ledger.content.sourceReceipt).sourceScopeSha256 = "b".repeat(64); hashAgain(x.ledger); }],
  ["altered exact equation with recomputed hash", (x: Fixture) => { rows(x.ledger.content.equations)[0].sourceExactTex = "y=x+999"; hashAgain(x.ledger); }],
  ["changed seed", (x: Fixture) => { x.artifacts[0].content.mainSourcePath = "other.tex"; }],
  ["missing original seed", (x: Fixture) => { x.artifacts.splice(0, 1); }],
  ["missing intake authority", (x: Fixture) => { x.artifacts.splice(x.artifacts.findIndex(item => item.kind === "reference_intake"), 1); }],
] as const) test(`structured theory access rejects ${name}`, async () => {
  const x = await setup(); mutate(x); rejectedInBoth(x);
});

test("duplicate accepted source authorities fail closed", async () => {
  const x = await setup(); x.artifacts.push(structuredClone(x.ledger));
  assert.throws(() => validateResearchStageContent("data_auto_acquisition", x.acquisition, x.context), /Ambiguous accepted scientific authority/);
  assert.throws(() => validateResearchStageContent("data_intake_validation", x.intake, x.context), /Ambiguous accepted scientific authority/);
});

test("source-only reuse does not discharge novelty or change existing literature access rules", async () => {
  const x = await setup();
  const novelty = providedResearchTestResult(researchFixtureRequest("novelty_context_check", x.artifacts)).artifacts[0].content;
  for (const assessment of rows(novelty.assessments)) for (const work of rows(assessment.closestWorks)) {
    work.evidenceArtifactId = ledgerId; work.locator = "/equations"; work.accessLevel = "full_text";
  }
  assert.match(validateResearchStageContent("novelty_context_check", novelty, x.context).join(" "), /higher access/);
  x.artifacts.push(researchFixtureArtifact("derivation_review", {}), researchFixtureArtifact("computation_review", {}));
  const synthesis = providedResearchTestResult(researchFixtureRequest("evidence_synthesis", x.artifacts)).artifacts[0].content;
  synthesis.scopeChanges = [{ kind: "dependency", id: "N1", status: "supported", reason: "A source cannot replace a comparator.", evidenceIds: [ledgerId] }];
  assert.match(validateResearchStageContent("evidence_synthesis", synthesis, x.context).join(" "), /Novelty support N1 requires actual supplied full-text/);
  x.ledger.content.accessLevel = "full_text"; hashAgain(x.ledger);
  assert.equal(researchEvidenceAccessLevel(x.ledger), "none", "An authored accessLevel cannot change the evidence role.");
  assert.match(validateResearchStageContent("novelty_context_check", novelty, x.context).join(" "), /higher access/);
  assert.match(validateResearchStageContent("evidence_synthesis", synthesis, x.context).join(" "), /Novelty support N1 requires actual supplied full-text/);
  x.ledger.kind = "external_evidence";
  assert.equal(researchEvidenceAccessLevel(x.ledger), "none", "A lookalike with the frozen Source Ledger ID cannot self-elevate either.");
  assert.equal(researchEvidenceAccessLevel(x.artifacts.find(item => item.id === "external:method")), "full_text");
});

test("intake still requires real selectors and resolved scientific input checks", async () => {
  const x = await setup(); x.intake.validations[0].usableSelectors = ["/invented-numeric-dataset"];
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /does not resolve/);
  x.intake.validations[0].usableSelectors = ["/equations"]; x.intake.validations[0].checks[0].status = "unresolved";
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /failed\/unresolved validation checks/);
});
