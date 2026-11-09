import assert from "node:assert/strict";
import test from "node:test";
import { projectResearchScope, validateResearchScopeChanges, researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { validateResearchStageContent, validateResearchStageDisposition } from "../src/v4/scientificValidation.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
function base() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  return artifacts;
}
const change = (id: string, status: string, kind = "dependency") => ({ kind, id, status, reason: "Explicit test evidence boundary.", evidenceIds: ["source_formula_ledger:source_formula_ledger"] });
test("initial unresolved future work remains viable but not supported", () => {
  const scope = projectResearchScope(base());
  assert.equal(scope.centralTargetViable, true);
  assert.equal(scope.minimumContributionViable, true);
  assert.equal(scope.retainedDependenciesSupported, false);
  assert.deepEqual(scope.unresolvedRetainedDependencyIds, ["A1", "X1"]);
});

test("positive scientific claim assessment is not an allowed claim lifecycle event", () => {
  const artifacts = base(), before = JSON.stringify(artifacts);
  for (const status of ["supported", "unresolved", "invalid"]) {
    assert.match(validateResearchScopeChanges(artifacts, [change("C1", status, "claim")]).join(" "), /Claim C1 may only be blocked or withdrawn/);
  }
  assert.deepEqual(validateResearchScopeChanges(artifacts, []), []);
  assert.equal(projectResearchScope(artifacts).claimStatuses.C1, "active");
  assert.equal(JSON.stringify(artifacts), before);
});

test("kind-specific guidance does not make claim-only statuses legal dependency events", () => {
  for (const status of ["blocked", "withdrawn"]) {
    assert.match(validateResearchScopeChanges(base(), [change("A1", status)]).join(" "), /Dependency A1 has an invalid support event/);
  }
  for (const status of ["blocked", "withdrawn"]) {
    assert.deepEqual(validateResearchScopeChanges(base(), [change("C1", status, "claim")]), []);
  }
});
test("initial unresolved can receive one explicit evidence discharge without rewriting RC", () => {
  const artifacts = base(); const before = JSON.stringify(artifacts.at(-1));
  const event = researchFixtureArtifact("derivation_review", { scopeChanges: [change("A1", "supported")] });
  const scope = projectResearchScope([...artifacts, event]);
  assert.equal(scope.dependencyStatuses.A1, "supported");
  assert.deepEqual(scope.issues, []);
  assert.equal(JSON.stringify(artifacts.at(-1)), before);
});
test("support discharge cannot be empty, duplicated, or made before its actual review", () => {
  assert.match(validateResearchScopeChanges(base(), [{ ...change("A1", "supported"), evidenceIds: [] }]).join(" "), /explicit new evidence/);
  assert.match(validateResearchScopeChanges(base(), [change("A1", "supported"), change("A1", "supported")]).join(" "), /Duplicate|once/);
  const artifacts = base(); const request = researchFixtureRequest("data_need_check", artifacts); const result = providedResearchTestResult(request);
  result.artifacts[0].content.scopeChanges = [change("X1", "supported")];
  assert.match(validateResearchStageContent("data_need_check", result.artifacts[0].content, { artifacts, readArtifactIds: artifacts.map(x => x.id) }).join(" "), /actual validation\/review stage/);
});
test("invalid dependency and previously revoked support cannot revive or soften", () => {
  const artifacts = base();
  artifacts.push(researchFixtureArtifact("review", { scopeChanges: [change("A1", "supported"), change("N1", "unresolved")] }));
  assert.match(validateResearchScopeChanges(artifacts, [change("N1", "supported")]).join(" "), /revoked support/);
  artifacts.push(researchFixtureArtifact("failure", { scopeChanges: [change("P1", "invalid"), change("C1", "blocked", "claim")] }));
  assert.match(validateResearchScopeChanges(artifacts, [change("P1", "unresolved")]).join(" "), /cannot be restored/);
  assert.match(validateResearchScopeChanges(artifacts, [change("P1", "supported")]).join(" "), /cannot be restored/);
});
test("withdrawn claims cannot be relabeled blocked or recreated and unknown IDs cannot enter scope", () => {
  const artifacts = base(); artifacts.push(researchFixtureArtifact("withdrawal", { scopeChanges: [change("C1", "withdrawn", "claim")] }));
  assert.match(validateResearchScopeChanges(artifacts, [change("C1", "blocked", "claim")]).join(" "), /cannot be restored/);
  assert.match(validateResearchScopeChanges(artifacts, [change("new-claim", "withdrawn", "claim")]).join(" "), /unknown frozen/);
  assert.match(validateResearchScopeChanges(artifacts, [change("new-model", "supported")]).join(" "), /unknown frozen/);
});
test("novelty/minimum-contribution loss propagates transitively and cannot leave a retained central claim", () => {
  assert.match(validateResearchScopeChanges(base(), [change("N1", "invalid")]).join(" "), /reaches retained claim/);
  const artifacts = base(); artifacts.push(researchFixtureArtifact("failure", { scopeChanges: [change("N1", "invalid"), change("C1", "blocked", "claim")] }));
  const scope = projectResearchScope(artifacts);
  assert.deepEqual(scope.issues, []);
  assert.equal(scope.centralTargetViable, false);
  assert.equal(scope.minimumContributionViable, false);
});
test("optional module withdrawal is allowed only when frozen central/minimum dependencies survive", () => {
  const artifacts = base(); const cec = rec(artifacts.at(-1)!.content.claimEvidenceContract);
  (cec.dependencies as unknown[]).push({ id: "O1", kind: "data", description: "Optional module only.", dependsOn: [], status: "unresolved", evidenceIds: [] });
  (cec.claims as unknown[]).push({ id: "C2", role: "optional", statement: "Optional claim.", dependencyIds: ["O1"], successCriterion: "Declared optional result.", evidenceRequirementIds: ["R4"] });
  (cec.obligations as unknown[]).push({ id: "R4", claimIds: ["C2"], type: "data", description: "Optional input.", acceptanceCriterion: "Optional data usable." });
  const scope = projectResearchScope([...artifacts, researchFixtureArtifact("optional_withdrawal", { scopeChanges: [change("O1", "invalid"), change("C2", "withdrawn", "claim")] })]);
  assert.deepEqual(scope.issues, []); assert.equal(scope.centralTargetViable, true); assert.equal(scope.minimumContributionViable, true);
  assert.deepEqual(scope.retainedClaimIds, ["C1"]);
});
test("cyclic and dangling scientific dependency graphs cannot be interpreted as viable evidence", () => {
  const artifacts = base(); const deps = rows(rec(artifacts.at(-1)!.content.claimEvidenceContract).dependencies);
  deps[0].dependsOn = ["M1"]; assert.match(projectResearchScope(artifacts).issues.join(" "), /cycle/);
  deps[0].dependsOn = ["missing"]; assert.match(projectResearchScope(artifacts).issues.join(" "), /unknown dependency/);
});
test("explicit central failure may close but never forward under a different implicit model", () => {
  const artifacts = base(); const request = researchFixtureRequest("data_need_check", artifacts); const result = providedResearchTestResult(request);
  result.artifacts[0].content.scopeChanges = [change("P1", "invalid"), change("C1", "blocked", "claim")];
  const context = { artifacts, readArtifactIds: artifacts.map(x => x.id) };
  assert.match(validateResearchStageDisposition(result, context).join(" "), /requires explicit scientific closure/);
  result.disposition = "close_invalid_premise"; assert.deepEqual(validateResearchStageDisposition(result, context), []);
});
