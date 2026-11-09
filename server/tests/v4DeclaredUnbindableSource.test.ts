import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS, researchStageSchema } from "../src/v4/scientificSchemas.js";
import { validateResearchStageDisposition, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { programmingSourceBindingIssues, preparationEvidenceIntegrityIssues, REFUSED_UNBINDABLE_LINEAGE } from "../src/v4/scientificEvidenceIntegrity.js";
import { SOURCE_ASSESSMENT_BINDING } from "../src/v4/sourceAssessmentPolicy.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";
import type { V4Artifact, V4StageResult } from "../src/v4/types.js";

type Case = { content: Record<string, unknown>; context: ResearchValidationContext };
const rehash = (artifact: V4Artifact) => { artifact.sha256 = researchFixtureArtifact(artifact.kind, artifact.content, artifact.stageId, artifact.id).sha256; };
function fixture(target = "programming_plan"): Case {
  const artifacts = researchFixtureInitialArtifacts();
  const ledger = artifacts.find(artifact => artifact.kind === "source_formula_ledger")!;
  Object.assign(ledger.content, { schemaVersion: "v4-source-assessment-v1", status: "recorded",
    equations: [{ id: "E1", sourceChunkId: "chunk-1", sourceExactTex: "q=2r", assessmentStatus: "unassessed" }], inlineMathEntries: [] });
  rehash(ledger);
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    const request = researchFixtureRequest(stageId, artifacts), result = providedResearchTestResult(request), content = result.artifacts[0].content;
    if (stageId === "derivation_plan") rows(content.steps)[0].sourceEntryIds = ["E1"];
    if (stageId === "derivation_execution") rec(content.analysis).sourceDependencyClosure = rows(rec(content.analysis).sourceDependencyClosure).filter(row => row.sourceEntryId === "E1");
    if (stageId === "programming_plan") for (const algorithm of rows(content.algorithms))
      algorithm.sourceBindings = [{ artifactId: ledger.id, sha256: ledger.sha256, locator: "/equations/0" }];
    if (stageId === target) return { content, context: { artifacts, readArtifactIds: artifacts.map(artifact => artifact.id),
      sourceAssessmentPolicy: SOURCE_ASSESSMENT_BINDING, allowEvidenceIntegrity: true, allowSupplementaryOutputs: true } };
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, content, stageId));
  }
  throw new Error(`Unsupported declared-unbindable fixture stage ${target}.`);
}
const upstream = (f: Case, kind: string) => f.context.artifacts.find(artifact => artifact.kind === kind)!;
/** The exact state that made the truth unrepresentable: an honest adverse Derivation Review. */
function barred(target = "programming_plan"): Case {
  const f = fixture(target), review = upstream(f, "derivation_review");
  review.content.status = "failed"; rehash(review);
  return f;
}
const binding = (f: Case) => rows(rows(f.content.algorithms)[0].sourceBindings)[0];

test("under a barred lineage the truthful binding is refused as a bare row and accepted as a declaration, and [] keeps working either way", () => {
  const f = barred();
  assert.match(programmingSourceBindingIssues(f.content, f.context).join(" "), /No sourceBindings entry/);
  binding(f).authority = REFUSED_UNBINDABLE_LINEAGE;
  assert.deepEqual(programmingSourceBindingIssues(f.content, f.context), []);
  // KILLER 1: the honest bootstrap/post-processor that imports nothing is untouched, barred lineage or not.
  for (const c of [barred(), fixture()]) {
    rows(c.content.algorithms)[0].sourceBindings = [];
    assert.deepEqual(programmingSourceBindingIssues(c.content, c.context), []);
  }
});

test("the declaration is refused on every row this stage would otherwise accept, and waives no repairable defect", () => {
  const valid = fixture();
  binding(valid).authority = REFUSED_UNBINDABLE_LINEAGE;
  assert.match(programmingSourceBindingIssues(valid.content, valid.context).join(" "), /cannot declare authority refused_unbindable_lineage/);
  // The decoy row cannot be dressed up: both sparse checks early-return on external_evidence, so sparse is empty.
  const decoy = barred(), method = upstream(decoy, "external_evidence");
  rows(decoy.content.algorithms)[0].sourceBindings = [{ artifactId: method.id, sha256: method.sha256, locator: "/record/text", authority: REFUSED_UNBINDABLE_LINEAGE }];
  assert.match(programmingSourceBindingIssues(decoy.content, decoy.context).join(" "), /cannot declare authority refused_unbindable_lineage/);
  // A repairable locator defect under a barred lineage keeps its own refusal AND refuses the declaration.
  const container = barred();
  Object.assign(binding(container), { locator: "/equations", authority: REFUSED_UNBINDABLE_LINEAGE });
  const issues = programmingSourceBindingIssues(container.content, container.context).join(" ");
  assert.match(issues, /needs an exact canonical equation\/inline\/source-statement entry locator/);
  assert.match(issues, /cannot declare authority refused_unbindable_lineage/);
});

test("a declared plan is a preserved record, never an execution permit: it cannot advance and no program may be prepared from it", () => {
  const f = barred(), request = researchFixtureRequest("programming_plan", [...f.context.artifacts]);
  const result = providedResearchTestResult(request) as V4StageResult;
  result.artifacts[0].content = f.content;
  binding(f).authority = REFUSED_UNBINDABLE_LINEAGE;
  assert.match(validateResearchStageDisposition({ ...result, disposition: "advance" }, f.context).join(" "), /cannot advance into execution/);
  // Closure stays open on purpose, so the truthful plan survives instead of vanishing with artifacts:[].
  assert.equal(validateResearchStageDisposition({ ...result, disposition: "close_evidence_insufficient" }, f.context)
    .some(issue => issue.includes("cannot advance into execution")), false);
  // The boundary the disposition gate cannot see: a failed stage still holds a recorded accepted plan.
  const prep = fixture("program_data_preparation"), plan = upstream(prep, "programming_plan");
  assert.deepEqual(preparationEvidenceIntegrityIssues(prep.content, prep.context), []);
  rows(rows(plan.content.algorithms)[0].sourceBindings)[0].authority = REFUSED_UNBINDABLE_LINEAGE; rehash(plan);
  assert.match(preparationEvidenceIntegrityIssues(prep.content, prep.context).join(" "), /no program package may be prepared from it/);
});

test("the variant is optional and creation-bound, so historical rows and the frozen base registry are unchanged", () => {
  const item = researchStageSchema("programming_plan", false, true).content.properties!.algorithms.items!.properties!.sourceBindings.items!;
  assert.deepEqual(item.required, ["artifactId", "sha256", "locator"]);
  assert.deepEqual(item.properties!.authority.enum, ["refused_unbindable_lineage"]);
  assert.equal(researchStageSchema("programming_plan").content.properties!.algorithms.items!.properties!.sourceBindings, undefined);
  const historical = fixture();
  assert.equal(Object.hasOwn(binding(historical), "authority"), false);
  assert.deepEqual(programmingSourceBindingIssues(historical.content, historical.context), []);
});
