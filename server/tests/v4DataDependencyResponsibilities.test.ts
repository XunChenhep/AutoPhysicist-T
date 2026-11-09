import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { dataDependencyResponsibilities, DATA_DEPENDENCY_RESPONSIBILITY_VERSION, validateDataDependencyResponsibilities } from "../src/v4/dataDependencyResponsibilities.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { researchAuthoringGuidance } from "../src/v4/researchAuthoringGuidance.js";
import { projectResearchScope, researchRecord, researchRows } from "../src/v4/scientificScope.js";
import { validateResearchStageContent, validateResearchStageDisposition } from "../src/v4/scientificValidation.js";
import { STAGE_CONTINUITY_BINDING } from "../src/v4/stageContinuityPolicy.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function setup() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract", "data_need_check", "data_contract", "data_auto_acquisition"]) {
    const output = providedResearchTestResult(researchFixtureRequest(stage, artifacts)).artifacts[0];
    if (stage === "research_target_contract") {
      const contract = researchRecord(output.content.claimEvidenceContract);
      contract.dependencies = [...researchRows(contract.dependencies), {
        id: "D-DATA-1", kind: "data", description: "Synthetic optional comparison evidence still needs scientific assessment.",
        dependsOn: [], status: "unresolved", evidenceIds: [],
      }];
      contract.claims = [...researchRows(contract.claims), {
        id: "C3", role: "optional", statement: "Synthetic optional comparison, not part of the frozen minimum.",
        dependencyIds: ["D-DATA-1"], successCriterion: "Explicitly assess the complete synthetic evidence.", evidenceRequirementIds: ["R1"],
      }];
    }
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stage));
  }
  const result = providedResearchTestResult(researchFixtureRequest("data_intake_validation", artifacts));
  return { artifacts, result, content: result.artifacts[0].content,
    context: { artifacts, readArtifactIds: artifacts.map(artifact => artifact.id), allowDataDependencyResponsibilities: true } };
}

function event(status: string, evidenceIds: string[] = []) {
  return { kind: "dependency", id: "D-DATA-1", status,
    reason: status === "supported" ? "Explicit synthetic evidence assessment, not inferred from usable status."
      : "The optional scientific requirement is not established by the available synthetic record.", evidenceIds };
}

test("exact Intake responsibility exposes optional retained data work without assigning science or mutating authorities", () => {
  const x = setup(), original = JSON.stringify(x.artifacts);
  const guide = dataDependencyResponsibilities(x.artifacts)!;
  assert.equal(guide.version, DATA_DEPENDENCY_RESPONSIBILITY_VERSION);
  assert.equal(guide.responsibleStage, "data_intake_validation");
  assert.equal(guide.contractArtifactId, "research_target_contract:research_contract_bundle");
  assert.deepEqual(guide.dependencies, [{ dependencyId: "D-DATA-1",
    description: "Synthetic optional comparison evidence still needs scientific assessment.", parentDependencyIds: [],
    affectedRetainedClaimIds: ["C3"], requiredByMinimumContribution: false }]);
  assert.match(guide.placement, /supported, unresolved or invalid/);
  assert.match(guide.placement, /evidenceIds:\[\].*never invented support/);
  assert.match(guide.placement, /not a new field, stage or call/);
  assert.equal(JSON.stringify(x.artifacts), original);
  assert.equal(projectResearchScope(x.artifacts).dependencyStatuses["D-DATA-1"], "unresolved");
});

test("same usable Intake with omitted dependency assessment is rejected only under the new engine capability", () => {
  const x = setup();
  assert.deepEqual(validateResearchStageContent("data_intake_validation", x.content,
    { ...x.context, allowDataDependencyResponsibilities: false }), []);
  assert.match(validateResearchStageContent("data_intake_validation", x.content, x.context).join(" "),
    /Data Intake dependency D-DATA-1 needs exactly one explicit supported\/unresolved\/invalid/);
  assert.deepEqual(x.content.scopeChanges, []);
});

test("explicit unresolved optional data assessment passes without inventing evidence, forcing closure or changing minimum contribution", () => {
  const x = setup(); x.content.scopeChanges = [event("unresolved")];
  assert.deepEqual(validateResearchStageContent("data_intake_validation", x.content, x.context), []);
  assert.deepEqual(validateResearchStageDisposition(x.result, x.context), []);
  const after = projectResearchScope([...x.artifacts, researchFixtureArtifact("data_intake_validation", x.content)]);
  assert.equal(after.dependencyStatuses["D-DATA-1"], "unresolved");
  assert.equal(after.minimumContributionViable, true);
  assert.equal(after.centralTargetViable, true);
  assert.deepEqual(after.retainedClaimIds, ["C1", "C3"]);
});

test("explicit support still requires actual supplied evidence and cannot be inferred from the checklist", () => {
  const x = setup(); x.content.scopeChanges = [event("supported")];
  assert.match(validateResearchStageContent("data_intake_validation", x.content, x.context).join(" "), /explicit new evidence/);
  x.content.scopeChanges = [event("supported", ["invented:unread"])];
  assert.match(validateResearchStageContent("data_intake_validation", x.content, x.context).join(" "), /not supplied as a complete current input/);
  x.content.scopeChanges = [event("supported", ["external:method"])];
  assert.deepEqual(validateResearchStageContent("data_intake_validation", x.content, x.context), []);
  x.content.scopeChanges = [{ ...event("supported", ["external:method"]), reason: " " }];
  assert.match(validateResearchStageContent("data_intake_validation", x.content, x.context).join(" "), /reason must be a non-empty string/);
});

test("a declared invalid data dependency retains the existing affected-claim withdrawal rule", () => {
  const x = setup(); x.content.scopeChanges = [event("invalid", ["external:method"])];
  assert.match(validateResearchStageContent("data_intake_validation", x.content, x.context).join(" "), /Invalid dependency reaches retained claim C3/);
  x.content.scopeChanges = [event("invalid", ["external:method"]), {
    kind: "claim", id: "C3", status: "blocked", reason: "The actual invalid optional prerequisite blocks this claim.", evidenceIds: ["external:method"],
  }];
  assert.deepEqual(validateResearchStageContent("data_intake_validation", x.content, x.context), []);
  assert.deepEqual(validateResearchStageDisposition(x.result, x.context), []);
});

test("duplicate or wrong-status events do not satisfy a due data responsibility", () => {
  const x = setup();
  for (const changes of [[event("unresolved"), event("unresolved")], [event("withdrawn")],
    [{ ...event("unresolved"), kind: "claim" }], [{ ...event("unresolved"), id: "D-INVENTED" }]]) {
    assert.match(validateDataDependencyResponsibilities(x.artifacts, changes).join(" "), /D-DATA-1 needs exactly one/);
  }
});

test("transitive data prerequisites and minimum-only data work are due, while supported/withdrawn-only work is not repeated", () => {
  const x = setup(), contract = researchRecord(x.artifacts.find(artifact => artifact.kind === "research_contract_bundle")!.content.claimEvidenceContract);
  const dependencies = researchRows(contract.dependencies);
  dependencies.find(dependency => dependency.id === "D-DATA-1")!.dependsOn = ["D-DATA-ROOT"];
  contract.dependencies = [...dependencies, {
    id: "D-DATA-ROOT", kind: "data", description: "Synthetic data parent.", dependsOn: [], status: "unresolved", evidenceIds: [],
  }, {
    id: "D-MIN", kind: "data", description: "Synthetic minimum-only prerequisite.", dependsOn: [], status: "unresolved", evidenceIds: [],
  }];
  const minimum = researchRecord(contract.minimumContribution);
  minimum.dependencyIds = [...minimum.dependencyIds as string[], "D-MIN"];
  const guide = dataDependencyResponsibilities(x.artifacts)!;
  assert.deepEqual(guide.dependencies.map(dependency => dependency.dependencyId), ["D-DATA-1", "D-DATA-ROOT", "D-MIN"]);
  assert.deepEqual(guide.dependencies.find(dependency => dependency.dependencyId === "D-DATA-ROOT")!.affectedRetainedClaimIds, ["C3"]);
  assert.equal(guide.dependencies.find(dependency => dependency.dependencyId === "D-MIN")!.requiredByMinimumContribution, true);
  x.content.scopeChanges = [event("supported", ["external:method"]),
    { ...event("unresolved"), id: "D-DATA-ROOT" }, { ...event("unresolved"), id: "D-MIN" }];
  assert.match(validateResearchStageContent("data_intake_validation", x.content, x.context).join(" "), /complete parent dependencies.*D-DATA-ROOT/);
  x.artifacts.push(researchFixtureArtifact("scope_fixture", { scopeChanges: [{ kind: "claim", id: "C3", status: "withdrawn",
    reason: "Explicit synthetic optional withdrawal.", evidenceIds: [] }] }, "data_auto_acquisition"));
  assert.deepEqual(dataDependencyResponsibilities(x.artifacts)!.dependencies.map(dependency => dependency.dependencyId), ["D-MIN"]);
  x.artifacts.push(researchFixtureArtifact("scope_fixture_2", { scopeChanges: [{ ...event("supported", ["external:method"]), id: "D-MIN" }] }, "data_auto_acquisition"));
  assert.equal(dataDependencyResponsibilities(x.artifacts), null);
});

test("no contract or no data work produces no invented responsibilities, and guidance is creation-capability gated", () => {
  assert.equal(dataDependencyResponsibilities([]), null);
  assert.equal(dataDependencyResponsibilities(researchFixtureInitialArtifacts()), null);
  assert.doesNotMatch(researchAuthoringGuidance("data_intake_validation", true).join(" "), /DATA DEPENDENCY RESPONSIBILITIES/);
  assert.match(researchAuthoringGuidance("data_intake_validation", true, false, true).join(" "), /DATA DEPENDENCY RESPONSIBILITIES.*final existing stage.*unresolved/s);
  assert.doesNotMatch(researchAuthoringGuidance("derivation_review", true, false, true).join(" "), /DATA DEPENDENCY RESPONSIBILITIES/);
  assert.deepEqual(researchAuthoringGuidance("data_intake_validation", false, false, true), []);
});

function preparedIntake(continuity = true) {
  const x = setup();
  const request = { ...researchFixtureRequest("data_intake_validation", x.artifacts),
    manualProvider: fixedManualProvider("test-only-author"), forwardRuntimePolicy: FORWARD_RUNTIME_POLICY_BINDING,
    ...(continuity ? { stageContinuityPolicy: STAGE_CONTINUITY_BINDING } : {}) };
  const prepared = manualResearchProtocol.prepare(request);
  const bound = { ...request, preparedInput: prepared };
  return { request: bound, result: providedResearchTestResult(bound) };
}

test("new-policy prepare exposes the exact due checklist beside the response template and validate enforces it", () => {
  const { request, result } = preparedIntake();
  const template = request.preparedInput.responseTemplate;
  assert.deepEqual(template.stageContinuityPolicy, STAGE_CONTINUITY_BINDING);
  assert.deepEqual(template.dataDependencyResponsibilities, dataDependencyResponsibilities(request.artifacts));
  const encodedTemplate = researchRecord(readResearchPromptSection(request.preparedInput.prompt, "RESPONSE_STRUCTURE"));
  assert.deepEqual(encodedTemplate.dataDependencyResponsibilities, template.dataDependencyResponsibilities);
  assert.match(manualResearchProtocol.validate(result, request).join(" "), /Data Intake dependency D-DATA-1 needs exactly one/);
  result.artifacts[0].content.scopeChanges = [event("unresolved")];
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
});

test("historical prepare keeps the same scientific schema and does not acquire the new Intake gate from template-only metadata", () => {
  const old = preparedIntake(false), current = preparedIntake();
  assert.equal(old.request.preparedInput.responseTemplate.dataDependencyResponsibilities, undefined);
  assert.equal(old.request.preparedInput.responseTemplate.stageContinuityPolicy, undefined);
  assert.deepEqual(old.request.preparedInput.responseTemplate.contentSchema, current.request.preparedInput.responseTemplate.contentSchema);
  assert.deepEqual(manualResearchProtocol.validate(old.result, old.request), []);
  old.request.preparedInput.responseTemplate.dataDependencyResponsibilities = current.request.preparedInput.responseTemplate.dataDependencyResponsibilities;
  old.request.preparedInput.responseTemplate.stageContinuityPolicy = STAGE_CONTINUITY_BINDING;
  assert.deepEqual(manualResearchProtocol.validate(old.result, old.request), []);
});

test("new-policy Intake cannot silently disable completeness by losing or changing its prepared instruction binding", () => {
  for (const mutate of [
    (template: Record<string, unknown>) => { delete template.dataDependencyResponsibilities; },
    (template: Record<string, unknown>) => { delete template.stageContinuityPolicy; },
    (template: Record<string, unknown>) => { researchRecord(template.dataDependencyResponsibilities).version = "invented-version"; },
    (template: Record<string, unknown>) => { researchRecord(template.dataDependencyResponsibilities).dependencies = []; },
  ]) {
    const { request, result } = preparedIntake();
    mutate(request.preparedInput.responseTemplate);
    assert.notDeepEqual(manualResearchProtocol.validate(result, request), [], "A bound new-policy request must not turn a broken instruction identity into legacy acceptance.");
  }
});

test("the checklist remains instruction-only and an adverse no-artifact diagnostic does not fabricate an Intake assessment", () => {
  const { request, result } = preparedIntake();
  result.artifacts[0].content.scopeChanges = [event("unresolved")];
  result.artifacts[0].content.dataDependencyResponsibilities = request.preparedInput.responseTemplate.dataDependencyResponsibilities;
  assert.match(manualResearchProtocol.validate(result, request).join(" "), /not a declared scientific field/);
  result.artifacts = [];
  result.disposition = "close_evidence_insufficient";
  result.decision.reviewStatus = "complete";
  result.decision.remainingClaims = "insufficient";
  result.decision.remainingContribution = "insufficient";
  result.decision.summary = "The supplied evidence does not permit a complete valid Intake artifact; no data support is certified.";
  assert.deepEqual(manualResearchProtocol.validate(result, request), []);
});

test("new-policy convention guidance preserves scientific definitions and uncertainty meaning without choosing a physical result", () => {
  for (const stage of ["data_intake_validation", "derivation_plan", "derivation_execution", "derivation_review", "programming_plan", "computation_review", "evidence_synthesis"]) {
    const text = researchAuthoringGuidance(stage, true, false, true).join(" ");
    assert.match(text, /CONVENTION CONTINUITY.*exact frozen variables.*explicitly justify each conversion/s);
    assert.match(text, /If accepted authorities conflict.*do not silently choose one.*Leave affected comparisons unresolved/s);
    assert.match(text, /band is not automatically a one-standard-deviation error/);
    assert.match(text, /not a local conversion, automatic verdict or mandatory additional calculation\/call/);
    assert.doesNotMatch(text, /κ|kappa|Maxwell|0\.0153|lattice/);
    assert.doesNotMatch(researchAuthoringGuidance(stage, true).join(" "), /CONVENTION CONTINUITY/);
  }
});
