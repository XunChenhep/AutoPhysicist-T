import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { contractAlignmentGuidance } from "../src/v4/contractAlignmentGuidance.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";

function request(stageId: string): V4ProviderRequest {
  const schema = researchStageSchema(stageId);
  const artifacts = schema.requiredInputKinds.map(kind => researchFixtureArtifact(kind, kind === "idea_selection"
    ? { synthesisQuestion: "Synthetic fixed positive-premise question.  Preserve exactly.", selectedCandidateIds: ["IDEA-1"] }
    : { syntheticPromptFixtureOnly: true }));
  return { stageProtocolId: manualResearchProtocol.id, sessionId: "v4-contract-alignment-test", attemptId: `attempt:${stageId}`,
    stageId, kind: "author", modelId: "test-only", inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts,
    requiredArtifactKinds: [schema.artifactKind], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("test-only"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING };
}

for (const stageId of ["idea_confirmation", "research_target_contract"]) {
  test(`${stageId}: same-call alignment guide reaches the actual template without modifying schemas or accepted science`, () => {
    const req = request(stageId), before = JSON.stringify(req);
    const prepared = manualResearchProtocol.prepare(req);
    const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
    assert.deepEqual(template.contractAlignmentGuidance, contractAlignmentGuidance(stageId, true));
    assert.deepEqual(template.contentSchema, researchStageSchema(stageId).content);
    assert.deepEqual((template.envelope as { artifacts: { content: unknown }[] }).artifacts[0].content, {});
    assert.equal(Object.hasOwn(template.envelope as object, "contractAlignmentGuidance"), false);
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
    assert.match(prepared.prompt, /same-response scientific consistency checklist/);
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
    assert.equal(JSON.stringify(req), before);
    assert(Buffer.byteLength(JSON.stringify(template.contractAlignmentGuidance)) < 4800, "Bounded guidance, not a repeated contract body"); // 4.2.13: + the dependency discharge map
    if (stageId === "research_target_contract") assert.match(prepared.prompt, /Dependency kinds are discharged only at fixed stages \(data: Data Intake Validation; premise: Data Intake Validation or Derivation Review/);
    if (stageId === "research_target_contract") {
      const bindings = template.frozenIdentityBindings as { copyExactFields: { value: unknown }[] };
      assert.equal(bindings.copyExactFields[2].value, "Synthetic fixed positive-premise question.  Preserve exactly.");
    }
  });
}

test("prospective outcome choice occurs before selection acceptance, while legitimate positive targets remain allowed", () => {
  const text = JSON.stringify(contractAlignmentGuidance("idea_confirmation", true));
  assert.match(text, /two-sided target must be formulated here/);
  assert.match(text, /one-sided target remains allowed/);
  assert.match(text, /Do not invent a candidate outside the accepted board/);
  assert.match(text, /question, assumptions, successCriteria and centralFailureConsequence/);
  assert.match(text, /lack of statistical significance alone is not refutation/);
  assert.match(text, /not another call, answer field or local scientific verdict/);
});

test("contract audit aligns top-level and claim criteria, domains, contribution and truthful acquisition facts", () => {
  const text = JSON.stringify(contractAlignmentGuidance("research_target_contract", true));
  for (const field of ["target.question", "target.assumptions", "target.successCriteria", "target.domain",
    "claimEvidenceContract.claims[].successCriterion", "claimEvidenceContract.minimumContribution", "claimEvidenceContract.stopConditions"])
    assert(text.includes(field), field);
  assert.match(text, /frozen positive premise cannot be replaced/);
  assert.match(text, /not while the overall question, assumptions or success criteria still require the opposite/);
  assert.match(text, /Preserve independent novelty and evidence requirements/);
  assert.match(text, /not stale blanket acquisition-failure prose/);
  assert.match(text, /does not infer contradiction from keywords/);
  assert.match(text, /existing adverse\/forward route/);
  assert.match(text, /never presented as unseen preregistered results/);
});

for (const stageId of ["idea_confirmation", "research_target_contract"]) {
  test(`${stageId}: central contribution gets a same-response analytic sanity check, not an extra execution gate`, () => {
    const prepared = manualResearchProtocol.prepare(request(stageId));
    const guide = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
    const text = JSON.stringify(guide.contractAlignmentGuidance);
    assert.match(text, /cheap analytic sanity checks available from the supplied expressions and parameters/);
    assert.match(text, /units, signs, limiting cases or polynomial roots/);
    assert.match(text, /known algebraic consequence is not a new major discovery/);
    assert.match(text, /Disclose unsupported or unsettled checks honestly/);
    assert.match(text, /not a required program, new gate or extra call/);
    assert.match(text, /preserve accepted upstream science/);
    assert.equal(Object.hasOwn(guide.envelope as object, "fieldAlignmentChecks"), false);
    for (const articleSpecific of ["2512.01836", "0.0716", "0.0156", "0.06146", "Maxwell", "crossover"])
      assert.equal(text.includes(articleSpecific), false, "Generic guidance must not inject a case-specific scientific answer");
  });

  test(`${stageId}: criterion disagreement needs justified equivalence, not automatic physical refutation`, () => {
    const text = JSON.stringify(contractAlignmentGuidance(stageId, true));
    assert.match(text, /justify their theoretical equivalence and common assumptions in the stated domain/);
    assert.match(text, /Distinct definitions or necessary versus sufficient conditions need not coincide/);
    assert.match(text, /definition or convention sensitivity, not automatic refutation/);
    assert.match(text, /Numerical precision alone does not establish equivalence/);
    assert.match(text, /Disclose conflicts with frozen criteria using the existing adverse\/forward route, never silently rewrite them/);
    assert.match(text, /not another call, answer field or local scientific verdict/);
  });
}

test("legacy and unrelated stages do not silently acquire a new author checklist", () => {
  for (const stageId of ["idea_confirmation", "research_target_contract"]) {
    const req = request(stageId); delete req.forwardRuntimePolicy;
    assert.equal(manualResearchProtocol.prepare(req).responseTemplate.contractAlignmentGuidance, undefined);
    assert.equal(contractAlignmentGuidance(stageId, false), undefined);
  }
  for (const stageId of ["novelty_context_check", "program_data_preparation", "evidence_synthesis", "final_report"]) {
    assert.equal(contractAlignmentGuidance(stageId, true), undefined);
    assert.equal(manualResearchProtocol.prepare(request(stageId)).responseTemplate.contractAlignmentGuidance, undefined);
  }
});
