import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { validateV4Result } from "../src/v4/contract.js";
import { buildProvidedSourceContext, providedSourceProtocol, type ProvidedSourceStageContext } from "../src/v4/providedSourceProtocol.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { intakeManualSource, manualSourceContext } from "../src/v4/manualSourceStages.js";
import { buildSourcePackage } from "../src/v4/sourcePackage.js";
import type { V4PreparedInput, V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4Artifact, V4ProviderRequest, V4StageResult } from "../src/v4/types.js";
import { PROVIDED_SOURCE_TEST_TEXT, providedSourceTestRequest, providedSourceTestResult } from "./helpers/v4ProvidedSourceFixture.js";

type Json = Record<string, unknown>;
const forbidden = ["id", "localId", "stageId", "sha256", "author"];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function checkWrapper(prepared: V4PreparedInput, stageId: string) {
  const schema = prepared.responseTemplate;
  assert.equal(schema.templateKind, "descriptive_schema_not_a_scientific_answer");
  const envelope = schema.envelope as Json;
  assert.deepEqual(envelope.artifacts, [{ kind: stageId, content: {} }]);
  const wrapper = (envelope.artifacts as Json[])[0];
  assert.deepEqual(Object.keys(wrapper).sort(), ["content", "kind"]);
  const rules = schema.artifactWrapperRules as Json;
  assert.deepEqual(rules.forbiddenWrapperFields, forbidden);
  assert.equal(rules.engineAssignedId, `${stageId}:${stageId}`);
  assert.match(String(rules.advance), /structural placeholder, not a valid answer/);
  assert.match(String(rules.diagnostic), /artifacts:\[\]/);
  assert.match(String(rules.nestedIdentifiers), /Required id\/templateId fields inside Ledger content/);
  assert.ok(prepared.prompt.includes(`The exact artifact wrapper is {"kind":"${stageId}","content":{}}`));
  assert.match(prepared.prompt, /artifacts\[i\] permits only kind and content/);
  assert.match(prepared.prompt, /do not copy id, localId, stageId, sha256 or author from ACCEPTED_UPSTREAM_JSON/);
  assert.ok(prepared.prompt.includes(`The engine assigns the accepted artifact ID ${stageId}:${stageId}`));
  const wire = prepared.prompt.split("\n\n").find(block => block.startsWith("RESPONSE_STRUCTURE "));
  assert.ok(wire);
  assert.deepEqual(JSON.parse(wire.slice("RESPONSE_STRUCTURE ".length)), schema);
  assert.equal(prepared.promptSha256, sha(prepared.prompt));
  assert.equal(prepared.inputBytes, Buffer.byteLength(prepared.prompt, "utf8"));
  return wrapper;
}

function checkDecisionReferences(prepared: V4PreparedInput, request: V4ProviderRequest, context: ProvidedSourceStageContext) {
  const guidance = prepared.responseTemplate.decisionReferenceGuidance as Json;
  assert.equal(guidance.templateKind, "mechanical_identity_directory_not_response_fields");
  assert.deepEqual(guidance.suppliedArtifactIds, context.inputs.map(item => item.id));
  assert.deepEqual(prepared.readArtifactIds, context.inputs.map(item => item.id));
  assert.match(String(guidance.evidenceRule), /every chosen evidence id must also appear in decision.readArtifactIds/);
  assert.match(String(guidance.readingRule), /actually read.*exact bound subject/);
  assert.match(String(guidance.readingRule), /do not assert that you read every input/);
  assert.match(String(guidance.readingRule), /do not copy all ids as an unperformed reading claim/);
  const authored = guidance.newlyAuthoredArtifactId as Json;
  assert.equal(authored.id, `${request.stageId}:${request.stageId}`);
  assert.match(String(authored.availability), /only when advance accepts.*not a supplied input/);
  assert.match(String(authored.decisionUse), /Do not use this new output in either Source decision id array/);
  const locators = guidance.sourceChunkLocators as Json;
  assert.equal(locators.location, "COMPLETE_SOURCE_CHUNKS[].id");
  assert.equal(locators.count, context.chunks.length);
  assert.match(String(locators.use), /coverage.reviewedChunkIds, sourceChunkId and chunk-qualified entry ids/);
  assert.match(String(locators.use), /never decision.evidenceIds or decision.readArtifactIds/);
  assert.match(String(guidance.serialization), /exactly one complete JSON object.*extra closing brace/);
  assert.equal(Object.hasOwn(prepared.responseTemplate.envelope as Json, "decisionReferenceGuidance"), false);
  assert(Buffer.byteLength(JSON.stringify(guidance)) < 2048, "The fixture directory is small metadata, not another complete source copy.");
  for (const chunk of context.chunks) assert(!JSON.stringify(guidance).includes(chunk.text));
}

function checkReferenceRejections(request: V4ProviderRequest, context: ProvidedSourceStageContext, protocol: V4StageProtocol) {
  const authored = providedSourceTestResult(request, context);
  for (const field of ["evidenceIds", "readArtifactIds"] as const) {
    const candidate = structuredClone(authored);
    candidate.decision[field].push(context.chunks[0].id);
    assert.throws(() => validateV4Result(JSON.stringify(candidate), request), /decision reference .* is not supplied or authored/);
  }
  const newId = `${request.stageId}:${request.stageId}`, candidate = structuredClone(authored);
  candidate.decision.evidenceIds.push(newId);
  assert.throws(() => validateV4Result(JSON.stringify(candidate), request), /absent from readArtifactIds/);
  candidate.decision.readArtifactIds.push(newId);
  const joined = protocol.materialize!(validateV4Result(JSON.stringify(candidate), request), request);
  assert(protocol.validate(joined, request).some(issue => issue.includes("outside the complete prepared context")),
    "An authored output cannot masquerade as a supplied Source reading input.");
  assert.throws(() => validateV4Result(JSON.stringify(authored) + "}", request));
  assert.throws(() => validateV4Result(JSON.stringify(authored) + "{}", request));
  assert.throws(() => validateV4Result(JSON.stringify({ ...authored, decisionReferenceGuidance: {} }), request),
    /decisionReferenceGuidance is not a declared field/);
}

for (const stageId of ["source_resolution_digest", "source_formula_ledger"]) {
  test(`${stageId}: Source prompt exposes an exact kind/content wrapper and engine-owned identity, not ambiguous artifact prose`, () => {
    const request = providedSourceTestRequest(stageId), before = JSON.stringify(request);
    checkWrapper(providedSourceProtocol.prepare(request), stageId);
    assert.equal(JSON.stringify(request), before, "prompt preparation never changes accepted inputs or the caller's request");
  });

  test(`${stageId}: decision directory distinguishes supplied identities from locators without changing Source validators`, () => {
    const request = providedSourceTestRequest(stageId), before = JSON.stringify(request);
    const context = buildProvidedSourceContext(request), prepared = providedSourceProtocol.prepare(request);
    checkDecisionReferences(prepared, request, context);
    assert.deepEqual(providedSourceProtocol.prepare(request), prepared, "The identity guidance is deterministic metadata.");
    checkReferenceRejections(request, context, providedSourceProtocol);
    assert.equal(JSON.stringify(request), before);
  });

  test(`${stageId}: filling the prompted wrapper with independently authored test content passes existing validators`, () => {
    const request = providedSourceTestRequest(stageId);
    const wrapper = checkWrapper(providedSourceProtocol.prepare(request), stageId);
    const authored = providedSourceTestResult(request), before = JSON.stringify(authored);
    const candidate = { ...authored, artifacts: [{ ...wrapper, content: structuredClone(authored.artifacts[0].content) }] };
    const parsed = validateV4Result(JSON.stringify(candidate), request);
    const materialized = providedSourceProtocol.materialize!(parsed, request);
    assert.deepEqual(providedSourceProtocol.validate(materialized, request), []);
    assert.deepEqual(Object.keys(parsed.artifacts[0]).sort(), ["content", "kind"]);
    assert.equal(JSON.stringify(authored), before);
  });

  test(`${stageId}: id/localId and stored-artifact metadata remain rejected at the wrapper without modifying science`, () => {
    const request = providedSourceTestRequest(stageId), authored = providedSourceTestResult(request);
    const before = JSON.stringify(authored), requestBefore = JSON.stringify(request);
    for (const field of forbidden) {
      const candidate = structuredClone(authored);
      (candidate.artifacts[0] as unknown as Json)[field] = field === "id" || field === "localId" ? `${stageId}:${stageId}` : "copied-upstream-metadata";
      assert.throws(() => validateV4Result(JSON.stringify(candidate), request), error => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(`artifacts[0].${field} is not a declared field`));
        return true;
      });
    }
    assert.equal(JSON.stringify(authored), before); assert.equal(JSON.stringify(request), requestBefore);
  });
}

test("actual manual-research Source preparation inherits the explicit wrapper for Digest and Ledger without provider, controller or storage calls", async () => {
  const seed = await buildSourcePackage({ files: [{ fileName: "offline-template-test.tex", mediaType: "application/x-tex",
    contentBase64: Buffer.from(PROVIDED_SOURCE_TEST_TEXT).toString("base64") }] });
  const upstream: V4Artifact[] = [{ id: "seed", stageId: "reference_intake", kind: "source_seed", author: "user_seed", content: seed, sha256: sha(JSON.stringify(seed)) }];
  for (const stageId of ["reference_intake", "source_resolution_digest", "source_formula_ledger"]) {
    const request: V4ProviderRequest = { ...providedSourceTestRequest("reference_intake"), stageId, requiredArtifactKinds: [stageId], artifacts: structuredClone(upstream) };
    let authored: V4StageResult;
    if (stageId === "reference_intake") authored = intakeManualSource(request);
    else {
      const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
      assert.match(prepared.prompt, /^MANUAL FULL-WORKFLOW VALIDATION/);
      checkWrapper(prepared, stageId);
      const context = manualSourceContext(request);
      checkDecisionReferences(prepared, request, context);
      checkReferenceRejections(request, context, manualResearchProtocol);
      assert.equal(JSON.stringify(request), before);
      authored = providedSourceTestResult(request, context);
    }
    const accepted = manualResearchProtocol.materialize!(validateV4Result(JSON.stringify(authored), request), request);
    assert.deepEqual(manualResearchProtocol.validate(accepted, request), []);
    const output = accepted.artifacts[0];
    upstream.push({ ...output, id: `${stageId}:${output.kind}`, stageId, author: stageId === "reference_intake" ? "local_mechanical" : "externally_supplied",
      sha256: sha(JSON.stringify(output.content)) });
  }
});
