import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { providedSourceProtocol } from "../src/v4/providedSourceProtocol.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { intakeManualSource, manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import { validateV4Result } from "../src/v4/contract.js";
import { validateSourceFormulaLedgerArtifactJson } from "../src/services/sourceArtifactContracts.js";
import { RESPONSE_RECOVERY_BINDING } from "../src/v4/responseRecoveryPolicy.js";
import { FORWARD_RUNTIME_POLICY_BINDING } from "../src/v4/forwardRuntimePolicy.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import type { V4PreparedInput } from "../src/v4/stageProtocol.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";
import { providedSourceTestRequest, providedSourceTestResult, providedSourceTestSeed, PROVIDED_SOURCE_TEST_TEXT } from "./helpers/v4ProvidedSourceFixture.js";

type Json = Record<string, unknown>;
const rec = (x: unknown) => x as Json;
const hash = (x: string) => createHash("sha256").update(x).digest("hex");
const bound = (stageId: string, tex = true) => ({ ...providedSourceTestRequest(stageId, providedSourceTestSeed(PROVIDED_SOURCE_TEST_TEXT, tex)),
  responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING } });
const contentOf = (p: V4PreparedInput) => rec((rec(p.responseTemplate.envelope).artifacts as Json[])[0].content);
function assertCleanShape(value: unknown, path = "") {
  if (Array.isArray(value)) { assert(value.length <= 1, "array elements illustrate shape, not enum alternatives or a required count"); value.forEach((v, i) => assertCleanShape(v, `${path}/${i}`)); return; }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      assert(!["rule", "shape", "equationFields", "binding", "links", "tags", "fieldGuidance", "dispositionRules"].includes(key), `${path}/${key} must stay outside the wire shape`);
      assertCleanShape(child, `${path}/${key}`);
    }
  } else {
    assert.equal(value, "<author>", `${path} must not preselect scientific values, status or reading identities`);
  }
}

for (const stageId of ["source_resolution_digest", "source_formula_ledger"]) {
  test(`${stageId}: bound Source wire shape is fully composed while field guidance stays outside the response`, () => {
    const request = bound(stageId), before = JSON.stringify(request), p = providedSourceProtocol.prepare(request), envelope = rec(p.responseTemplate.envelope), content = contentOf(p);
    assert.equal(p.responseTemplate.content, undefined); assert(p.responseTemplate.fieldGuidance);
    assert.equal(envelope.stageId, stageId); assert.equal(envelope.schemaVersion, "autophysicist-v4-stage-result-v1");
    assert.equal(envelope.disposition, "<author>"); assert.deepEqual(Object.keys((envelope.artifacts as Json[])[0]), ["kind", "content"]);
    assert.equal((envelope.artifacts as Json[])[0].kind, stageId); assertCleanShape(content); assertCleanShape(envelope.decision);
    assert.equal(typeof content.status, "string"); assert(Array.isArray(rec(content.coverage).reviewedChunkIds));
    assert.deepEqual(JSON.parse(JSON.stringify(envelope)), envelope);
    const block = p.prompt.split("\n\n").filter(b => b.startsWith("RESPONSE_STRUCTURE "));
    assert.equal(block.length, 1); assert.deepEqual(JSON.parse(block[0].slice("RESPONSE_STRUCTURE ".length)), p.responseTemplate);
    assert.match(p.prompt, /complete root.*artifacts\[i\].*content wire shape/);
    assert(!p.prompt.includes("The exact artifact wrapper is"), "do not supply a second empty-content envelope that competes with the composed shape");
    assert.match(String(rec(p.responseTemplate.fieldGuidance).usage), /not required\/nonempty\/fixed-one cardinality/);
    assert.equal(p.promptSha256, hash(p.prompt)); assert.equal(p.inputBytes, Buffer.byteLength(p.prompt)); assert.equal(JSON.stringify(request), before);
    assert.throws(() => validateV4Result(JSON.stringify(envelope), request), "unfilled structural examples must not pass as authored science");
  });

  test(`${stageId}: independently authored existing content still passes unchanged validators; no local fill is introduced`, () => {
    const request = bound(stageId), p = providedSourceProtocol.prepare(request), authored = providedSourceTestResult(request), before = JSON.stringify(authored);
    const wrapper = (rec(p.responseTemplate.envelope).artifacts as Json[])[0];
    const candidate = { ...authored, artifacts: [{ ...wrapper, content: structuredClone(authored.artifacts[0].content) }] };
    const parsed = validateV4Result(JSON.stringify(candidate), request), materialized = providedSourceProtocol.materialize!(parsed, request);
    assert.deepEqual(providedSourceProtocol.validate(materialized, request), []); assert.equal(JSON.stringify(authored), before);
    assert.throws(() => validateV4Result(JSON.stringify({ ...candidate, fieldGuidance: {} }), request));
  });
}

test("Digest exposes only four actual audit fields, with all enum options and calibration rules outside content", () => {
  const p = providedSourceProtocol.prepare(bound("source_resolution_digest")), content = contentOf(p), audit = rec(content.calibrationAndInferenceAudit);
  assert.deepEqual(Object.keys(audit), ["applicability", "sourceSignals", "missingAuthorityDimensions", "downstreamDisposition"]);
  assert.equal(typeof audit.applicability, "string"); assert(Array.isArray(audit.sourceSignals)); assert(Array.isArray(audit.missingAuthorityDimensions));
  const guide = rec(rec(p.responseTemplate.fieldGuidance).contentFields), rules = rec(guide["/calibrationAndInferenceAudit"]);
  assert.deepEqual(rules.applicability, ["applicable", "not_applicable", "unclear"]); assert.match(String(rules.rule), /calibration-authority:digest:DIMENSION/);
});

test("Ledger typed rows expose every existing inline annotation field rather than templateId-only entries", () => {
  const request = bound("source_formula_ledger"), p = providedSourceProtocol.prepare(request), content = contentOf(p);
  for (const field of ["equations", "inlineMathEntries", "parametersAndQuantities", "statementsAndConstraints", "reportedTables", "calibrationAndInferenceProvenance", "sourceConsistencyFindings"]) assert(Array.isArray(content[field]), field);
  const inline = (content.inlineMathEntries as Json[])[0], equation = (content.equations as Json[])[0];
  for (const row of [inline, equation]) {
    assert.deepEqual(Object.keys(row), ["templateId", "sourceLocation", "role", "executableStatus", "symbols", "missingItems"]);
    for (const key of ["templateId", "sourceLocation", "role", "executableStatus"]) assert.equal(row[key], "<author>");
    for (const key of ["symbols", "missingItems"]) assert(Array.isArray(row[key]));
    assert.equal(row.sourceExactTex, undefined, "engine-joined original text is not re-authored");
  }
  const group = (content.calibrationAndInferenceProvenance as Json[])[0]; assert(!Array.isArray(group.authorityDimensions));
  assert.equal(Object.keys(rec(group.authorityDimensions)).length, 6);
  for (const dimension of Object.values(rec(group.authorityDimensions))) assert.deepEqual(Object.keys(rec(dimension)), ["sourceStatus", "sourceLocation", "detail", "unresolvedMaterialTag"]);
  const guide = rec(rec(p.responseTemplate.fieldGuidance).contentFields);
  assert.match(String(guide["/inlineMathEntries"]), /sourceLocation, role, executableStatus, symbols and missingItems/);
  assert.match(String(guide.identifiers), /calibration-provenance group ids.*exactly one supplied source chunk id/);
  // Run-F-shaped omission stays a real validator error, not a locally filled role/status.
  const raw = providedSourceTestResult(request);
  for (const row of raw.artifacts[0].content.inlineMathEntries as Json[]) for (const key of ["sourceLocation", "role", "executableStatus"]) delete row[key];
  const materialized = providedSourceProtocol.materialize!(validateV4Result(JSON.stringify(raw), request), request);
  const issues = providedSourceProtocol.validate(materialized, request);
  for (const key of ["sourceLocation", "role", "executableStatus"]) assert(issues.some(issue => issue.includes(key)), key);
});

test("Ledger field guidance maps all six conditional authority tags to the current full group id outside the wire shape", () => {
  const p = providedSourceProtocol.prepare(bound("source_formula_ledger")), content = contentOf(p);
  const dimensions = Object.keys(rec((content.calibrationAndInferenceProvenance as Json[])[0].authorityDimensions));
  const guide = rec(rec(p.responseTemplate.fieldGuidance).contentFields), tags = rec(rec(guide["/calibrationAndInferenceProvenance/*"]).tags);
  assert.match(String(tags.groupBinding), /complete id of the SAME.*including its source chunk id and every local suffix/);
  assert.match(String(tags.groupBinding), /do not shorten.*another group's id.*Digest namespace 'digest'/);
  const paths = rec(tags.pathsForPartialOrAbsent); assert.equal(Object.keys(paths).length, 6);
  for (const dimension of dimensions) assert.equal(paths[`/calibrationAndInferenceProvenance/*/authorityDimensions/${dimension}/unresolvedMaterialTag`],
    `calibration-authority:<CURRENT_GROUP_ID>:${dimension}`);
  const conditional = rec(tags.sourceStatusRule);
  assert.match(String(conditional.partialOrAbsent), /sourceStatus=partial or absent.*unbracketed tag.*coverage.unresolvedMaterial.*square brackets/);
  assert.match(String(conditional.present), /sourceStatus=present.*empty string "".*Preserve the scientific status, sourceLocation and detail/);
  assert.match(String(tags.digestBoundary), /Digest-level audit, not a Ledger group's.*cannot satisfy that group's coverage mirror/);
  assert.match(String(tags.digestBoundary), /Do not rewrite accepted Digest.*unclear and no groups.*every already-declared Digest bracketed tag/);
  const example = rec(tags.symbolicExample);
  assert.match(String(example.instruction), /Notation only, not supplied IDs or scientific findings/);
  assert.equal(example.unresolvedMaterialTag, `calibration-authority:${example.currentGroupId}:objectiveFunction`);
  assert.equal(example.coverageUnresolvedMaterialEntry, `[${example.unresolvedMaterialTag}] <authored limitation>`);
  assert(!JSON.stringify(p.responseTemplate.envelope).includes("calibration-authority:"));
  assert(Buffer.byteLength(JSON.stringify(tags)) < 3600, "bounded tag-only guidance, not another scientific template");
  assert.equal(p.prompt.split("Notation only, not supplied IDs or scientific findings").length - 1, 1);
});

test("Ledger tag regression: Digest tags cannot replace six group tags; strict validation never retags science", () => {
  // Synthetic counterpart of the real probe's one group / six dimensions / twelve issues.
  // No production response or existing accepted record is loaded, repaired or overwritten.
  const request = bound("source_formula_ledger"), raw = providedSourceTestResult(request), content = raw.artifacts[0].content;
  const chunkIds = rec(content.coverage).reviewedChunkIds as string[], groupId = `${chunkIds[0]}__group:full:suffix`, parameterId = `${chunkIds[0]}__parameter`;
  const dimensions = ["objectiveFunction", "dataSelectionAndRange", "weightingAndErrorModel", "optimizerAndHyperparameters", "initializationBoundsAndConvergence", "parameterUncertaintyAndCovariance"];
  const statuses = ["absent", "partial", "absent", "partial", "absent", "absent"];
  const historic = dimensions.map(d => `[calibration-authority:digest:${d}] Synthetic upstream audit limitation.`);
  content.parametersAndQuantities = [{ id: parameterId, sourceLocation: "Synthetic fixture location.", symbol: "p", valueOrExpression: "Synthetic reported parameter.",
    role: "Test-only inferred parameter, not real source science.", computationalUse: "conditional", sourceProvenanceClass: "inferred", sourceAuthorityRole: "source_reported_baseline", extrapolationUse: "conditional" }];
  content.calibrationAndInferenceProvenance = [{ id: groupId, methodType: "inference", sourceLocation: "Synthetic fixture location.", sourceAuthorityRole: "source_reported_baseline", extrapolationUse: "conditional",
    parameterIds: [parameterId], dependentQuantityOrStatementIds: [], authorityDimensions: Object.fromEntries(dimensions.map((d, i) => [d, {
      sourceStatus: statuses[i], sourceLocation: "Synthetic fixture location.", detail: `Test-only limitation ${d}.`, unresolvedMaterialTag: `calibration-authority:${groupId}:${d}`,
    }])) }];
  rec(content.coverage).unresolvedMaterial = [...historic, ...dimensions.map(d => `[calibration-authority:${groupId}:${d}] Test-only current-group limitation.`)];
  content.baselineReproducibility = { status: "partial", reasons: ["Synthetic incomplete inference protocol."], missingRequirements: ["Explicit test-only authority gaps."] };
  const materialized = providedSourceProtocol.materialize!(validateV4Result(JSON.stringify(raw), request), request).artifacts[0].content;
  const validate = (value: Json) => validateSourceFormulaLedgerArtifactJson(value, { expectedChunkIds: chunkIds, requireChunkQualifiedIds: true, requireMaterializedFields: true });
  assert.deepEqual(validate(materialized), []);
  const invalid = structuredClone(raw), wrongContent = invalid.artifacts[0].content;
  for (const [d, value] of Object.entries(rec((wrongContent.calibrationAndInferenceProvenance as Json[])[0].authorityDimensions))) rec(value).unresolvedMaterialTag = `calibration-authority:digest:${d}`;
  rec(wrongContent.coverage).unresolvedMaterial = historic;
  const before = JSON.stringify(invalid), wrong = providedSourceProtocol.materialize!(validateV4Result(before, request), request).artifacts[0].content;
  assert.equal(JSON.stringify(invalid), before, "even rejected raw author strings remain unchanged");
  const issues = validate(wrong); assert.equal(issues.length, 12);
  assert.equal(issues.filter(issue => issue.includes(".unresolvedMaterialTag must be")).length, 6);
  assert.equal(issues.filter(issue => issue.startsWith("coverage.unresolvedMaterial must contain")).length, 6);
  for (const d of dimensions) {
    const row = rec(rec((wrong.calibrationAndInferenceProvenance as Json[])[0].authorityDimensions)[d]);
    assert.equal(row.unresolvedMaterialTag, `calibration-authority:digest:${d}`, "no automatic group retagging");
    assert.equal(row.sourceStatus, statuses[dimensions.indexOf(d)]); assert.equal(row.detail, `Test-only limitation ${d}.`);
    assert(issues.some(issue => issue.includes(`calibration-authority:${groupId}:${d}`)));
  }
  for (const replacement of ["group:full:suffix", `${chunkIds[0]}__other_group`]) {
    const truncated = structuredClone(materialized);
    for (const [d, value] of Object.entries(rec((truncated.calibrationAndInferenceProvenance as Json[])[0].authorityDimensions))) rec(value).unresolvedMaterialTag = `calibration-authority:${replacement}:${d}`;
    rec(truncated.coverage).unresolvedMaterial = dimensions.map(d => `[calibration-authority:${replacement}:${d}] Wrong identity.`);
    assert.equal(validate(truncated).length, 12, "matching a wrong mirror never legitimizes a shortened/other group id");
  }
  const noBrackets = structuredClone(materialized);
  rec(noBrackets.coverage).unresolvedMaterial = dimensions.map(d => `calibration-authority:${groupId}:${d}`);
  assert.equal(validate(noBrackets).length, 6, "coverage must carry bracketed exact tags");
  const present = structuredClone(materialized), row = rec(rec((present.calibrationAndInferenceProvenance as Json[])[0].authorityDimensions).objectiveFunction);
  row.sourceStatus = "present";
  assert.deepEqual(validate(present), ["calibrationAndInferenceProvenance[0].authorityDimensions.objectiveFunction.unresolvedMaterialTag must be empty when sourceStatus is present."]);
  row.unresolvedMaterialTag = "";
  assert.deepEqual(validate(present), [], "independently authored present + empty tag retains the existing rule");
  assert.deepEqual((rec(materialized.coverage).unresolvedMaterial as string[]).slice(0, historic.length), historic, "historical Digest limitations are not rewritten");
});

test("plain-text Ledger rows ask for faithful expressions rather than invented TeX/template fields", () => {
  const request = bound("source_formula_ledger", false), p = providedSourceProtocol.prepare(request), content = contentOf(p), row = (content.equations as Json[])[0];
  assert.equal(row.id, "<author>"); assert.equal(row.sourceFaithfulExpression, "<author>"); assert.equal(row.templateId, undefined); assert.equal(row.sourceExactTex, undefined);
  assert.deepEqual(content.inlineMathEntries, []);
  assert.match(String(rec(rec(p.responseTemplate.fieldGuidance).contentFields)["/inlineMathEntries"]), /not original TeX.*not a claim that no mathematical notation exists/);
  const authored = providedSourceTestResult(request), materialized = providedSourceProtocol.materialize!(validateV4Result(JSON.stringify(authored), request), request);
  assert.deepEqual(providedSourceProtocol.validate(materialized, request), []);
});

test("historical unbound Source templates and protocol hash remain byte-identical; Literature retains its existing directory", () => {
  const snapshots = {
    source_resolution_digest: { prompt: "253d7552d1e7729d3d3a964f874061e0758afd401bcabed30b9b391064587498", template: "01908858a458e27753c1dd0a4736d3dc53e8956445fd16ffcab87c20128ad054" },
    source_formula_ledger: { prompt: "ccc231ceefd43770a89be6edc3e366e3a8a6758a5fb4d366c2c7bf01a43c84d8", template: "3472d2a1dce761938394c75a4b57d592ee201429484a6c3c3361e906916f9ddb" },
    literature_survey: { prompt: "0f43f15bc8318ea49e9c8b6fb8df15c31170a80c8ba4a912667c6d8af34e8ea7", template: "f48c42fcaaf06018d877316111849043b76b09659dc500700008ed659e11d997" },
  };
  for (const [stage, expected] of Object.entries(snapshots)) {
    const p = providedSourceProtocol.prepare(providedSourceTestRequest(stage));
    assert.equal(p.promptSha256, expected.prompt); assert.equal(hash(JSON.stringify(p.responseTemplate)), expected.template);
    assert.equal(p.protocolSha256, "fb15e58439a9e7d2fb2adc58775131d4c537192e98c5af016a1ecbc426ba10d1"); assert.equal(p.responseTemplate.fieldGuidance, undefined); assert(p.responseTemplate.content);
  }
  const legacy = providedSourceProtocol.prepare(providedSourceTestRequest("literature_survey")), modern = providedSourceProtocol.prepare(bound("literature_survey"));
  assert.equal(modern.responseTemplate.fieldGuidance, undefined); assert.deepEqual(modern.responseTemplate.content, legacy.responseTemplate.content);
  assert.deepEqual(modern.responseTemplate.envelope, legacy.responseTemplate.envelope);
});

test("actual manual-research Digest/Ledger path combines typed Source shapes with permitted structural newlines, without changing input evidence", async () => {
  const seed = await buildSourcePackage({ files: [{ fileName: "typed-source-test.tex", mediaType: "application/x-tex", contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const upstream: V4Artifact[] = [{ id: "seed", stageId: "reference_intake", kind: "source_seed", author: "user_seed", content: seed, sha256: hash(JSON.stringify(seed)) }];
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const request: V4ProviderRequest = { ...providedSourceTestRequest("reference_intake"), stageProtocolId: "manual-research-v1", stageId, requiredArtifactKinds: [stageId],
      artifacts: structuredClone(upstream), forwardRuntimePolicy: { ...FORWARD_RUNTIME_POLICY_BINDING }, responseRecoveryPolicy: { ...RESPONSE_RECOVERY_BINDING },
      manualProvider: fixedManualProvider("test-only-manual") };
    const context = manualSourceContext(request), before = JSON.stringify(request);
    if (stageId !== "reference_intake") {
      const p = manualResearchProtocol.prepare(request), c = contentOf(p);
      assert(p.responseTemplate.fieldGuidance); assert.equal(p.responseTemplate.content, undefined);
      assert.match(p.prompt, /Structural line breaks and short indentation are allowed/); assert(!p.prompt.includes("no indentation outside string values"));
      if (stageId === "source_formula_ledger") assert.equal((c.inlineMathEntries as Json[])[0].role, "<author>");
      const chunks = p.prompt.split("\n\n").find(block => block.startsWith("COMPLETE_SOURCE_CHUNKS "))!;
      assert.deepEqual(JSON.parse(chunks.slice("COMPLETE_SOURCE_CHUNKS ".length)), context.chunks.map(({ id, text }) => ({ id, text })));
      assert.deepEqual(p.readArtifactIds, context.inputs.map(a => a.id));
    }
    const raw = stageId === "reference_intake" ? intakeManualSource(request) : providedSourceTestResult(request, context);
    const materialized = manualResearchProtocol.materialize!(validateV4Result(JSON.stringify(raw), request), request);
    assert.deepEqual(manualResearchProtocol.validate(materialized, request), []); assert.equal(JSON.stringify(request), before);
    const output = materialized.artifacts[0]; upstream.push({ ...output, id: `${stageId}:${output.kind}`, stageId, author: "externally_supplied", sha256: hash(JSON.stringify(output.content)) });
  }
});
