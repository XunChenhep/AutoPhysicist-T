import assert from "node:assert/strict";
import test from "node:test";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
function setup() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stage of ["idea_generation", "novelty_context_check", "idea_confirmation", "research_target_contract"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stage, artifacts)); artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stage));
  }
  artifacts.push(researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", sourceInputFingerprint: "a".repeat(64), record: { sourceIdentity: "synthetic-dataset-v1", accessLevel: "numeric_payload", payload: { fit: [{ x: 1, y: 2, error: 0.1 }], holdout: [{ x: 3, y: 6, error: 0.2 }] } } }, "data_auto_acquisition", "external:data"));
  const common = { summary: "Explicit data branch fixture.", limitations: ["Synthetic data, not empirical measurements."], scopeChanges: [] };
  const inputs = ["D1", "D2"].map((id, i) => ({ id, obligationIds: ["R1"], purpose: i ? "holdout" : "fit", description: "Declared independent toy data subset.", requirement: "central", availability: "supplied", evidenceIds: ["external:data"] }));
  const dnc = { ...common, status: "data_required", inputs, obligationCoverage: [{ obligationId: "R1", disposition: "input", inputIds: ["D1", "D2"], evidenceIds: ["external:data"], reason: "Explicit toy dataset validation." }, { obligationId: "R2", disposition: "future_derivation", inputIds: [], evidenceIds: [], reason: "Future algebra." }, { obligationId: "R3", disposition: "future_computation", inputIds: [], evidenceIds: [], reason: "Future execution." }] };
  artifacts.push(researchFixtureArtifact("data_need_check", dnc));
  const dc = { ...common, requirements: ["D1", "D2"].map((dataNeedId, i) => ({ dataNeedId, sourceIdentity: "synthetic-dataset-v1", requiredAccess: "numeric_payload", quantities: ["x", "y", "error"], unitsAndNormalization: "Same arbitrary toy units.", uncertaintyRequirement: "Each observation includes its disclosed error.", domainCoverage: "Declared fit and separate held-out points.", independenceRequirement: i ? "No held-out point enters fitting." : "Only the declared fit subset enters fitting.", disjointFromDataNeedIds: i ? ["D1"] : [], acceptanceChecks: ["Check numeric values, errors and exact split selectors."], fallbackBoundary: "Missing data remains evidence insufficient." })) };
  artifacts.push(researchFixtureArtifact("data_contract", dc));
  const acq = { ...common, acquisitions: ["D1", "D2"].map(dataNeedId => ({ dataNeedId, status: "supplied", evidenceArtifactIds: ["external:data"], sourceIdentity: "synthetic-dataset-v1", accessLevel: "numeric_payload", reason: "Exact uploaded toy bytes, not a live download." })) };
  artifacts.push(researchFixtureArtifact("data_auto_acquisition", acq));
  const intake = { ...common, status: "usable", validations: ["D1", "D2"].map((dataNeedId, i) => ({ dataNeedId, status: "usable", evidenceArtifactIds: ["external:data"], checks: [{ id: `check-${dataNeedId}`, subjectId: dataNeedId, status: "passed", method: "Inspect exact payload values and declared disjoint split.", finding: "Explicit synthetic values, errors and split are present.", evidenceIds: ["external:data"] }], unitsAndNormalization: "Unchanged toy units.", uncertaintyAssessment: "Per-row error present, no hidden covariance claim.", independenceAssessment: "Distinct declared fit and holdout payload arrays; no claim about external empirical independence.", independenceStatus: i ? "verified" : "not_applicable", usableSelectors: [i ? "/payload/holdout" : "/payload/fit"], reason: "Exact synthetic payload has the stipulated fields." })) };
  const context = { artifacts, readArtifactIds: artifacts.map(x => x.id) };
  return { artifacts, dnc, dc, acq, intake, context };
}
test("nonempty fit/holdout data chain accepts explicit source identity, numeric payload, errors and disjoint selectors", () => {
  const x = setup();
  for (const [stage, value] of [["data_need_check", x.dnc], ["data_contract", x.dc], ["data_auto_acquisition", x.acq], ["data_intake_validation", x.intake]] as const)
    assert.deepEqual(validateResearchStageContent(stage, value, x.context), [], stage);
});
test("holdout contract must declare all fit inputs disjoint", () => {
  const x = setup(); x.dc.requirements[1].disjointFromDataNeedIds = [];
  assert.match(validateResearchStageContent("data_contract", x.dc, x.context).join(" "), /every fit input/);
});
test("same raw evidence is permitted for explicit separate subsets, but identical selector cannot prove holdout independence", () => {
  const x = setup(); x.intake.validations[1].usableSelectors = ["/payload/fit"];
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /share an identical/);
});
test("unresolved independence, missing numeric payload, or invented selectors cannot become usable data", () => {
  const x = setup(); x.intake.validations[1].independenceStatus = "unresolved";
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /independence/);
  x.intake.validations[1].independenceStatus = "verified";
  rec(x.artifacts.find(a => a.id === "external:data")!.content.record).accessLevel = "full_text";
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /numeric evidence/);
  rec(x.artifacts.find(a => a.id === "external:data")!.content.record).accessLevel = "numeric_payload";
  x.intake.validations[1].usableSelectors = ["/nonexistent-table"];
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /does not resolve/);
});
test("missing central heldout data remains blocked, not optional partial or a verified negative premise", () => {
  const x = setup(); x.intake.status = "partial"; x.intake.validations[1].status = "missing";
  assert.match(validateResearchStageContent("data_intake_validation", x.intake, x.context).join(" "), /Missing central input/);
});
test("data acquisition cannot swap its frozen source identity or infer download success from a paper citation", () => {
  const x = setup(); x.acq.acquisitions[1].sourceIdentity = "unapproved-other-dataset";
  assert.match(validateResearchStageContent("data_auto_acquisition", x.acq, x.context).join(" "), /contracted source identity/);
  x.acq.acquisitions[1].sourceIdentity = "synthetic-dataset-v1";
  rows(x.artifacts.find(a => a.kind === "data_contract")!.content.requirements)[1].sourceIdentity = "different-declared-source";
  assert.match(validateResearchStageContent("data_auto_acquisition", x.acq, x.context).join(" "), /contracted source identity/);
});
