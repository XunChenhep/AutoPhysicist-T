import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { selectResearchContext } from "../src/v4/researchContext.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

test("forward prompts distinguish recorded nonpass evidence from scientific support", () => {
  const stageId = "derivation_plan", schema = researchStageSchema(stageId);
  const artifacts = schema.requiredInputKinds.map(kind => researchFixtureArtifact(kind,
    { syntheticPromptFixtureOnly: true, ...(kind === "data_intake_validation" ? { status: "blocked" } : {}) }));
  const request: V4ProviderRequest = { stageProtocolId: manualResearchProtocol.id,
    sessionId: "v4-nonpass-prompt-test", attemptId: "attempt:test", stageId, kind: "author",
    modelId: "test-only", inputFingerprint: "a".repeat(64), subject: { kind: "research_target", artifactId: artifacts[0].id },
    artifacts, requiredArtifactKinds: [schema.artifactKind], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("test-only"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING };
  const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
  assert.match(prepared.prompt, /complete validated nonpass artifact remains an immutable recorded input, not a scientific pass/);
  assert.match(prepared.prompt, /Read its complete adverse findings and bound downgrade record/);
  assert.match(prepared.prompt, /execute work that actually depends on unavailable evidence/);
  assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  assert.deepEqual(prepared.responseTemplate.contentSchema, schema.content);
  assert.equal(JSON.stringify(request), before);
  const legacy = { ...request }; delete legacy.forwardRuntimePolicy;
  assert.doesNotMatch(manualResearchProtocol.prepare(legacy).prompt, /complete validated nonpass artifact/);
});

test("forward context retains complete adverse output, downgrade and its transitive evidence", () => {
  const stageId = "manuscript_draft", schema = researchStageSchema(stageId);
  const artifacts = schema.requiredInputKinds.map(kind => researchFixtureArtifact(kind, { syntheticPromptFixtureOnly: true }));
  const support = researchFixtureArtifact("literature_survey", { exactText: "Synthetic adverse support, not a research finding." });
  const adverse = researchFixtureArtifact("data_intake_validation", { status: "blocked", checks: [{ evidenceIds: [support.id], finding: "Unresolved synthetic comparator." }] });
  const downgrade = { ...researchFixtureArtifact("workflow_downgrade", { schemaVersion: "v4-forward-downgrade-record-v1", reason: "Synthetic evidence-insufficient decision.", authoredResponse: JSON.stringify(adverse.content), scientificAcceptance: false }, "data_intake_validation", "data_intake_validation:workflow_downgrade:1"), author: "local_mechanical" as const };
  artifacts.push(support, adverse, downgrade);
  const request: V4ProviderRequest = { stageProtocolId: manualResearchProtocol.id,
    sessionId: "v4-nonpass-context-test", attemptId: "attempt:test", stageId, kind: "author",
    modelId: "test-only", inputFingerprint: "a".repeat(64), subject: { kind: "research_target", artifactId: artifacts[0].id },
    artifacts, requiredArtifactKinds: [schema.artifactKind], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("test-only"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING };
  const before = structuredClone(artifacts), prepared = manualResearchProtocol.prepare(request);
  const supplied = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS");
  assert(Array.isArray(supplied));
  for (const exact of [adverse, downgrade, support]) {
    assert(prepared.readArtifactIds.includes(exact.id));
    assert.deepEqual(supplied.find(item => item.id === exact.id), exact);
  }
  assert.deepEqual(artifacts, before);
  const legacy = { ...request }; delete legacy.forwardRuntimePolicy;
  assert(!selectResearchContext(legacy).artifacts.some(item => item.id === downgrade.id));
  const missing = { ...request, artifacts: artifacts.filter(item => item.id !== support.id) };
  assert.throws(() => manualResearchProtocol.prepare(missing), /Complete evidence closure is missing/);
});
