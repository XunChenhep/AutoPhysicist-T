/** Offline synthetic protocol fixtures only; no provider, execution, controller or persistent store. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { stageContract, validateV4Result } from "../src/v4/contract.js";
import { MANUAL_LITERATURE_SCHEMA } from "../src/v4/manualLiteratureStage.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { manualSourceContext } from "../src/v4/manualSourceStages.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";
import { PROVIDED_SOURCE_TEST_TEXT, providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureReceipt, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

type Json = Record<string, unknown>;
const forbidden = ["id", "localId", "stageId", "sha256", "author", "contentSchema"];
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

async function preparedCases() {
  const seed = await buildSourcePackage({ files: [{ fileName: "offline-wrapper-test.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const artifacts: V4Artifact[] = [{ ...researchFixtureArtifact("source_seed", seed, "reference_intake", "seed"), author: "user_seed" }];
  const requestFor = (stageId: string): V4ProviderRequest => {
    const request: V4ProviderRequest = Object.hasOwn(RESEARCH_STAGE_SCHEMAS, stageId)
      ? researchFixtureRequest(stageId, structuredClone(artifacts))
      : { stageProtocolId: manualResearchProtocol.id, sessionId: "v4-offline-wrapper-test", attemptId: `attempt:${stageId}`,
        stageId, kind: "author", modelId: "test-only-author", inputFingerprint: "a".repeat(64),
        subject: { kind: "source_scope", artifactId: "seed" }, artifacts: structuredClone(artifacts),
        requiredArtifactKinds: stageContract(stageId).requiredArtifactKinds, repairIssues: [], signal: new AbortController().signal };
    return { ...request, manualProvider: fixedManualProvider(request.modelId) };
  };
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const request = requestFor(stageId);
    const result = stageId === "reference_intake" ? manualResearchProtocol.localIntake!(request)
      : manualResearchProtocol.materialize!(providedSourceTestResult(request, manualSourceContext(request)), request);
    assert.deepEqual(manualResearchProtocol.validate(result, request), [], stageId);
    const output = result.artifacts[0];
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stageId));
  }
  artifacts.push(researchFixtureArtifact("external_evidence", { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied",
    sourceInputFingerprint: "a".repeat(64), record: { category: "literature_document", accessLevel: "full_text",
      text: "Synthetic test comparison only, not real literature or novelty evidence." } }, "literature_survey", "external:method"));
  const cases = new Map<string, { request: V4ProviderRequest; result: V4StageResult }>();
  for (const stageId of ["literature_survey", ...Object.keys(RESEARCH_STAGE_SCHEMAS)]) {
    if (stageId === "program_execution") artifacts.push({ ...researchFixtureReceipt(artifacts), author: "local_mechanical" });
    const request = requestFor(stageId);
    request.preparedInput = manualResearchProtocol.prepare(request);
    const result: V4StageResult = stageId === "literature_survey" ? {
      schemaVersion: "autophysicist-v4-stage-result-v1", stageId, disposition: "advance",
      artifacts: [{ kind: "literature_survey", content: { summary: "Synthetic fixture with no live retrieval.", evidenceScope: "supplied_only",
        references: [], searchRecords: [], unresolvedIssues: ["No real novelty assessment."], limitationsAndUnknowns: ["Only synthetic evidence."],
        downstreamUseRules: ["Do not infer real scientific quality from a protocol test."] } }],
      decision: { summary: "Bounded synthetic fixture, no fabricated retrieval.", evidenceIds: ["source_formula_ledger:source_formula_ledger"], readArtifactIds: request.preparedInput.readArtifactIds,
        unresolvedIssues: [], blockingIssues: [], reviewStatus: "not_required", remainingClaims: "unassessed", remainingContribution: "unassessed" },
    } : providedResearchTestResult(request);
    cases.set(stageId, { request, result });
    const output = result.artifacts[0];
    artifacts.push(researchFixtureArtifact(output.kind, output.content, stageId));
  }
  return cases;
}
const cases = await preparedCases();

test("Literature and every downstream research stage expose only the legal kind/content artifact wrapper with explicit engine-owned identity", () => {
  assert.deepEqual([...cases.keys()], ["literature_survey", ...Object.keys(RESEARCH_STAGE_SCHEMAS)]);
  for (const [stageId, { request }] of cases) {
    const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
    const template = prepared.responseTemplate, envelope = template.envelope as Json;
    const kind = request.requiredArtifactKinds[0];
    assert.deepEqual(envelope.artifacts, [{ kind, content: {} }], stageId);
    assert.deepEqual(Object.keys((envelope.artifacts as Json[])[0]).sort(), ["content", "kind"], stageId);
    const rules = template.artifactWrapperRules as Json;
    assert.deepEqual(rules.forbiddenWrapperFields, forbidden, stageId);
    assert.equal(rules.engineAssignedId, `${stageId}:${kind}`);
    assert.match(String(rules.authoredContent), /structural placeholder, not a valid answer/);
    assert.match(String(rules.nestedIdentifiers), /Required identifiers inside content must still be authored or bound exactly/);
    assert.ok(prepared.prompt.includes(`The exact artifact wrapper is ${JSON.stringify({ kind, content: {} })}`), stageId);
    assert.match(prepared.prompt, /artifacts\[i\] permits only kind and content/);
    assert.match(prepared.prompt, /do not include contentSchema in the wrapper/);
    assert.ok(prepared.prompt.includes(`The engine assigns the accepted artifact ID ${stageId}:${kind}`), stageId);
    assert.match(String(template.diagnosticRule), /artifacts:\[\]/);
    assert.equal(prepared.promptSha256, sha(prepared.prompt));
    assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt));
    assert.equal(JSON.stringify(request), before, `${stageId}: accepted inputs and request are immutable`);
  }
});

test("the full original Literature and downstream schemas remain outside the envelope, unchanged and exactly represented in the prompt", () => {
  const before = JSON.stringify({ literature: MANUAL_LITERATURE_SCHEMA, research: RESEARCH_STAGE_SCHEMAS });
  for (const [stageId, { request }] of cases) {
    const prepared = manualResearchProtocol.prepare(request), template = prepared.responseTemplate;
    const schema = stageId === "literature_survey" ? MANUAL_LITERATURE_SCHEMA : RESEARCH_STAGE_SCHEMAS[stageId].content;
    assert.deepEqual(template.contentSchema, schema, `${stageId}: every nested field, required key, enum and bound remains present`);
    assert.equal(Object.hasOwn(template.envelope as Json, "contentSchema"), false);
    assert.deepEqual(readResearchPromptSection(prepared.prompt, "RESPONSE_STRUCTURE"), template);
    assert.match(prepared.prompt, /RESPONSE_STRUCTURE\.contentSchema supplies the complete content rules outside the envelope, not an extra response field/);
  }
  assert.equal(JSON.stringify({ literature: MANUAL_LITERATURE_SCHEMA, research: RESEARCH_STAGE_SCHEMAS }), before);
});

test("filling each general-stage wrapper with independent test-authored content passes the unchanged strict and scientific validators", () => {
  for (const [stageId, { request, result }] of cases) {
    const before = JSON.stringify(result);
    const envelope = request.preparedInput!.responseTemplate.envelope as Json;
    const candidate = { ...result, artifacts: [{ ...(envelope.artifacts as Json[])[0], content: structuredClone(result.artifacts[0].content) }] };
    const parsed = validateV4Result(JSON.stringify(candidate), request);
    assert.deepEqual(manualResearchProtocol.validate(parsed, request), [], stageId);
    assert.deepEqual(parsed.artifacts[0].content, result.artifacts[0].content, `${stageId}: scientific content is neither synthesized nor changed by the wrapper`);
    assert.equal(JSON.stringify(result), before);
  }
});

test("id/localId, old contentSchema and stored metadata are still rejected on every general-stage artifact wrapper, as is the empty placeholder", () => {
  for (const [stageId, { request, result }] of cases) {
    const before = JSON.stringify(result), requestBefore = JSON.stringify(request);
    for (const field of forbidden) {
      const candidate = structuredClone(result);
      (candidate.artifacts[0] as unknown as Json)[field] = field === "contentSchema"
        ? request.preparedInput!.responseTemplate.contentSchema : "not-an-author-supplied-wrapper-field";
      assert.throws(() => validateV4Result(JSON.stringify(candidate), request), error => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(`artifacts[0].${field} is not a declared field`), `${stageId}: ${error.message}`);
        return true;
      });
    }
    const placeholder = { ...result, artifacts: (request.preparedInput!.responseTemplate.envelope as Json).artifacts };
    assert.throws(() => validateV4Result(JSON.stringify(placeholder), request), /artifacts\[0\]\.content must be a non-empty JSON object/, stageId);
    assert.equal(JSON.stringify(result), before); assert.equal(JSON.stringify(request), requestBefore);
  }
});
