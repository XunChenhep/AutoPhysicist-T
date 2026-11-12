/** Pure bounded-plan tests: synthetic source bytes only, no provider or task journal. */
import assert from "node:assert/strict";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { acquisitionHash } from "../src/v4/acquisitionHttp.js";
import { FullTextReadingPlanError, prepareFullTextReading } from "../src/v4/fullTextReading.js";
import { stageContinuationAdmission } from "../src/v4/stageContinuityAdmission.js";
import { STAGE_CONTINUITY_BINDING, STAGE_CONTINUITY_POLICY } from "../src/v4/stageContinuityPolicy.js";
import { correctionAuthoritiesSha256, correctionFeedbackSha256, correctionProviderSha256 } from "../src/v4/sameStageCorrection.js";
import type { StageContinuationAdmission } from "../src/v4/stageContinuityTypes.js";
import type { V4ProviderRequest } from "../src/v4/types.js";
import { fixture, admitted } from "./helpers/v4FullTextResourceFixture.js";

async function requestFor(options: { count?: number; unavailableSecond?: boolean; textChars?: number } = {}) {
  const f = await fixture({ ...options, contributionStage: "evidence_synthesis" }), added = admitted(f);
  const capacity = fixedManualProvider("synthetic-bounded-plan-only"), inputFingerprint = "b".repeat(64);
  const request: V4ProviderRequest = { sessionId: f.session.id, attemptId: "synthetic-reading-followup", stageId: "evidence_synthesis", kind: "artifact_access",
    modelId: capacity.modelId, inputFingerprint, subject: { kind: "research_target", artifactId: f.contract.id },
    artifacts: f.session.artifacts, requiredArtifactKinds: [], repairIssues: [], signal: new AbortController().signal, manualProvider: capacity,
    stageContinuityPolicy: STAGE_CONTINUITY_BINDING, remainingReadingBudget: { requests: 7, artifactAccess: 4 }, contextRiskProbeUsed: true,
    stageContinuation: { sourceAttemptId: "synthetic-completed-tool", sourcePromptSha256: "c".repeat(64), sourceInputBytes: 772172,
      sourceResponseSha256: "d".repeat(64), sourceInputFingerprint: "e".repeat(64), baselineAttemptId: "synthetic-original-author",
      baselineInputBytes: 772172, baselinePromptSha256: "f".repeat(64), stageId: "evidence_synthesis", inputFingerprint,
      modelId: capacity.modelId, kind: "artifact_access", authoritySha256: correctionAuthoritiesSha256(f.session.artifacts),
      providerSha256: correctionProviderSha256(capacity), repairIssuesSha256: correctionFeedbackSha256([]),
      addedArtifactIds: [f.root.id, added.library.id, ...added.resources.map(item => item.id)],
      addedArtifactBytes: Buffer.byteLength(JSON.stringify([f.root, added.library, ...added.resources])) } };
  return { request, calls: f.calls };
}
function proof(request: V4ProviderRequest, inputBytes: number) {
  // Source identities are synthetic. The controller's immutable-history proof is
  // tested separately; this suite tests only the bounded internal plan contract.
  const admission = stageContinuationAdmission(request, "S".repeat(inputBytes)); assert(admission); return admission;
}

test("Run3-sized retained single-paper plan keeps fixed reading capacity and a bounded actual-judgment reservation", async () => {
  const { request, calls } = await requestFor({ unavailableSecond: true, textChars: 75000 });
  const bytes = 800000, admission = proof(request, bytes), before = JSON.stringify(request), originalCalls = calls();
  const reading = prepareFullTextReading(request, bytes, admission); assert(reading);
  assert.equal(reading.responseTemplate.resources.length, 1, "Only the actually acquired synthetic source is readable.");
  assert(Buffer.byteLength(reading.prompt) <= 584000, "The final-judgment planning proof does not enlarge a paper-reading packet.");
  assert(bytes + 27000 < Math.min(1168000, request.stageContinuation!.baselineInputBytes + STAGE_CONTINUITY_POLICY.maximumAdditionalInstructionBytes));
  assert.equal(request.manualProvider!.contextTokens, 1000000); assert.equal(request.manualProvider!.maxOutputTokens, 384000);
  assert.equal(JSON.stringify(request), before); assert.equal(calls(), originalCalls);
  assert.throws(() => prepareFullTextReading(request, bytes), (error: unknown) => error instanceof FullTextReadingPlanError && error.code === "final_context_budget",
    "No proof means the original conservative path, not implicit risk adoption.");
});

test("raw numeric caps, mismatched or forged planning proof, and known length failures cannot relax final planning", async () => {
  const { request } = await requestFor({ count: 1 }), bytes = 800000, admission = proof(request, bytes), before = JSON.stringify(request);
  for (const forged of [1168000, Number.POSITIVE_INFINITY, {},
    { ...admission, policy: { ...admission.policy, sha256: "0".repeat(64) } },
    { ...admission, inputBytes: bytes - 1 },
    { ...admission, source: { ...admission.source, sourcePromptSha256: acquisitionHash("different original input") } },
  ]) assert.throws(() => prepareFullTextReading(request, bytes, forged as StageContinuationAdmission), /exact bounded continuation proof/);
  assert.throws(() => prepareFullTextReading({ ...request, stageContinuityPolicy: undefined }, bytes, admission), /exact bounded continuation proof/);
  assert.throws(() => prepareFullTextReading({ ...request, contextRecoveryLimit: { stageId: request.stageId, inputBytes: 584000,
    attemptId: "synthetic-length-rejection", receiptSha256: "9".repeat(64) } }, bytes, admission), /exact bounded continuation proof/);
  assert.equal(JSON.stringify(request), before);
});

test("worst-case notes must fit the common future-hop bound before any paper read, not merely the global split cap", async () => {
  const { request, calls } = await requestFor({ count: 6 }), bytes = 850000, admission = proof(request, bytes);
  const commonCap = Math.min(1168000, request.stageContinuation!.baselineInputBytes + STAGE_CONTINUITY_POLICY.maximumAdditionalInstructionBytes);
  assert(bytes + 6 * 27000 < 1168000); assert(bytes + 6 * 27000 > commonCap);
  const before = JSON.stringify(request), originalCalls = calls();
  assert.throws(() => prepareFullTextReading(request, bytes, admission),
    (error: unknown) => error instanceof FullTextReadingPlanError && error.code === "final_context_budget");
  assert.equal(JSON.stringify(request), before); assert.equal(calls(), originalCalls);
  assert.equal(request.preparedInput, undefined); assert.deepEqual(request.remainingReadingBudget, { requests: 7, artifactAccess: 4 });
});

test("common final-hop planning accepts its exact byte boundary and refuses one extra byte without borrowing future-note credit", async () => {
  const { request } = await requestFor({ count: 1 });
  const cap = Math.min(1168000, request.stageContinuation!.baselineInputBytes + STAGE_CONTINUITY_POLICY.maximumAdditionalInstructionBytes), bytes = cap - 27000;
  assert(prepareFullTextReading(request, bytes, proof(request, bytes)));
  assert.throws(() => prepareFullTextReading(request, bytes + 1, proof(request, bytes + 1)),
    (error: unknown) => error instanceof FullTextReadingPlanError && error.code === "final_context_budget");
});
