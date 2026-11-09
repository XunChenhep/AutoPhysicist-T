import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { researchRows as rows } from "../src/v4/scientificScope.js";
import { validateResearchStageContent } from "../src/v4/scientificValidation.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function fixture(target: "idea_generation" | "derivation_plan" = "idea_generation") {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    const request = researchFixtureRequest(stageId, artifacts);
    const output = providedResearchTestResult(request).artifacts[0];
    if (stageId === target) {
      const context = { artifacts, readArtifactIds: artifacts.map(item => item.id) };
      return { content: output.content, context, validate: () => validateResearchStageContent(stageId, output.content, context) };
    }
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stageId));
  }
  throw new Error(`Missing synthetic diagnostic fixture for ${target}.`);
}

test("exact frozen source references and permitted empty subsets retain their acceptance semantics without mutation", () => {
  const f = fixture();
  rows(f.content.candidates)[1].sourceEntryIds = [];
  const before = structuredClone({ content: f.content, context: f.context });
  assert.deepEqual(f.validate(), []);
  assert.deepEqual({ content: f.content, context: f.context }, before);
});

test("unknown source references identify the complete candidate path and exact IDs without normalization", () => {
  const f = fixture();
  const unknown = ["E-1", "e1", "E1 ", "ledger:E1", "source_formula_ledger:source_formula_ledger"];
  rows(f.content.candidates)[2].sourceEntryIds = ["E1", ...unknown];
  const before = structuredClone({ content: f.content, context: f.context });
  assert.deepEqual(f.validate(), [
    `content.candidates[2].sourceEntryIds contains duplicate or unknown frozen IDs; unknown IDs: ${JSON.stringify(unknown)}; duplicate IDs: [].`,
  ]);
  assert.deepEqual({ content: f.content, context: f.context }, before);
});

test("known duplicate source IDs remain rejected and are reported once per distinct ID", () => {
  const f = fixture();
  rows(f.content.candidates)[4].sourceEntryIds = ["E1", "E1", "E1"];
  assert.deepEqual(f.validate(), [
    'content.candidates[4].sourceEntryIds contains duplicate or unknown frozen IDs; unknown IDs: []; duplicate IDs: ["E1"].',
  ]);
});

test("unknown and duplicate source IDs are distinguished without collapsing separate candidate errors", () => {
  const f = fixture();
  for (const index of [0, 2]) rows(f.content.candidates)[index].sourceEntryIds = ["missing-B", "E1", "missing-A", "missing-B", "E1", "missing-B"];
  assert.deepEqual(f.validate(), [0, 2].map(index =>
    `content.candidates[${index}].sourceEntryIds contains duplicate or unknown frozen IDs; unknown IDs: ["missing-B","missing-A"]; duplicate IDs: ["missing-B","E1"].`));
});

test("source diagnostics retain the complete derivation step path while unrelated reference diagnostics remain unchanged", () => {
  const f = fixture("derivation_plan");
  assert.deepEqual(f.validate(), []);
  const step = structuredClone(rows(f.content.steps)[0]);
  step.id = "D-2";
  step.sourceEntryIds = ["unknown-step-source", "unknown-step-source"];
  step.claimIds = ["unknown-claim"];
  (f.content.steps as unknown[]).push(step);
  assert.deepEqual(f.validate(), [
    'content.steps[1].sourceEntryIds contains duplicate or unknown frozen IDs; unknown IDs: ["unknown-step-source"]; duplicate IDs: ["unknown-step-source"].',
    'claimIds must be distinct accepted IDs; unknown ["unknown-claim"].\nreference only, no ID on this line is licensed for deletion: accepted ["C1"]\n',
  ]);
});

test("source reference structural validation still rejects malformed values before reference checks", () => {
  const f = fixture();
  rows(f.content.candidates)[2].sourceEntryIds = ["E1", 42];
  assert.deepEqual(f.validate(), ["content.candidates[2].sourceEntryIds[1] must be string."]);
});
