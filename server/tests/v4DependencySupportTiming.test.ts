import assert from "node:assert/strict";
import test from "node:test";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { projectResearchScope, researchArtifact, researchDependencyAncestors, researchRecord as rec, researchRows as rows, researchStrings as strings, validateResearchScopeChanges } from "../src/v4/scientificScope.js";
import { validateResearchStageContent, type ResearchValidationContext } from "../src/v4/scientificValidation.js";
import { executionCanonical, executionHash } from "../src/v4/programPackage.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureReceipt, researchFixtureRequest, researchFixtureVerifiedIds } from "./helpers/v4ResearchFixture.js";

interface StageCase { content: Record<string, unknown>; context: ResearchValidationContext }

// Entirely synthetic, in-memory fixtures. No real process, journal, API, or task is run.
function cases(transitive = false): Map<string, StageCase> {
  const artifacts = researchFixtureInitialArtifacts(); const result = new Map<string, StageCase>();
  for (const stage of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stage === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
    const request = researchFixtureRequest(stage, structuredClone(artifacts));
    const content = providedResearchTestResult(request).artifacts[0].content;
    if (stage === "research_target_contract") {
      // Author the test contract once, before acceptance; later validation must not rewrite it.
      const cec = rec(content.claimEvidenceContract);
      const ids = transitive ? ["I1", "I2"] : ["I1"];
      (cec.dependencies as unknown[]).push(...ids.map((id, index) => ({ id, kind: "derivation", description: "Conditional interpretation awaits the actual numerical result.", dependsOn: [index ? "I1" : "X1"], status: "unresolved", evidenceIds: [] })));
      (rows(cec.claims)[0].dependencyIds as string[]).push(...ids);
      (rec(cec.minimumContribution).dependencyIds as string[]).push(...ids);
    }
    result.set(stage, { content: structuredClone(content), context: { artifacts: request.artifacts, readArtifactIds: request.artifacts.map(item => item.id), verifiedExternalEvidenceIds: researchFixtureVerifiedIds(request.artifacts) } });
    artifacts.push(researchFixtureArtifact(RESEARCH_STAGE_SCHEMAS[stage].artifactKind, content, stage));
    if (stage === "computation_review") break;
  }
  return result;
}
const baseline = cases();
function stageCase(stage = "computation_review"): StageCase { return structuredClone(baseline.get(stage)!); }
function evidence(item: StageCase): string[] {
  return ["research_contract_bundle", "derivation_execution", "derivation_review", "program_execution"].map(kind => researchArtifact(item.context.artifacts, kind)!.id)
    .concat(String(researchArtifact(item.context.artifacts, "program_execution")!.content.receiptArtifactId));
}
function support(id: string, evidenceIds: string[]) { return { kind: "dependency", id, status: "supported", reason: "Synthetic review now checks the conditional derivation against the complete actual test receipt and independent control.", evidenceIds }; }
function addLateSupport(item: StageCase, id = "I1"): void {
  const evidenceIds = evidence(item);
  (item.content.scopeChanges as unknown[]).push(support(id, evidenceIds));
  (item.content.checks as unknown[]).push({ id: `late-${id}`, subjectId: id, status: "passed", method: "Read the accepted conditional derivation and compare the numerical output with its explicit regime and independent control.", finding: "The test-only interpretation is supported by the declared synthetic output.", evidenceIds });
  item.content.reviewedArtifactIds = [...new Set([...strings(item.content.reviewedArtifactIds), ...evidenceIds])];
}
function late(): StageCase { const item = stageCase(); addLateSupport(item); return item; }
function issues(item: StageCase, stage = "computation_review"): string[] { return validateResearchStageContent(stage, item.content, item.context); }
function receipt(item: StageCase): Record<string, unknown> { return rec(item.context.artifacts.find(artifact => artifact.id === "external:receipt")!.content.record); }
function rehashReceipt(item: StageCase): void {
  const record = receipt(item); const body = { ...record }; delete body.receiptSha256;
  record.receiptSha256 = executionHash(executionCanonical(body));
}
function currentCec(item: StageCase): Record<string, unknown> { return rec(researchArtifact(item.context.artifacts, "research_contract_bundle")!.content.claimEvidenceContract); }

test("conditional numerical interpretation remains honestly unresolved through the early derivation review", () => {
  const item = stageCase("derivation_review");
  assert.deepEqual(issues(item, "derivation_review"), []);
  assert.equal(projectResearchScope(item.context.artifacts).dependencyStatuses.I1, "unresolved");
  assert.deepEqual(issues(stageCase("calculation_need_check"), "calculation_need_check"), []);
});

test("early support cannot leap over a missing computation parent or fake its own numerical support", () => {
  const item = stageCase("derivation_review");
  (item.content.scopeChanges as unknown[]).push(support("I1", [researchArtifact(item.context.artifacts, "derivation_execution")!.id]));
  assert.match(issues(item, "derivation_review").join(" "), /I1.*complete parent dependencies.*X1/);
  (item.content.scopeChanges as unknown[]).push(support("X1", [researchArtifact(item.context.artifacts, "derivation_execution")!.id]));
  assert.match(issues(item, "derivation_review").join(" "), /X1.*actual validation\/review stage/);
  assert.match(issues(item, "derivation_review").join(" "), /Computation support X1.*actual admitted engine receipt/);
});

test("late fresh review discharges the conditional interpretation without modifying frozen history", () => {
  const item = late(); const before = structuredClone(item);
  assert.deepEqual(issues(item), []);
  assert.deepEqual(item, before);
  const projected = projectResearchScope([...item.context.artifacts, researchFixtureArtifact("computation_review", item.content)]);
  assert.equal(projected.dependencyStatuses.X1, "supported");
  assert.equal(projected.dependencyStatuses.I1, "supported");
  assert.equal(projected.retainedDependenciesSupported, true);
});

test("same atomic parent and child support is order-independent and transitive", () => {
  const item = structuredClone(cases(true).get("computation_review")!);
  addLateSupport(item, "I1"); addLateSupport(item, "I2");
  assert.deepEqual(issues(item), []);
  (item.content.scopeChanges as unknown[]).reverse();
  assert.deepEqual(issues(item), []);
  assert.deepEqual(researchDependencyAncestors(projectResearchScope(item.context.artifacts).dependencies, "I2"), ["I1", "X1", "A1", "P1"]);
});

test("unresolved parent or unsupported transitive ancestor rejects new late support", () => {
  const item = late(); item.content.scopeChanges = rows(item.content.scopeChanges).filter(row => row.id !== "X1");
  assert.match(issues(item).join(" "), /I1.*complete parent dependencies.*X1/);
  assert.match(issues(item).join(" "), /parent X1 bound to the same verified receipt/);
  const nested = structuredClone(cases(true).get("computation_review")!); addLateSupport(nested, "I2");
  assert.match(issues(nested).join(" "), /I2.*complete parent dependencies.*I1/);
});

test("parent support must itself cite this execution receipt, not a generic author summary", () => {
  const item = late(); rows(item.content.scopeChanges).find(row => row.id === "X1")!.evidenceIds = [researchArtifact(item.context.artifacts, "program_execution")!.id];
  assert.match(issues(item).join(" "), /parent X1 bound to the same verified receipt/);
});

test("accepted parent review is usable only when actually supplied with its matching receipt support", () => {
  const item = late(); const parentReview = researchFixtureArtifact("computation_review", stageCase().content);
  item.context.artifacts = [...item.context.artifacts, parentReview];
  item.context.readArtifactIds = [...item.context.readArtifactIds, parentReview.id];
  item.content.scopeChanges = rows(item.content.scopeChanges).filter(row => row.id === "I1");
  assert.deepEqual(issues(item), []);
  item.context.readArtifactIds = item.context.readArtifactIds.filter(id => id !== parentReview.id);
  assert.match(issues(item).join(" "), /parent X1 bound to the same verified receipt/);
});

test("same-atomic supports do not legitimize a cycle and traversal always terminates", () => {
  const item = late(); rows(currentCec(item).dependencies).find(row => row.id === "X1")!.dependsOn = ["I1"];
  assert.match(issues(item).join(" "), /RC dependency cycle/);
  assert.deepEqual(researchDependencyAncestors(projectResearchScope(item.context.artifacts).dependencies, "I1"), ["X1"]);
});

test("historical accepted support is not retroactively changed, but new events still need all parents", () => {
  const item = late(); const cec = currentCec(item);
  const i1 = rows(cec.dependencies).find(row => row.id === "I1")!;
  i1.status = "supported"; i1.evidenceIds = [researchArtifact(item.context.artifacts, "derivation_execution")!.id];
  const snapshot = structuredClone(item.context.artifacts);
  assert.equal(projectResearchScope(item.context.artifacts).dependencyStatuses.I1, "supported");
  assert.deepEqual(validateResearchScopeChanges(item.context.artifacts, []), []);
  assert.deepEqual(item.context.artifacts, snapshot);
  (cec.dependencies as unknown[]).push({ id: "I2", kind: "derivation", description: "New dependent", dependsOn: ["I1"], status: "unresolved", evidenceIds: [] });
  assert.match(validateResearchScopeChanges(item.context.artifacts, [support("I2", i1.evidenceIds as string[])]).join(" "), /I2.*complete parent dependencies.*X1/);
});

for (const [name, mutate, expected] of [
  ["missing receipt", (item: StageCase) => { item.context.artifacts = item.context.artifacts.filter(row => row.id !== "external:receipt"); }, /engine-verified process receipt/],
  ["not verified by engine", (item: StageCase) => { item.context.verifiedExternalEvidenceIds = []; }, /engine-verified process receipt/],
  ["operator receipt", (item: StageCase) => { item.context.artifacts.find(row => row.id === "external:receipt")!.content.admission = "operator_supplied"; }, /engine-verified process receipt/],
  ["API-authored receipt", (item: StageCase) => { item.context.artifacts.find(row => row.id === "external:receipt")!.author = "externally_supplied"; }, /engine-verified process receipt/],
  ["wrong program package", (item: StageCase) => { receipt(item).packageArtifactSha256 = "f".repeat(64); rehashReceipt(item); }, /exact accepted program package/],
  ["unconfirmed process", (item: StageCase) => { receipt(item).processExitConfirmed = false; rehashReceipt(item); }, /engine-verified process receipt/],
  ["missing declared output", (item: StageCase) => { receipt(item).missingOutputIds = ["O1"]; rehashReceipt(item); }, /engine-verified process receipt/],
  ["corrupt receipt body", (item: StageCase) => { receipt(item).runId = "different-unhashed-run"; }, /payload hash is inconsistent/],
  ["missing stdout bytes", (item: StageCase) => { delete rec(receipt(item).stdout).contentBase64; rehashReceipt(item); }, /complete output\/stdout\/stderr bytes/],
  ["wrong byte hash", (item: StageCase) => { rows(receipt(item).outputs)[0].sha256 = "f".repeat(64); rehashReceipt(item); }, /complete byte hash\/length/],
  ["incomplete output text", (item: StageCase) => { rows(receipt(item).outputs)[0].text = "excerpt"; rehashReceipt(item); }, /actual output bytes|complete byte-equivalent text/],
  ["unread verified receipt", (item: StageCase) => { item.context.readArtifactIds = item.context.readArtifactIds.filter(id => id !== "external:receipt"); }, /explicitly read, review, and cite/],
] as const) test(`late interpretation rejects ${name}`, () => {
  const item = late(); mutate(item); assert.match(issues(item).join(" "), expected);
});

for (const [name, mutate, expected] of [
  ["absent earlier review", (item: StageCase) => { item.context.artifacts = item.context.artifacts.filter(row => row.kind !== "derivation_review"); }, /accepted passed derivation review/],
  ["nonpassed earlier review", (item: StageCase) => { researchArtifact(item.context.artifacts, "derivation_review")!.content.status = "inconclusive"; }, /accepted passed derivation review/],
  ["catalog-only earlier review", (item: StageCase) => { item.context.readArtifactIds = item.context.readArtifactIds.filter(id => id !== researchArtifact(item.context.artifacts, "derivation_review")!.id); }, /explicitly read, review, and cite/],
  ["no dedicated check", (item: StageCase) => { item.content.checks = rows(item.content.checks).filter(row => row.subjectId !== "I1"); }, /exactly one dedicated passed check/],
  ["duplicate dedicated checks", (item: StageCase) => { (item.content.checks as unknown[]).push(structuredClone(rows(item.content.checks).find(row => row.subjectId === "I1")!)); }, /exactly one dedicated passed check/],
  ["unresolved dedicated check", (item: StageCase) => { rows(item.content.checks).find(row => row.subjectId === "I1")!.status = "unresolved"; }, /exactly one dedicated passed check/],
  ["receipt absent from dedicated evidence", (item: StageCase) => { rows(item.content.checks).find(row => row.subjectId === "I1")!.evidenceIds = evidence(item).filter(id => id !== "external:receipt"); }, /explicitly read, review, and cite/],
  ["prior review absent from scope event", (item: StageCase) => { rows(item.content.scopeChanges).find(row => row.id === "I1")!.evidenceIds = evidence(item).filter(id => id !== researchArtifact(item.context.artifacts, "derivation_review")!.id); }, /explicitly read, review, and cite/],
  ["prior review not explicitly reviewed", (item: StageCase) => { item.content.reviewedArtifactIds = strings(item.content.reviewedArtifactIds).filter(id => id !== researchArtifact(item.context.artifacts, "derivation_review")!.id); }, /explicitly read, review, and cite/],
  ["failed final review", (item: StageCase) => { item.content.status = "failed"; }, /passed fresh-context computation review/],
] as const) test(`late interpretation rejects ${name}`, () => {
  const item = late(); mutate(item); assert.match(issues(item).join(" "), expected);
});

test("independent-reviewer identity must remain engine-context verified", () => {
  const item = late(); item.content.reviewMode = "independent_reviewer"; item.content.reviewerIdentity = "separate-test-reviewer";
  assert.match(issues(item).join(" "), /Independent-reviewer identity requires operator-verified provenance/);
  item.context.independentReviewerIds = ["separate-test-reviewer"];
  assert.deepEqual(issues(item), []);
});

test("an unrelated late derivation without computational ancestry still cannot bypass its original stage", () => {
  const item = late(); rows(currentCec(item).dependencies).find(row => row.id === "I1")!.dependsOn = ["A1"];
  assert.match(issues(item).join(" "), /I1.*actual validation\/review stage/);
});

test("Evidence Synthesis cannot replace the late review or silently upgrade interpretation support", () => {
  const item = stageCase();
  const artifacts = [...item.context.artifacts, researchFixtureArtifact("computation_review", item.content)];
  const request = researchFixtureRequest("evidence_synthesis", artifacts);
  const content = providedResearchTestResult(request).artifacts[0].content;
  const context = { ...item.context, artifacts, readArtifactIds: artifacts.map(row => row.id) };
  rows(content.dependencyAssessments).find(row => row.dependencyId === "I1")!.status = "supported";
  assert.match(validateResearchStageContent("evidence_synthesis", content, context).join(" "), /I1 must match append-only support events/);
  content.scopeChanges = [support("I1", evidence(item))];
  assert.match(validateResearchStageContent("evidence_synthesis", content, context).join(" "), /I1.*actual validation\/review stage/);
});

test("invalidated or revoked derivation support cannot be revived through the late path", () => {
  for (const status of ["invalid", "unresolved"]) {
    const item = late(); const evidenceIds = evidence(item);
    const past = status === "invalid" ? [{ ...support("I1", evidenceIds), status }] : [support("I1", evidenceIds), { ...support("I1", evidenceIds), status }];
    item.context.artifacts = [...item.context.artifacts, ...past.map((row, index) => researchFixtureArtifact(`historical-${index}`, { scopeChanges: [row, ...(status === "invalid" ? [{ kind: "claim", id: "C1", status: "blocked", reason: "Invalid test premise", evidenceIds }] : [])] }))];
    assert.match(issues(item).join(" "), /Invalid dependency I1 cannot be restored|revoked support cannot revive/);
  }
});
