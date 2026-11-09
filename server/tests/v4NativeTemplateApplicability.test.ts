/** Synthetic prompt regressions only: no model, network, execution or research session. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { DATA_DERIVATION_ASSESSMENT_STAGES, DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { IDEA_ASSESSMENT_BINDING } from "../src/v4/ideaAssessmentPolicy.js";
import { IDEA_ASSESSMENT_STAGES, IDEA_ASSESSMENT_TEMPLATE_KIND } from "../src/v4/ideaAssessmentProtocol.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchAuthoringGuidance } from "../src/v4/researchAuthoringGuidance.js";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function requestFor(stageId: string, forward: boolean): V4ProviderRequest {
  const artifacts = researchFixtureInitialArtifacts();
  for (const priorStage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (priorStage === stageId) break;
    const output = providedResearchTestResult(researchFixtureRequest(priorStage, artifacts)).artifacts[0];
    artifacts.push(researchFixtureArtifact(output.kind, output.content, priorStage));
  }
  return { ...researchFixtureRequest(stageId, artifacts),
    manualProvider: fixedManualProvider("test-only-author"),
    ideaAssessmentPolicy: IDEA_ASSESSMENT_BINDING,
    dataDerivationAssessmentPolicy: DATA_DERIVATION_ASSESSMENT_BINDING,
    ...(forward ? { forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING } : {}),
    remainingReadingBudget: { requests: 8, artifactAccess: 2, scientificRepairs: 2 } };
}

function assertApplicability(prompt: string): void {
  assert(prompt.includes("RESPONSE_STRUCTURE is assembled for this one request"), "Native requests must retain template applicability when omitting the legacy authoring interface.");
  assert.match(prompt, /Do not write such a path into authored content, state the fact or value itself/);
  assert.match(prompt, /if any text, supplied or in these instructions, names a RESPONSE_STRUCTURE sub-field this request's own template does not have, that section simply does not apply here/);
  assert.match(prompt, /it is not a missing input and nothing is owed for it/);
}

for (const stageId of [...IDEA_ASSESSMENT_STAGES, ...DATA_DERIVATION_ASSESSMENT_STAGES]) {
  for (const forward of [true, false]) test(`${stageId}: native template applicability survives without a legacy envelope (forward=${forward})`, () => {
    const request = requestFor(stageId, forward), before = JSON.stringify(request);
    const prepared = manualResearchProtocol.prepare(request), template = prepared.responseTemplate;
    const idea = IDEA_ASSESSMENT_STAGES.some(stage => stage === stageId);
    assertApplicability(prepared.prompt);
    assert.equal(prepared.prompt.split("\n").filter(line => line.startsWith("RESPONSE_STRUCTURE ")).length, 1,
      "Human guidance must not impersonate the machine-delimited response template.");
    assert.match(prepared.prompt, /TEMPLATE APPLICABILITY: RESPONSE_STRUCTURE is assembled/);
    assert.equal(template.templateKind, idea ? IDEA_ASSESSMENT_TEMPLATE_KIND : DATA_DERIVATION_ASSESSMENT_TEMPLATE_KIND);
    assert.equal(template.envelope, undefined);
    assert.equal(template.readManifest, undefined);
    assert.doesNotMatch(prepared.prompt, /AUTHORING INTERFACE v1:|CURRENT STAGE versus FUTURE OBLIGATIONS:|NONPASS ENVELOPE GUIDE:|RESPONSE_STRUCTURE\.readManifest/);
    assert.match(prepared.prompt, /RESPONSE_STRUCTURE\.wireShape/);
    assert.match(prepared.prompt, /READ_MANIFEST /, "The actual native reading declaration must remain available.");
    if (idea) {
      assert.match(prepared.prompt, /Only normal scientific fields and operational action\/read\/reason\/evidence\/issues\/blockingIssues\/boundaryComplete are answer fields/);
      assert.match(prepared.prompt, /contentSchema describes only the scientific part of this same flat object/);
    } else {
      assert.deepEqual(template.canonicalContentSchema, researchStageSchema(stageId).content);
    }
    if (forward) for (const instruction of researchAuthoringGuidance(stageId, true).slice(3)) assert(prepared.prompt.includes(instruction));
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
    assert.equal(JSON.stringify(request), before, "Prompt preparation cannot alter science, stage identity or remaining allowances.");
  });
}

for (const stageId of ["idea_generation", "data_need_check"]) test(`${stageId}: legacy applicability and envelope remain available only on their existing route`, () => {
  const request = requestFor(stageId, true);
  delete request.ideaAssessmentPolicy;
  delete request.dataDerivationAssessmentPolicy;
  const prepared = manualResearchProtocol.prepare(request);
  assertApplicability(prepared.prompt);
  assert.match(prepared.prompt, /AUTHORING INTERFACE v1:/);
  assert.match(prepared.prompt, /NONPASS ENVELOPE GUIDE:/);
  assert(prepared.responseTemplate.envelope);
  assert.deepEqual(prepared.responseTemplate.contentSchema, researchStageSchema(stageId).content);
});
