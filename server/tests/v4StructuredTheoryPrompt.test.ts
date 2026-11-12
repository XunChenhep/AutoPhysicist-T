import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { researchStageSchema } from "../src/v4/scientificSchemas.js";
import { researchFixtureArtifact } from "./helpers/v4ResearchFixture.js";
import type { V4ProviderRequest } from "../src/v4/types.js";

test("data prompts explain exact supplied-theory reuse without changing frozen schemas or evidence", () => {
  const protocolHash = "92457a4d5f8a6eb54591920de03f72e214cc79cb124cd19845c3dac5d0256755";
  for (const stageId of ["data_need_check", "data_contract", "data_auto_acquisition", "data_intake_validation"]) {
    const schema = researchStageSchema(stageId);
    const artifacts = schema.requiredInputKinds.map(kind => researchFixtureArtifact(kind, { syntheticPromptFixtureOnly: true }));
    const request: V4ProviderRequest = { stageProtocolId: manualResearchProtocol.id,
      sessionId: "v4-theory-prompt-test", attemptId: `attempt:${stageId}`, stageId, kind: "author",
      modelId: "test-only", inputFingerprint: "a".repeat(64), subject: { kind: "source_scope", artifactId: artifacts[0].id },
      artifacts, requiredArtifactKinds: [schema.artifactKind], repairIssues: [], signal: new AbortController().signal,
      manualProvider: fixedManualProvider("test-only") };
    const before = JSON.stringify(request), prepared = manualResearchProtocol.prepare(request);
    assert.match(prepared.prompt, /normally remain supplied_source obligation evidence/);
    assert.match(prepared.prompt, /sourceIdentity equal to that exact Ledger artifact ID/);
    assert.match(prepared.prompt, /not a new measurement, downloaded dataset, original-paper full-text reading/);
    assert.match(prepared.prompt, /Do not re-fetch it, relabel it full_text, use it to satisfy comparison\/novelty/);
    assert.deepEqual(prepared.responseTemplate.contentSchema, schema.content);
    assert.equal(prepared.protocolSha256, protocolHash);
    assert.equal(JSON.stringify(request), before);
  }
});
