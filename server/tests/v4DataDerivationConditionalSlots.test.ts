/** Synthetic prompt/decoder regressions only; no network, provider calls or session stores. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { collectDerivationExecutionArtifactIssues } from "../src/services/derivationExecutionContract.js";
import { DATA_DERIVATION_ASSESSMENT_BINDING } from "../src/v4/dataDerivationAssessmentPolicy.js";
import { dataDerivationCanonicalResult } from "../src/v4/dataDerivationAssessmentProtocol.js";
import { manualResearchProtocol, decodeManualResearchResponse } from "../src/v4/manualResearchProtocol.js";
import { RESEARCH_STAGE_SCHEMAS, type ResearchValueSchema } from "../src/v4/scientificSchemas.js";
import { researchRecord as rec, researchRows as rows } from "../src/v4/scientificScope.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts,
  researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

function fixture() {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of Object.keys(RESEARCH_STAGE_SCHEMAS)) {
    if (stageId === "derivation_execution") break;
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    for (const artifact of result.artifacts) artifacts.push(researchFixtureArtifact(artifact.kind, artifact.content, stageId));
  }
  const request = researchFixtureRequest("derivation_execution", artifacts);
  request.dataDerivationAssessmentPolicy = DATA_DERIVATION_ASSESSMENT_BINDING;
  request.manualProvider = fixedManualProvider(request.modelId);
  request.preparedInput = manualResearchProtocol.prepare(request);
  const result = providedResearchTestResult(request);
  const body = { action: result.disposition, read: "all", reason: result.decision.summary,
    ...structuredClone(result.artifacts[0].content) };
  const template = request.preparedInput.responseTemplate;
  const source = rows(rec(rec(template.directory).scientific).sourceEntries)[0];
  const artifact = rows(rec(template.directory).artifacts).find(row => row.artifactId === source.artifactId)!;
  rows(rec(body.analysis).coverageManifest)[0].evidence = [artifact.ref];
  return { request, body, template, source };
}

function closureSchema(schema: unknown): ResearchValueSchema {
  return (schema as ResearchValueSchema).properties!.analysis.properties!.sourceDependencyClosure.items!;
}

test("execution fill-in slots show conditional coverage evidence and locator binding without changing the schema", () => {
  const canonicalBefore = structuredClone(RESEARCH_STAGE_SCHEMAS.derivation_execution.content);
  const { template, request } = fixture();
  const analysis = rec(rec(template.wireShape).analysis);
  const coverage = rows(analysis.coverageManifest)[0];
  assert(Array.isArray(coverage.evidence));
  assert.equal(coverage.evidence.length, 1);
  assert.match(String(coverage.evidence[0]), /status=covered.*A artifact aliases.*actually used and read/);
  assert.match(String(coverage.evidence[0]), /A1 only if displayed and supporting this step/);
  assert.match(String(coverage.evidence[0]), /status=unresolved.*whole array with \[\].*unresolvedReason.*never invent support/);
  assert.match(String(coverage.unresolvedReason), /status=unresolved.*nonempty reason/);

  assert.deepEqual(analysis.sourceDependencyClosure, []);
  const closure = rec(rec(template.itemShapes)["analysis.sourceDependencyClosure"]);
  assert.match(String(closure.sourceLocator), /omit this key.*explicit ID\/F alias mechanically bind/);
  assert.match(String(closure.sourceLocator), /load_bearing\/supporting\/not_applicable.*nonempty.*only unresolved.*empty string/);
  const compact = closureSchema(template.contentSchema);
  assert(!compact.required!.includes("sourceLocator"));
  assert(closureSchema(template.canonicalContentSchema).required!.includes("sourceLocator"));
  assert.match(compact.properties!.sourceLocator.description!, /before validation.*without choosing a source, reading it or assigning scientific support/);
  assert.match(compact.properties!.sourceLocator.description!, /omission without a resolvable supplied source entry is not an accepted fallback/);
  const evidenceSchema = (template.contentSchema as ResearchValueSchema).properties!.analysis.properties!.coverageManifest.items!.properties!.evidence;
  assert.equal(evidenceSchema.minItems, 0, "The unresolved branch still permits an empty evidence array");
  assert.deepEqual(rec(rec(template.itemShapes).scopeChanges).evidenceIds, [], "Unrelated optional evidence arrays remain empty");
  assert.deepEqual(template.canonicalContentSchema, canonicalBefore);
  assert.deepEqual(RESEARCH_STAGE_SCHEMAS.derivation_execution.content, canonicalBefore);
  assert(request.preparedInput!.prompt.includes(JSON.stringify(coverage.evidence)));
  assert(request.preparedInput!.prompt.includes(JSON.stringify(closure.sourceLocator)));
});

for (const role of ["load_bearing", "supporting", "not_applicable", "unresolved"]) {
  test(`${role}: omitted locator binds only the explicitly selected source without changing its role`, () => {
    const { request, body, source } = fixture();
    const row = rows(rec(body.analysis).sourceDependencyClosure)[0];
    Object.assign(row, { sourceEntryId: source.ref, dependencyRole: role });
    delete row.sourceLocator;
    const before = structuredClone(body);
    const decoded = decodeManualResearchResponse(JSON.stringify(body), request);
    const content = dataDerivationCanonicalResult(decoded).artifacts[0].content;
    const bound = rows(rec(content.analysis).sourceDependencyClosure)[0];
    assert.equal(bound.sourceEntryId, source.sourceEntryId);
    assert.equal(bound.sourceLocator, source.locator);
    assert.equal(bound.dependencyRole, role);
    assert.equal(bound.reason, row.reason);
    assert.deepEqual(bound.downstreamUses, row.downstreamUses);
    assert.deepEqual(collectDerivationExecutionArtifactIssues(rec(content.analysis)), []);
    assert.deepEqual(body, before);
  });

  test(`${role}: an explicit empty locator is preserved and only unresolved satisfies the locator contract`, () => {
    const { request, body } = fixture();
    Object.assign(rows(rec(body.analysis).sourceDependencyClosure)[0], { dependencyRole: role, sourceLocator: "" });
    const decoded = decodeManualResearchResponse(JSON.stringify(body), request);
    const analysis = rec(decoded.artifacts[0].content.analysis);
    assert.equal(rows(analysis.sourceDependencyClosure)[0].sourceLocator, "");
    const locatorIssues = collectDerivationExecutionArtifactIssues(analysis).filter(issue => issue.includes("sourceLocator"));
    if (role === "unresolved") assert.deepEqual(locatorIssues, []);
    else assert.match(locatorIssues.join("\n"), /non-empty string field sourceLocator/);
  });
}

test("locator guidance never makes an unknown source identity or an invented binding acceptable", () => {
  const { request, body } = fixture();
  const closure = rows(rec(body.analysis).sourceDependencyClosure)[0];
  closure.sourceEntryId = "not-a-supplied-entry";
  delete closure.sourceLocator;
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(body), request), /unknown or ambiguous/);
  closure.sourceLocator = "/equations/0";
  assert.throws(() => decodeManualResearchResponse(JSON.stringify(body), request), /unknown or ambiguous/);
});

test("covered requires authored evidence, while unresolved keeps an empty array and an actual reason", () => {
  const { request, body } = fixture();
  const covered = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(covered, request), []);
  const manifest = rows(rec(body.analysis).coverageManifest)[0];
  manifest.evidence = [];
  const emptyCovered = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.match(manualResearchProtocol.validate(emptyCovered, request).join("\n"), /non-empty array field evidence/);
  assert.deepEqual(rows(rec(emptyCovered.artifacts[0].content.analysis).coverageManifest)[0].evidence, [], "The decoder never invents row evidence");
  manifest.status = "unresolved";
  manifest.unresolvedReason = "The required supporting argument is not established in this synthetic case.";
  rows(body.stepResults)[0].status = "unresolved";
  const unresolved = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(unresolved, request), []);
  assert.deepEqual(rows(rec(unresolved.artifacts[0].content.analysis).coverageManifest)[0].evidence, []);
  manifest.unresolvedReason = "";
  const unexplained = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.match(manualResearchProtocol.validate(unexplained, request).join("\n"), /non-empty string field unresolvedReason/);
});

test("saved prepared requests with the former slot hints still decode unchanged and are not rewritten", () => {
  const { request, body, template } = fixture();
  const prepared = request.preparedInput!;
  const responseLine = prepared.prompt.split("\n").find(line => line.startsWith("RESPONSE_STRUCTURE {"))!;
  const printed = JSON.parse(responseLine.slice("RESPONSE_STRUCTURE ".length)) as Record<string, unknown>;
  for (const view of [template, printed]) {
    const coverage = rows(rec(rec(view.wireShape).analysis).coverageManifest)[0];
    coverage.evidence = [];
    coverage.unresolvedReason = "<actual scientific statement or explicit uncertainty>";
    rec(rec(view.itemShapes)["analysis.sourceDependencyClosure"]).sourceLocator = "<actual scientific statement or explicit uncertainty>";
    closureSchema(view.contentSchema).properties!.sourceLocator.description = "One exact JSON Pointer into the supplied Source Ledger, such as /equations/12 or /statementsAndConstraints/4. A load_bearing or supporting row is rejected without it; an unresolved or not_applicable row owes none, which is why this key is not listed in required.";
  }
  const oldProjection = JSON.stringify(printed);
  prepared.prompt = prepared.prompt.replace(responseLine, () => `RESPONSE_STRUCTURE ${oldProjection}`);
  prepared.promptSha256 = createHash("sha256").update(prepared.prompt).digest("hex");
  prepared.inputBytes = Buffer.byteLength(prepared.prompt);
  prepared.inputTokenUpperBound = prepared.inputBytes;
  assert(prepared.prompt.includes(oldProjection));
  const frozen = structuredClone(prepared);
  const decoded = decodeManualResearchResponse(JSON.stringify(body), request);
  assert.deepEqual(manualResearchProtocol.validate(decoded, request), []);
  assert.deepEqual(prepared, frozen);
  const fresh = manualResearchProtocol.prepare({ ...request, preparedInput: undefined });
  assert.notEqual(fresh.promptSha256, frozen.promptSha256);
  assert.match(String(rows(rec(rec(fresh.responseTemplate.wireShape).analysis).coverageManifest)[0].evidence), /status=covered/);
  assert.deepEqual(prepared, frozen, "Preparing another request cannot upgrade the saved prompt in place");
});
