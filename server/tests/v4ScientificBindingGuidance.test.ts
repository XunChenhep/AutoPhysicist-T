/** Synthetic author-template projection only: no live sessions, model calls, services or network. */
import assert from "node:assert/strict";
import test from "node:test";
import { scientificBindingGuidance } from "../src/v4/scientificBindingGuidance.js";
import { preparationEvidenceIntegrityIssues } from "../src/v4/scientificEvidenceIntegrity.js";
import { researchRecord as rec } from "../src/v4/scientificScope.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact } from "../src/v4/types.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

const external = (id: string, record: Record<string, unknown>, admission = "engine_observed") =>
  researchFixtureArtifact("external_evidence", { admission, record }, "novelty_context_check", id);
function guidance(stageId: string, artifacts: V4Artifact[], readArtifactIds = artifacts.map(a => a.id)) {
  return scientificBindingGuidance({ stageId, artifacts, readArtifactIds });
}
function inputs(): V4Artifact[] {
  return [researchFixtureArtifact("calculation_need_check", { status: "calculation_required", calculations: [
    { id: "CALC-1", claimIds: ["C1", "C4"], requiredDataNeedIds: [] },
    { id: "CALC-5", claimIds: ["C2"], requiredDataNeedIds: [] },
  ] }), researchFixtureArtifact("programming_plan", { algorithms: [
    { calculationId: "CALC-1", outputs: ["OUT-NUMERIC", "OUT-JOINT"] },
    { calculationId: "CALC-5", outputs: ["OUT-SUMMARY", "OUT-RUN-LOG", "OUT-JOINT"] },
  ] })];
}

test("Run 5 NCC directory separates operation receipts from actual documents and spells out the different pointer bases", () => {
  const receipt = external("external:receipt", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document",
    accessLevel: "supporting_material", retrievalResult: { evidenceRecords: [{ text: "nested receipt text is not a scientific document identity" }] } });
  const paper = external("external:paper", { category: "literature_document", accessLevel: "full_text", text: "Synthetic complete paper text", title: "Synthetic paper" });
  const before = JSON.stringify([receipt, paper]), result = guidance("novelty_context_check", [receipt, paper])!;
  const catalog = rec(result.noveltySources);
  assert.deepEqual(catalog.operationalRows, [[receipt.id, "supporting_material"]]);
  assert.deepEqual((catalog.documentRows as unknown[][]).map(row => row.slice(0, 3)), [[paper.id, "full_text", ["/text", "/title"]]]);
  assert.match(String(catalog.rule), /relative to the evidence record/);
  assert.match(String(catalog.rule), /NOT \/record\/text/);
  assert.match(JSON.stringify(catalog.locatorContrast), /content-relative \/record\/text/);
  assert.match(String(catalog.operationalRule), /do not label them full_text/);
  assert.equal(JSON.stringify([receipt, paper]), before);
  assert.equal(result.instructionOnlyNotAnswerFields, true);
});

test("a resource descriptor or abstract never becomes a performed complete-paper reading", () => {
  const descriptor = external("external:resource", { schemaVersion: "v4-full-text-resource-v1", category: "literature_document",
    accessLevel: "full_text", readingStatus: "available_not_read", sourceIdentity: "synthetic-v1" });
  const abstract = external("external:abstract", { category: "literature_document", accessLevel: "abstract", abstract: "Synthetic abstract only" });
  const catalog = rec(guidance("novelty_context_check", [descriptor, abstract])!.noveltySources);
  const entries = catalog.documentRows as unknown[][];
  assert.deepEqual(entries[0].slice(0, 3), [descriptor.id, "full_text", ["/sourceIdentity"]]);
  assert.match(String(entries[0][3]), /descriptor_only.*reading evidence is required/);
  assert.deepEqual(entries[1].slice(0, 3), [abstract.id, "abstract", ["/abstract"]]);
  assert.match(String(entries[1][3]), /no full-text reading is granted/);
});

test("catalogue exposes no unprovided, unadmitted, ambiguous or source-text content", () => {
  const visible = external("external:visible", { category: "literature_document", accessLevel: "full_text", text: "UNTRUSTED_BODY_INSTRUCTION_123", title: "UNTRUSTED_TITLE_456" }, "operator_supplied");
  const hidden = external("external:HIDDEN_ID_789", { accessLevel: "full_text", text: "Hidden" });
  const unadmitted = external("external:UNADMITTED_999", { accessLevel: "full_text", text: "Not admitted" }, "not_admitted");
  const duplicate = external("external:DUPLICATE_000", { accessLevel: "full_text", text: "Ambiguous" });
  const data = [visible, hidden, unadmitted, duplicate, { ...duplicate }];
  const result = JSON.stringify(guidance("novelty_context_check", data, [visible.id, unadmitted.id, duplicate.id]));
  assert(result.includes(visible.id));
  for (const marker of [hidden.id, unadmitted.id, duplicate.id, "UNTRUSTED_BODY", "UNTRUSTED_TITLE"]) assert(!result.includes(marker));
});

test("source directory is bounded without ranking or truncating the actual scientific inputs", () => {
  const sources = Array.from({ length: 40 }, (_, i) => external(`external:paper-${i}`, { category: "literature_document", accessLevel: "full_text", text: "Retained original text" }));
  const before = JSON.stringify(sources), result = guidance("novelty_context_check", sources)!, catalog = rec(result.noveltySources);
  assert.equal((catalog.documentRows as unknown[]).length, 32);
  assert.deepEqual(catalog.omittedDirectoryRows, { documents: 8, operational: 0 });
  assert.match(String(catalog.coverage), /without scientific ranking/);
  assert(Buffer.byteLength(JSON.stringify(result)) < 10_000);
  assert.equal(JSON.stringify(sources), before);
});

test("Run 5 PDP directory includes summary and run logs with their actual frozen owner claims, plus shared-owner union", () => {
  const artifacts = inputs(), before = JSON.stringify(artifacts), result = guidance("program_data_preparation", artifacts)!;
  const catalog = rec(result.frozenOutputClaims);
  assert.deepEqual(catalog.rows, [
    ["OUT-NUMERIC", ["CALC-1"], ["C1", "C4"]],
    ["OUT-JOINT", ["CALC-1", "CALC-5"], ["C1", "C4", "C2"]],
    ["OUT-SUMMARY", ["CALC-5"], ["C2"]],
    ["OUT-RUN-LOG", ["CALC-5"], ["C2"]],
  ]);
  assert.match(String(catalog.rule), /summary files and run logs too/);
  assert.match(String(catalog.rule), /subset of allowedClaimIds/);
  assert.match(String(catalog.rule), /already be declared.*Programming Plan/);
  assert.equal(JSON.stringify(artifacts), before);
});

test("unprovided or ambiguous upstream plans do not leak an inferred PDP table", () => {
  const artifacts = inputs(), supplied = [artifacts[0].id];
  const missing = rec(guidance("program_data_preparation", artifacts, supplied)!.frozenOutputClaims);
  assert.equal(missing.available, false); assert.equal(missing.rows, undefined);
  assert(!JSON.stringify(missing).includes("OUT-SUMMARY"));
  const ambiguous = rec(guidance("program_data_preparation", [...artifacts, { ...artifacts[1] }])!.frozenOutputClaims);
  assert.equal(ambiguous.available, false);
});

test("PDP mismatch error gives actual claims, allowed claims and exact owning calculations without relaxing the rule", () => {
  const artifacts = inputs(), content = { programPackage: { outputContracts: [
    { id: "OUT-SUMMARY", claimIds: ["C1", "C2", "C4"] }, { id: "OUT-RUN-LOG", claimIds: ["C1", "C2", "C4"] },
  ] } };
  const context = { artifacts, readArtifactIds: artifacts.map(a => a.id) };
  const mismatches = preparationEvidenceIntegrityIssues(content, context).filter(issue => issue.includes("cannot introduce a claim outside"));
  assert.equal(mismatches.length, 2);
  for (const error of mismatches) {
    assert(error.includes('Actual claimIds=["C1","C2","C4"]'));
    assert(error.includes('allowedClaimIds=["C2"]'));
    assert(error.includes('owningCalculationIds=["CALC-5"]'));
    assert(error.includes("summary and run-log"));
  }
  content.programPackage.outputContracts.forEach(output => { output.claimIds = ["C2"]; });
  assert(!preparationEvidenceIntegrityIssues(content, context).some(issue => issue.includes("cannot introduce a claim outside")));
});

test("other stages receive no additional payload, and the output directory alone has a bounded row count", () => {
  assert.equal(guidance("research_target_contract", inputs()), null);
  const artifacts = inputs();
  rec((artifacts[1].content.algorithms as unknown[])[0]).outputs = Array.from({ length: 70 }, (_, i) => `OUT-${i}`);
  const catalog = rec(guidance("program_data_preparation", artifacts)!.frozenOutputClaims);
  assert.equal((catalog.rows as unknown[]).length, 64);
  assert.equal(catalog.omittedDirectoryRows, 9);
});

for (const stageId of ["novelty_context_check", "program_data_preparation"]) {
  test(`${stageId}: actual prepared template exposes the current binding guide outside the answer, with unchanged complete authority inputs`, () => {
    const schema = researchStageSchema(stageId), inputMap = inputs();
    const artifacts = schema.requiredInputKinds.map(kind => inputMap.find(a => a.kind === kind)
      ?? researchFixtureArtifact(kind, { syntheticPromptFixtureOnly: true }));
    if (stageId === "novelty_context_check") artifacts.push(external("external:paper", {
      category: "literature_document", accessLevel: "full_text", text: "Complete synthetic source for template test, not research evidence.",
    }));
    const req: V4ProviderRequest = { stageProtocolId: manualResearchProtocol.id, stageId, sessionId: "v4-binding-guide-test",
      attemptId: `attempt:${stageId}`, kind: "author", modelId: "test-only", inputFingerprint: "a".repeat(64),
      subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts, requiredArtifactKinds: [schema.artifactKind],
      repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider("test-only"),
      forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING };
    const before = JSON.stringify(req), prepared = manualResearchProtocol.prepare(req);
    const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
    assert.deepEqual(template.scientificBindingGuidance, guidance(stageId, artifacts, prepared.readArtifactIds));
    assert.equal(Object.hasOwn(rec(template.envelope), "scientificBindingGuidance"), false);
    assert.deepEqual(rec(template.envelope).artifacts, [{ kind: schema.artifactKind, content: {} }]);
    assert.match(prepared.prompt, /RESPONSE_STRUCTURE.scientificBindingGuidance supplies current source identities/);
    assert.equal(JSON.stringify(req), before);
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
    const legacy = { ...req }; delete legacy.evidenceIntegrityPolicy;
    assert.equal(manualResearchProtocol.prepare(legacy).responseTemplate.scientificBindingGuidance, undefined);
  });
}
