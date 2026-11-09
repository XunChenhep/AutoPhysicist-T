/** Pure prompt/accounting fixtures: no controller reservation, store, network or scientific result. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { contributionEvidencePolicyRecord } from "../src/v4/contributionEvidencePolicy.js";
import { FLOW_HARDENING_BINDING } from "../src/v4/flowHardeningPolicy.js";
import { parseWorkspaceToolRequest, workspaceFullTextPolicyRecord, workspaceToolResponseGuide } from "../src/v4/workspaceToolRequests.js";
import { toolFollowupReadingBudget, toolFollowupReadingBudgetInstructions, workspaceRetrievalBudget } from "../src/v4/workspaceRetrievalBudget.js";
import type { V4Artifact, V4CallKind, V4ProviderRequest } from "../src/v4/types.js";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
function request(stageId = "novelty_context_check", kind: V4CallKind = "author", requests = 8, artifactAccess = 2): V4ProviderRequest {
  const authority: V4Artifact = { id: "synthetic-authority", kind: stageId === "evidence_synthesis" ? "research_contract_bundle" : "idea_board",
    stageId: stageId === "evidence_synthesis" ? "research_target_contract" : "idea_generation", author: "externally_supplied",
    content: { syntheticOnly: true, description: "Prompt fixture, not an authored scientific authority." }, sha256: "a".repeat(64) };
  const policy: V4Artifact = { id: "synthetic-policy", kind: "external_evidence", stageId, author: "local_mechanical", sha256: "b".repeat(64),
    content: { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed",
      record: stageId === "data_auto_acquisition" ? workspaceFullTextPolicyRecord(true) : contributionEvidencePolicyRecord(true) } };
  return { sessionId: "v4-synthetic-reading-guidance", attemptId: "synthetic-attempt", stageId, kind, modelId: "synthetic-only", inputFingerprint: "c".repeat(64),
    subject: { kind: "research_target", artifactId: authority.id }, artifacts: [authority, policy], requiredArtifactKinds: [], repairIssues: [],
    signal: new AbortController().signal, remainingReadingBudget: { requests, artifactAccess }, workspaceRetrievalBudget: workspaceRetrievalBudget(0),
    flowHardeningPolicy: FLOW_HARDENING_BINDING, manualProvider: fixedManualProvider("synthetic-only") };
}
const reads = (req: V4ProviderRequest) => req.artifacts.map(item => item.id);

test("NCC author 8/2 leaves at most one additional reading batch and one judgment after acquisition", () => {
  const req = request(), before = JSON.stringify(req);
  assert.deepEqual(toolFollowupReadingBudget(req), { requestsAfterCurrent: 7, materialAccessAfterCurrent: 2,
    followupCalls: 2, finalJudgmentCalls: 1, additionalReadingBatches: 1 });
  const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  assert.match(guide.instructions, /at most 1 additional complete-reading batch/);
  assert.match(guide.instructions, /six-identity maximum is an acquisition-envelope limit, not a guarantee of complete reading capacity/);
  assert.match(guide.instructions, /byte size of the complete prepared requests/);
  assert.match(guide.instructions, /no fixed paper count guarantees fit/);
  assert.equal(guide.capabilities.find(item => item.tool === "arxiv_full_text")!.maxQueries, 6);
  assert.equal(JSON.stringify(req), before);
});

test("a full-text tool request after search charges its current material slot, leaving only a combined judgment", () => {
  const req = request("novelty_context_check", "artifact_access", 7, 2);
  req.workspaceRetrievalBudget = workspaceRetrievalBudget(1);
  assert.deepEqual(toolFollowupReadingBudget(req), { requestsAfterCurrent: 6, materialAccessAfterCurrent: 1,
    followupCalls: 1, finalJudgmentCalls: 1, additionalReadingBatches: 0 });
  const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  assert.match(guide.instructions, /no extra reading-only batch is available/);
  assert.match(guide.instructions, /Direct full-text delivery in that same judgment call can still work/);
  assert.match(guide.instructions, /acquisition does not guarantee that fit/);
  assert(guide.capabilities.some(item => item.tool === "arxiv_full_text"), "Arithmetic guidance must not prohibit a potentially fitting direct-delivery path.");
});

test("the last material slot cannot promise another post-tool judgment, but no new local permission gate is invented", () => {
  const req = request("novelty_context_check", "artifact_access", 6, 1);
  const plan = toolFollowupReadingBudget(req)!;
  assert.equal(plan.followupCalls, 0); assert.equal(plan.finalJudgmentCalls, 0); assert.equal(plan.additionalReadingBatches, 0);
  const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  assert.match(guide.instructions, /No subsequent scientific judgment fits/);
  assert.match(guide.instructions, /current scientific response when appropriate/);
});

test("stage/task request bottlenecks and nonmaterial repair categories cannot manufacture reading rounds", () => {
  for (const [requests, materials, followups, readings] of [[1, 4, 0, 0], [2, 4, 1, 0], [3, 4, 2, 1], [8, 0, 0, 0]]) {
    const plan = toolFollowupReadingBudget(request("novelty_context_check", "author", requests, materials))!;
    assert.equal(plan.followupCalls, followups); assert.equal(plan.additionalReadingBatches, readings);
  }
  for (const kind of ["format_repair", "scientific_repair", "transport_retry", "continuation"] as V4CallKind[]) {
    const plan = toolFollowupReadingBudget(request("novelty_context_check", kind, 7, 1))!;
    assert.equal(plan.materialAccessAfterCurrent, 1); assert.equal(plan.additionalReadingBatches, 0);
  }
});

test("Synthesis uses its actual four-slot pool without replacing or releasing joint-plan reservations", () => {
  const req = request("evidence_synthesis", "author", 8, 4), before = JSON.stringify(req);
  assert.equal(toolFollowupReadingBudget(req)!.additionalReadingBatches, 3);
  const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  assert.match(guide.instructions, /does not release or duplicate capacity protected by the existing SYNTHESIS JOINT BUDGET/);
  assert.equal(guide.instructions.split("POST-TOOL CALL PLAN:").length - 1, 1);
  assert.equal(JSON.stringify(req), before);
  assert.equal(toolFollowupReadingBudget(request("evidence_synthesis", "artifact_access", 5, 3))!.additionalReadingBatches, 1);
});

test("missing or malformed arithmetic facts do not silently become guessed or rounded allowances", () => {
  const req = request(); delete req.remainingReadingBudget;
  assert.equal(toolFollowupReadingBudget(req), null);
  assert.match(toolFollowupReadingBudgetInstructions(req).join("\n"), /No exact post-tool reading budget was supplied/);
  for (const invalid of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN]) for (const field of ["requests", "artifactAccess"] as const) {
    const invalidRequest = request(); invalidRequest.remainingReadingBudget![field] = invalid;
    assert.throws(() => toolFollowupReadingBudget(invalidRequest), /exact nonnegative pre-reservation budgets/);
  }
});

test("Data Auto's acquisition ceiling is explained without inventing same-stage reading batches", () => {
  const req = request("data_auto_acquisition"); const guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  assert.match(guide.instructions, /six-identity maximum is an acquisition-envelope limit/);
  assert.doesNotMatch(guide.instructions, /POST-TOOL CALL PLAN/);
  req.workspaceRetrievalBudget = workspaceRetrievalBudget(4);
  assert.equal(workspaceToolResponseGuide(req, reads(req)), null);
});

test("new guidance never rewrites a frozen old prepared request or grants unoffered full text", () => {
  const req = request(), guide = workspaceToolResponseGuide(req, reads(req)); assert(guide);
  const fullText = guide.capabilities.find(item => item.tool === "arxiv_full_text")!;
  const prompt = "Original historical prepared prompt, without the new planning instructions.";
  req.preparedInput = { protocolId: "manual-research-v1", protocolSha256: "d".repeat(64), prompt, promptSha256: sha(prompt),
    inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt), ...fixedManualProvider(req.modelId),
    estimateKind: "utf8_byte_upper_bound", readArtifactIds: reads(req), sourceReceipts: [], responseTemplate: { workspaceToolCapability: fullText } };
  const original = JSON.stringify(req.preparedInput);
  const envelope = { schemaVersion: "v4-workspace-tool-request-v1", stageId: req.stageId, inputFingerprint: req.inputFingerprint,
    policyArtifactId: fullText.policyArtifactId, policySha256: fullText.policySha256, tool: "arxiv_full_text",
    queries: [{ id: "synthetic-exact-id", provider: "arxiv", query: "2501.00001" }] };
  req.remainingReadingBudget = { requests: 1, artifactAccess: 0 };
  workspaceToolResponseGuide(req, reads(req));
  assert.equal(parseWorkspaceToolRequest(JSON.stringify(envelope), req)!.tool, "arxiv_full_text");
  assert.equal(JSON.stringify(req.preparedInput), original);
  delete req.preparedInput.responseTemplate.workspaceToolCapability;
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(envelope), req), /frozen request/);
});
