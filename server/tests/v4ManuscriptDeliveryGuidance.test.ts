/** Synthetic protocol tests only; no real task, external call or authored result is changed. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manuscriptDeliveryGuidance, MANUSCRIPT_DELIVERY_STAGES } from "../src/v4/manuscriptDeliveryGuidance.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchRecord as rec } from "../src/v4/scientificScope.js";
import { EVIDENCE_INTEGRITY_BINDING } from "../src/v4/evidenceIntegrityPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

const binding = { stageId: "manuscript_review", sessionId: "synthetic-session", attemptId: "synthetic-review",
  kind: "author" as const, modelId: "test-model", inputFingerprint: "a".repeat(64) };
const manuscript = () => researchFixtureArtifact("manuscript_draft", {
  title: "Synthetic delivery", sections: [{ id: "results", heading: "Results",
    text: "A recorded result [@source].\n\nTable [T1]: Author chosen values\n| x | y |\n| --- | --- |\n| 1 | 2 |\n\nMissing citation [@unresolved]." }],
  figureTableReferences: [{ id: "T1", caption: "Table: Author chosen values", evidenceArtifactId: "evidence", locator: "/values" }],
  bibliography: [{ id: "source", citation: "Saved bibliographic text" }],
});
const guide = (artifacts: V4Artifact[], readArtifactIds = artifacts.map(a => a.id)) =>
  manuscriptDeliveryGuidance({ ...binding, artifacts, readArtifactIds })!;

test("delivery guidance names only the unique complete selected manuscript and never changes it", () => {
  const artifact = manuscript(), before = JSON.stringify(artifact), result = guide([artifact]), item = rec(result.manuscript);
  assert.equal(item.artifactId, artifact.id); assert.equal(item.sha256, artifact.sha256);
  assert.equal(rec(item.inspection).recognizedTableCount, 1);
  assert.equal(rec(rec(item.inspection).observationCounts).unresolved_explicit_citation, 1);
  assert.equal(rec(item.inspection).scientificAssessment, false);
  assert.equal(JSON.stringify(artifact), before);
  assert.equal(result.instructionOnlyNotAnswerFields, true);
  assert.deepEqual(result.requestBinding, { sessionId: binding.sessionId, stageId: binding.stageId,
    attemptId: binding.attemptId, inputFingerprint: binding.inputFingerprint });
  assert.match(String(result.use), /only this stage's contentSchema fields/);
  for (const field of ["status", "checks", "candidateAssessment", "scopeChanges"]) assert.equal(result[field], undefined);
});

test("unread, wrong-stage, duplicate and ambiguous manuscripts are not inspected", () => {
  const artifact = manuscript();
  for (const result of [guide([artifact], []), guide([{ ...artifact, stageId: "final_report" }]),
    guide([artifact, { ...artifact }]), guide([artifact, { ...artifact, id: "second-manuscript" }]), guide([])]) {
    assert.equal(result.manuscript, null);
    assert.match(String(result.availability), /No unique manuscript/);
  }
  assert.equal(manuscriptDeliveryGuidance({ ...binding, stageId: "idea_generation", artifacts: [], readArtifactIds: [] }), null);
});

test("large manuscript delivery observations stay bounded without replacing or copying complete evidence", () => {
  const artifact = manuscript();
  artifact.content.sections = Array.from({ length: 1000 }, (_, i) => ({ text: `A source [@unknown-${i}] ${"RAW_SCIENTIFIC_BODY_".repeat(40)}` }));
  const before = JSON.stringify(artifact), result = guide([artifact]), inspected = rec(rec(result.manuscript).inspection);
  assert.equal(rec(inspected.observationCounts).unresolved_explicit_citation, 1000);
  assert(Number(inspected.omittedObservationCount) > 0);
  assert(Buffer.byteLength(JSON.stringify(result)) < 8000);
  assert(!JSON.stringify(result).includes("RAW_SCIENTIFIC_BODY_"));
  assert.equal(JSON.stringify(artifact), before);
});

for (const stageId of MANUSCRIPT_DELIVERY_STAGES) test(`${stageId}: normal request adds guidance, not scientific fields or prefilled responses`, () => {
  const descriptor = researchStageSchema(stageId, false, true), schema = JSON.stringify(descriptor.content);
  const artifacts = descriptor.requiredInputKinds.map(kind => kind === "manuscript_draft" ? manuscript()
    : researchFixtureArtifact(kind, kind === "evidence_synthesis" ? { contributionStatus: "supported",
      claimAssessments: [{ claimId: "C1", status: "supported" }], dependencyAssessments: [{ dependencyId: "D1", status: "supported" }] }
      : { syntheticPromptOnly: true }));
  if (artifacts.some(artifact => artifact.kind === "manuscript_draft")) artifacts.push(researchFixtureArtifact("external_evidence",
    { admission: "operator_supplied", record: { values: [1, 2] } }, "novelty_context_check", "evidence"));
  const request: V4ProviderRequest = { ...binding, stageId, artifacts, stageProtocolId: manualResearchProtocol.id,
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, requiredArtifactKinds: [descriptor.artifactKind],
    repairIssues: [], signal: new AbortController().signal, manualProvider: fixedManualProvider(binding.modelId),
    forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING, evidenceIntegrityPolicy: EVIDENCE_INTEGRITY_BINDING };
  const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
  const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
  assert.deepEqual(template.manuscriptDeliveryGuidance, manuscriptDeliveryGuidance({ ...request, readArtifactIds: prepared.readArtifactIds }));
  assert.equal(Object.hasOwn(rec(template.envelope), "manuscriptDeliveryGuidance"), false);
  assert.deepEqual(rec(template.envelope).artifacts, [{ kind: descriptor.artifactKind, content: {} }]);
  assert.equal(JSON.stringify(template.contentSchema), schema);
  assert.equal(JSON.stringify(request), before);
  assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
  assert.match(prepared.prompt, /optional table\/citation syntax and bounded local delivery observations/);
  const legacy = { ...request }; delete legacy.evidenceIntegrityPolicy;
  assert.equal(manualResearchProtocol.prepare(legacy).responseTemplate.manuscriptDeliveryGuidance, undefined);
});
