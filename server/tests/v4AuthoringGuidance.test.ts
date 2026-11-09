import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchAuthoringGuidance } from "../src/v4/researchAuthoringGuidance.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

function request(stageId: string): V4ProviderRequest {
  const schema = researchStageSchema(stageId);
  const artifacts = schema.requiredInputKinds.map(kind => researchFixtureArtifact(kind, { syntheticPromptFixtureOnly: true }));
  return { stageProtocolId: manualResearchProtocol.id, sessionId: "v4-authoring-guide-test", attemptId: `attempt:${stageId}`,
    stageId, kind: "author", modelId: "test-only", inputFingerprint: "a".repeat(64),
    subject: { kind: "source_scope", artifactId: artifacts[0].id }, artifacts,
    requiredArtifactKinds: [schema.artifactKind], repairIssues: [], signal: new AbortController().signal,
    manualProvider: fixedManualProvider("test-only"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING };
}

test("Source authoring permits structural whitespace without editing science or changing other stages", () => {
  for (const stage of ["source_resolution_digest", "source_formula_ledger"]) {
    const text = researchAuthoringGuidance(stage, true).join("\n");
    assert.match(text, /one complete JSON object/);
    assert.match(text, /Structural line breaks and short indentation are allowed/);
    assert.match(text, /single minified line is not required/);
    assert.doesNotMatch(text, /with no indentation outside string values/);
    assert.match(text, /Do not remove whitespace inside scientific prose, TeX, source code or other strings/);
    assert.match(text, /Fill every required field; concise is not incomplete/);
    assert.match(text, /Raw replies remain archived unchanged/);
    assert.deepEqual(researchAuthoringGuidance(stage, false), []);
  }
  for (const stage of ["literature_survey", ...Object.keys(RESEARCH_STAGE_SCHEMAS)]) {
    const text = researchAuthoringGuidance(stage, true).join("\n");
    assert.match(text, /one compact JSON object with no indentation outside string values/);
    assert.doesNotMatch(text, /Structural line breaks/);
  }
});

for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS).filter(id => id !== "program_execution")) {
  test(`${stageId}: effective authoring guide keeps schema, protocol identity and input values unchanged`, () => {
    const req = request(stageId), before = JSON.stringify(req), schema = researchStageSchema(stageId);
    const prepared = manualResearchProtocol.prepare(req);
    assert.match(prepared.prompt, /AUTHORING INTERFACE v1/);
    assert.match(prepared.prompt, /compact JSON object/);
    assert.match(prepared.prompt, /Do not remove whitespace inside scientific prose, TeX, source code/);
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
    assert.deepEqual(prepared.responseTemplate.contentSchema, schema.content);
    assert.equal(JSON.stringify(req), before);
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
    const decoded = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS");
    assert(Array.isArray(decoded));
    for (const artifact of req.artifacts) assert.deepEqual(decoded.find(a => a.id === artifact.id), artifact);
    const legacy = { ...req }; delete legacy.forwardRuntimePolicy;
    const old = manualResearchProtocol.prepare(legacy);
    assert.doesNotMatch(old.prompt, /AUTHORING INTERFACE v1/);
    for (const instruction of schema.scientificInstructions) assert(old.prompt.includes(instruction));
  });
}

test("review guidance preserves the three separate scientific judgments without a status rewrite", () => {
  const text = manualResearchProtocol.prepare(request("derivation_review")).prompt;
  assert.match(text, /A correct negative result can support an open question/);
  assert.match(text, /CURRENT mathematical premise or argument/);
  assert.match(text, /keep remainingClaims and remainingContribution insufficient or unassessed/);
  assert.match(text, /Do not relabel failed or unresolved current checks as passed boundary checks/);
  assert.doesNotMatch(text, /Correct algebra proving the target premise false is not a pass/);
  assert.match(text, /decision.reviewStatus describes whether the review was performed, not its scientific verdict/);
  assert.match(text, /complete for a performed review even if its content.status is failed or inconclusive/);
  assert.match(text, /A complete review is not necessarily a passed review/);
  assert.match(text, /never label a continuing author conversation fresh_context_same_model/);
  assert.match(text, /does not create a review artifact, support event or passed check/);
});

test("compact review guidance preserves full coverage, uncertainty and independent evidence instead of imposing a length gate", () => {
  for (const stage of ["derivation_review", "computation_review", "manuscript_review", "journal_fit_review"]) {
    const text = researchAuthoringGuidance(stage, true).join("\n");
    assert.match(text, /read and assess every required input, check and decisive output/);
    assert.match(text, /Keep every required field, actual defect, uncertainty and evidence binding/);
    assert.match(text, /state shared provenance and global limitations once/);
    assert.match(text, /no word limit, omitted check, weaker review or permission to claim unread evidence/);
    assert.deepEqual(researchAuthoringGuidance(stage, false), []);
  }
  assert.doesNotMatch(researchAuthoringGuidance("derivation_execution", true).join("\n"), /COMPACT COMPLETE REVIEW/);
});

test("review input checklist exposes the existing complete-input declaration without filling a verdict", () => {
  for (const stageId of ["derivation_review", "computation_review", "manuscript_review", "journal_fit_review"]) {
    for (const forward of [true, false]) {
      const req = request(stageId); if (!forward) delete req.forwardRuntimePolicy;
      const before = JSON.stringify(req), schema = researchStageSchema(stageId);
      const prepared = manualResearchProtocol.prepare(req);
      const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
      const binding = template.reviewInputBindings as Record<string, unknown>;
      assert.deepEqual(binding.requiredReviewedArtifactIds, schema.requiredInputKinds.map(kind => req.artifacts.find(item => item.kind === kind)!.id));
      assert.deepEqual(binding.missingRequiredInputKinds, []);
      assert.match(String(binding.placement), /reading alone is not review/);
      assert.match(String(binding.placement), /no scientific status or finding/);
      assert.match(prepared.prompt, /decision.readArtifactIds alone does not satisfy/);
      assert.deepEqual(template.contentSchema, schema.content);
      assert.deepEqual((template.envelope as { artifacts: { content: unknown }[] }).artifacts[0].content, {});
      assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
      assert.equal(JSON.stringify(req), before);
    }
  }
  assert.equal(manualResearchProtocol.prepare(request("derivation_plan")).responseTemplate.reviewInputBindings, undefined);
});

test("contribution guidance uses existing early-stage fields without an extra gate, call or invented novelty", () => {
  const stages = ["idea_generation", "idea_confirmation", "research_target_contract"];
  const design = manualResearchProtocol.prepare(request(stages[0])).prompt;
  assert.match(design, /same five candidates/);
  assert.match(design, /closest supplied baseline/);
  assert.match(design, /decisive test that could refute it/);
  assert.match(design, /proposed work is not established novelty/);
  assert.match(design, /no extra mandatory call, field or candidate/);
  const selection = manualResearchProtocol.prepare(request(stages[1])).prompt;
  assert.match(selection, /integrationRationale, contributionRoles, rejectedAlternatives and risks/);
  assert.match(selection, /cheapest load-bearing falsification/);
  assert.match(selection, /never promote an excluded candidate or invent an unlisted target/);
  assert.match(selection, /existing evidence-bound adverse decision/);
  assert.match(selection, /do not create a new gate or repeat the board/);
  const contract = manualResearchProtocol.prepare(request(stages[2])).prompt;
  assert.match(contract, /retain the exact accepted selection question/);
  assert.match(contract, /successCriteria, obligations and minimumContribution/);
  assert.match(contract, /separately from analytic\/numerical correctness/);
  assert.match(contract, /A provisional target may proceed with explicit unresolved obligations/);
  assert.match(contract, /Do not require future numerical results now/);
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS).filter(id => id !== "program_execution")) {
    const req = request(stage), before = JSON.stringify(req), schema = researchStageSchema(stage);
    const prepared = manualResearchProtocol.prepare(req);
    assert.deepEqual(prepared.responseTemplate.contentSchema, schema.content);
    assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
    assert.equal(JSON.stringify(req), before);
    if (!stages.includes(stage)) assert.doesNotMatch(prepared.prompt, /CONTRIBUTION DESIGN:|CONTRIBUTION SELECTION:|CONTRIBUTION CONTRACT:/);
    const old = { ...req }; delete old.forwardRuntimePolicy;
    assert.doesNotMatch(manualResearchProtocol.prepare(old).prompt, /CONTRIBUTION DESIGN:|CONTRIBUTION SELECTION:|CONTRIBUTION CONTRACT:/);
  }
});

test("scope kind guide exposes existing lifecycle restrictions without migrating schemas or authoring a verdict", () => {
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS).filter(id => id !== "program_execution")) {
    for (const forward of [true, false]) {
      const req = request(stageId); if (!forward) delete req.forwardRuntimePolicy;
      const before = JSON.stringify(req), schema = researchStageSchema(stageId);
      const prepared = manualResearchProtocol.prepare(req);
      const template = readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE") as Record<string, unknown>;
      assert.deepEqual(template.contentSchema, schema.content);
      assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
      assert.equal(JSON.stringify(req), before);
      if (schema.content.properties?.scopeChanges) {
        const guide = template.scopeChangeRules as Record<string, unknown>;
        assert.deepEqual(guide.allowedStatusesByKind, { claim: ["blocked", "withdrawn"], dependency: ["invalid", "unresolved", "supported"] });
        assert.match(String(guide.claimSupport), /not a scopeChanges lifecycle event/);
        assert.match(String(guide.claimSupport), /Never falsely block or withdraw/);
        assert.match(String(guide.dependencySupport), /existing independent-review and complete-parent rules/);
        assert.match(String(guide.dependencySupport), /parents first/);
        assert.deepEqual(guide.dischargeStages, { data: ["data_intake_validation"], premise: ["data_intake_validation", "derivation_review"], derivation: ["derivation_review"],
          computation: ["computation_review"], novelty: ["evidence_synthesis", "journal_fit_review"], minimum_contribution: ["evidence_synthesis"] });
        assert.match(String(guide.placement), /use \[\] when none occurred/);
        assert.match(prepared.prompt, /shared schema enum is not a list of valid claim\/status combinations/);
      } else {
        assert.equal(template.scopeChangeRules, undefined);
        assert.doesNotMatch(prepared.prompt, /RESPONSE_STRUCTURE.scopeChangeRules/);
      }
    }
  }
});

test("adverse synthesis guidance permits reporting gaps, never a fabricated computational pass", () => {
  const text = manualResearchProtocol.prepare(request("evidence_synthesis")).prompt;
  assert.match(text, /permits a complete insufficient synthesis, not computational support/);
  assert.match(text, /transitive interpretations or fulfilled computational obligations/);
  assert.match(text, /not advance to a candidate manuscript/);
  assert.doesNotMatch(text, /Computation-required paths additionally require complete accepted computation review/);
});

test("derivation and calculation reference guides distinguish frozen IDs from prose and Ledger entries", () => {
  const plan = manualResearchProtocol.prepare(request("derivation_plan")).prompt;
  assert.match(plan, /assumptionIds contains exact frozen Research Contract claimEvidenceContract.dependencies\[\].id/);
  assert.match(plan, /does not contain Source Formula Ledger assumption\/constraint entry IDs/);
  const calc = manualResearchProtocol.prepare(request("calculation_need_check")).prompt;
  assert.match(calc, /unresolvedObligations contains exact frozen Research Contract claimEvidenceContract.obligations\[\].id/);
  assert.match(calc, /not dependency IDs or explanation strings/);
  assert.match(calc, /Preserve every actual unresolved obligation/);
  assert.doesNotMatch(plan, /CALCULATION OBLIGATION FIELD/);
  assert.doesNotMatch(calc, /DERIVATION REFERENCE FIELD/);
  for (const stage of ["derivation_plan", "calculation_need_check", "derivation_review"]) {
    const req = request(stage); delete req.forwardRuntimePolicy;
    assert.doesNotMatch(manualResearchProtocol.prepare(req).prompt, /DERIVATION REFERENCE FIELD|CALCULATION OBLIGATION FIELD|REVIEW COMPLETION FIELD/);
  }
});

test("data intake guidance declares resolvable payload selectors and honest central-input nonpass", () => {
  const req = request("data_intake_validation"), before = JSON.stringify(req);
  const prepared = manualResearchProtocol.prepare(req), text = prepared.prompt;
  assert.match(text, /usableSelectors contains existing JSON Pointers relative to the supplied evidence record payload/);
  assert.match(text, /not prose section citations, filenames or local filesystem paths/);
  assert.match(text, /complete \/text value may be selected/);
  assert.match(text, /nonusable input may have an empty usableSelectors array/);
  assert.match(text, /requirement=central is missing, invalid or unresolved, choose content.status=blocked, not partial/);
  assert.match(text, /partial is reserved for nonusable optional inputs/);
  assert.match(text, /blocked is a valid scientific disclosure, not a request to end the task/);
  assert.match(text, /still produce mandatory Final Report/);
  assert.match(text, /Never move an actual acceptance defect out of checks just to obtain usable status/);
  assert.match(text, /content.status=blocked, failed, inconclusive or not_executed cannot pair with disposition=advance/);
  assert.match(text, /boundary uses disposition=close_evidence_insufficient/);
  assert.match(text, /requires actual cited evidence, an authored boundary judgment, decision.reviewStatus=complete/);
  assert.match(text, /Keep the complete nonpass artifact when valid;/);
  assert.match(text, /not a task-terminal command before Final Report/);
  assert.deepEqual(prepared.responseTemplate.contentSchema, researchStageSchema(req.stageId).content);
  assert.equal(JSON.stringify(req), before);
  const legacy = { ...req }; delete legacy.forwardRuntimePolicy;
  assert.doesNotMatch(manualResearchProtocol.prepare(legacy).prompt, /DATA INTAKE FIELD GUIDE/);
  assert.doesNotMatch(manualResearchProtocol.prepare(legacy).prompt, /NONPASS ENVELOPE GUIDE/);
  assert.doesNotMatch(manualResearchProtocol.prepare(request("data_contract")).prompt, /DATA INTAKE FIELD GUIDE/);
});

test("effective execution/preparation instruction removes the obsolete separate-approval command only", () => {
  const text = manualResearchProtocol.prepare(request("program_data_preparation")).prompt;
  assert.doesNotMatch(text, /Execution requires separate explicit approval of these exact bytes/);
  assert.match(text, /no separate execution approval is required/);
  assert.match(text, /same effective 30-minute|defaults to 30 minutes/);
  assert.match(text, /real receipts remain mandatory/);
});

test("input role guide distinguishes logical sources from real runtime bytes and cannot waive required data", () => {
  for (const stage of ["calculation_need_check", "programming_plan", "program_data_preparation"]) {
    const text = manualResearchProtocol.prepare(request(stage)).prompt;
    assert.match(text, /requiredDataNeedIds preserves logical scientific dependencies/);
    assert.match(text, /inputDataNeedIds instead declares original external files/);
    assert.match(text, /This does not waive an actually required external dataset/);
    assert.match(text, /Never change a frozen input inventory or accepted plan/);
  }
});

test("planning guidance defers unnecessary implementation choices without reopening accepted commitments", () => {
  for (const stage of ["research_target_contract", "derivation_plan", "calculation_need_check", "programming_plan"]) {
    const text = manualResearchProtocol.prepare(request(stage)).prompt;
    assert.match(text, /Programming Plan fixes executable methods/);
    assert.match(text, /already accepted methods, points, thresholds and other commitments remain binding/);
    assert.match(text, /before results are observed/);
    assert.match(text, /no extra global work-count cutoff/);
  }
});

test("complete source coverage uses concise author reasons, not truncated or mechanically guessed classifications", () => {
  for (const stage of ["source_formula_ledger", "derivation_plan", "derivation_execution"]) {
    const text = researchAuthoringGuidance(stage, true).join(" ");
    assert.match(text, /retain every required canonical source entry/);
    assert.match(text, /Avoid generic bulk classifications or a default scientific role/);
    assert.match(text, /all schema-required fields/);
    assert.deepEqual(researchAuthoringGuidance(stage, false), []);
  }
});
