/** Offline prompt/validator regression only; no API, live session or scientific execution. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { readResearchPromptSection } from "../src/v4/losslessPromptSections.js";
import { RESEARCH_STAGE_SCHEMAS } from "../src/v4/scientificSchemas.js";
import type { V4Artifact } from "../src/v4/types.js";
import { providedResearchTestResult, researchFixtureArtifact, researchFixtureInitialArtifacts, researchFixtureRequest } from "./helpers/v4ResearchFixture.js";

type Json = Record<string, unknown>;
function selectionArtifacts(): V4Artifact[] {
  const artifacts = researchFixtureInitialArtifacts();
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation"]) {
    const result = providedResearchTestResult(researchFixtureRequest(stageId, artifacts));
    artifacts.push(researchFixtureArtifact(result.artifacts[0].kind, result.artifacts[0].content, stageId));
  }
  return artifacts;
}
function prepare(artifacts = selectionArtifacts(), stageId = "research_target_contract") {
  const request = researchFixtureRequest(stageId, artifacts);
  request.manualProvider = fixedManualProvider(request.modelId);
  request.preparedInput = manualResearchProtocol.prepare(request);
  return request;
}

test("contract copy map preserves exact accepted question bytes, identities and selected candidate order", () => {
  const artifacts = selectionArtifacts(), original = artifacts.find(x => x.kind === "idea_selection")!;
  const selection = researchFixtureArtifact(original.kind, { ...original.content, selectedCandidateIds: ["I3", "I1"], synthesisQuestion: "  Test φ(ω)\nwith exact whitespace?  " }, original.stageId, "selection:exact-custom-id");
  const request = prepare(artifacts.map(x => x === original ? selection : x));
  const binding = request.preparedInput!.responseTemplate.frozenIdentityBindings as Json;
  assert.equal(binding.sourceArtifactId, selection.id); assert.equal(binding.sourceArtifactSha256, selection.sha256);
  assert.equal(binding.pointerBase, "artifacts[0].content");
  assert.deepEqual(binding.copyExactFields, [
    { sourcePointer: "/id", targetPointers: ["/target/selectionArtifactId", "/targetNovelty/assessedTarget/selectionArtifactId"], value: selection.id },
    { sourcePointer: "/content/selectedCandidateIds", targetPointers: ["/target/selectedCandidateIds", "/targetNovelty/assessedTarget/selectedCandidateIds"], value: ["I3", "I1"] },
    { sourcePointer: "/content/synthesisQuestion", targetPointers: ["/target/question", "/targetNovelty/assessedTarget/question", "/claimEvidenceContract/targetQuestion"], value: selection.content.synthesisQuestion },
  ]);
  assert.ok(request.preparedInput!.readArtifactIds.includes(selection.id));
  const decoded = readResearchPromptSection(request.preparedInput!.prompt, "RESPONSE_STRUCTURE") as Json;
  assert.deepEqual(decoded.frozenIdentityBindings, binding);
  assert.match(request.preparedInput!.prompt, /Do not paraphrase, trim, reorder/);
  assert.match(String(binding.consistencyRule), /complete target object exactly/);
});

test("bindings are outside the answer, preserve schemas/protocol identity, and do not mutate accepted inputs", () => {
  const schemaBefore = JSON.stringify(RESEARCH_STAGE_SCHEMAS), request = prepare(), before = JSON.stringify(request);
  const prepared = manualResearchProtocol.prepare(request), template = prepared.responseTemplate;
  assert.equal(Object.hasOwn(template.envelope as Json, "frozenIdentityBindings"), false);
  assert.deepEqual((template.envelope as Json).artifacts, [{ kind: "research_contract_bundle", content: {} }]);
  assert.deepEqual(template.contentSchema, RESEARCH_STAGE_SCHEMAS.research_target_contract.content);
  assert.equal(prepared.protocolSha256, "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755");
  assert.equal(JSON.stringify(RESEARCH_STAGE_SCHEMAS), schemaBefore); assert.equal(JSON.stringify(request), before);
  const map = template.frozenIdentityBindings as Json;
  ((map.copyExactFields as Json[])[1].value as string[]).push("not-a-source-candidate");
  assert.equal(JSON.stringify(request), before, "Even a modified returned copy cannot mutate the source.");
});

test("copy guidance does not automatically repair or accept a paraphrased question or reordered selection", () => {
  const request = prepare(), good = providedResearchTestResult(request);
  assert.deepEqual(manualResearchProtocol.validate(good, request), []);
  const bad = structuredClone(good), c = bad.artifacts[0].content;
  (c.target as Json).question = "A semantically similar but nonidentical test question?";
  (c.targetNovelty as Json).assessedTarget = structuredClone(c.target);
  (c.claimEvidenceContract as Json).targetQuestion = (c.target as Json).question;
  const before = JSON.stringify(bad);
  assert.match(manualResearchProtocol.validate(bad, request).join(" "), /Target question must equal the accepted synthesis question/);
  assert.equal(JSON.stringify(bad), before);
  const wrongCandidate = structuredClone(good);
  (wrongCandidate.artifacts[0].content.target as Json).selectedCandidateIds = ["I2"];
  assert.match(manualResearchProtocol.validate(wrongCandidate, request).join(" "), /exact accepted selection and candidate order/);
});

test("other stages and incomplete selection fixtures receive no guessed binding map", () => {
  for (const stageId of ["idea_generation", "novelty_context_check", "idea_confirmation"]) {
    const request = prepare(selectionArtifacts(), stageId);
    assert.equal(Object.hasOwn(request.preparedInput!.responseTemplate, "frozenIdentityBindings"), false);
  }
  const artifacts = selectionArtifacts();
  for (const content of [{}, { synthesisQuestion: "", selectedCandidateIds: ["I1"] }, { synthesisQuestion: "Question?", selectedCandidateIds: ["I1", "I1"] }]) {
    const request = prepare(artifacts.map(x => x.kind === "idea_selection" ? researchFixtureArtifact(x.kind, content, x.stageId) : x));
    assert.equal(Object.hasOwn(request.preparedInput!.responseTemplate, "frozenIdentityBindings"), false);
  }
});
