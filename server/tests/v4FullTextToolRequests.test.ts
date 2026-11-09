/** Synthetic identities/HTTP only. These tests do not establish scientific novelty or fetch real literature. */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { fullTextQueries, parseWorkspaceToolRequest, validateWorkspaceToolReceipts, workspaceFullTextPolicyRecord,
  workspaceToolPolicyRecord, workspaceToolResponseGuide, workspaceToolReceiptBinding } from "../src/v4/workspaceToolRequests.js";
import { retrieveLiveFullText } from "../src/v4/liveFullText.js";
import type { V4Artifact, V4ProviderRequest } from "../src/v4/types.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const plan = [{ id: "synthetic", provider: "arxiv" as const, query: "2501.00001v1" }];
function artifact(id: string, kind: string, content: Record<string, unknown>): V4Artifact {
  return { id, kind, content, stageId: "data_auto_acquisition", author: "local_mechanical", sha256: sha(JSON.stringify(content)) } as V4Artifact;
}
function fixture() {
  const policy = artifact("policy", "external_evidence", { admission: "engine_observed", record: workspaceFullTextPolicyRecord(true) });
  const contract = artifact("data_contract:data_contract", "data_contract", { requirements: [{ dataNeedId: "need", requiredAccess: "full_text", sourceIdentity: "https://arxiv.org/abs/2501.00001v1" }] });
  const seed = artifact("seed", "source_seed", { sourceScopeSha256: "a".repeat(64) });
  const request = { stageId: "data_auto_acquisition", attemptId: "synthetic-attempt", inputFingerprint: "b".repeat(64), artifacts: [seed, contract, policy] } as V4ProviderRequest;
  const reads = request.artifacts.map(item => item.id), guide = workspaceToolResponseGuide(request, reads)!;
  request.preparedInput = { readArtifactIds: reads, responseTemplate: { workspaceToolCapability: guide.capability } } as V4ProviderRequest["preparedInput"];
  const envelope = { ...guide.requestStructure, queries: plan };
  return { request, envelope, policy, reads };
}
test("full-text tool: only an explicit read engine policy in Data Acquisition grants the exact contracted capability", () => {
  const { request, envelope, policy, reads } = fixture();
  const pending = parseWorkspaceToolRequest(JSON.stringify(envelope), request)!;
  assert.equal(pending.tool, "arxiv_full_text"); assert.deepEqual(pending.queries, plan);
  assert.match(workspaceToolResponseGuide(request, reads)!.instructions, /already reserved API call/);
  for (const stageId of ["literature_survey", "data_need_check", "data_contract", "derivation_execution", "journal_fit_review"])
    assert.equal(workspaceToolResponseGuide({ ...request, stageId }, reads), null);
  for (const replacement of [workspaceToolPolicyRecord(true), workspaceFullTextPolicyRecord(false), { ...workspaceFullTextPolicyRecord(true), maxQueries: 99 }]) {
    const changed = structuredClone(request); changed.artifacts[2].content.record = replacement;
    assert.equal(workspaceToolResponseGuide(changed, reads), null);
    assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(envelope), changed));
  }
  const forged = structuredClone(request); forged.artifacts[2].content.admission = "operator_supplied";
  assert.equal(workspaceToolResponseGuide(forged, reads), null);
  assert.equal(workspaceToolResponseGuide(request, reads.filter(id => id !== policy.id)), null);
  const revoked = artifact("revoked", "external_evidence", { admission: "engine_observed", record: workspaceFullTextPolicyRecord(false) });
  assert.equal(workspaceToolResponseGuide({ ...request, artifacts: [...request.artifacts, revoked] }, [...reads, revoked.id]), null);
  const old = structuredClone(request); delete old.preparedInput!.responseTemplate.workspaceToolCapability;
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(envelope), old), /frozen request/);
});
test("full-text tool: no URLs, query guessing, extra fields, duplicate sources, version substitution or uncontracted papers", () => {
  const { request, envelope } = fixture();
  for (const bad of [[], [...plan, ...plan], [{ ...plan[0], maxResults: 1 }], [{ ...plan[0], query: "https://arxiv.org/abs/2501.00001v1" }],
    [{ ...plan[0], query: "ti:synthetic" }], [{ ...plan[0], provider: "inspire" }], [{ ...plan[0], query: "2501.00001v2" }],
    [{ ...plan[0], query: "2501.00001" }], [{ ...plan[0], query: "2501.00002v1" }],
    Array.from({ length: 7 }, (_, i) => ({ id: `id${i}`, provider: "arxiv", query: `2501.0000${i + 1}v1` }))])
    assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...envelope, queries: bad }), request));
  for (const change of [{ artifacts: [] }, { disposition: "advance" }, { tool: "literature_search" }, { inputFingerprint: "c".repeat(64) }])
    assert.throws(() => parseWorkspaceToolRequest(JSON.stringify({ ...envelope, ...change }), request));
  assert.throws(() => fullTextQueries([{ ...plan[0] }, { ...plan[0], id: "second", query: "2501.00001v2" }]));
  const hidden = structuredClone(request); hidden.preparedInput!.readArtifactIds = ["seed", "policy"];
  assert.throws(() => parseWorkspaceToolRequest(JSON.stringify(envelope), hidden), /Data Contract/);
});
test("full-text tool: actual injected source receipt and every exact record must be admitted; search cannot be upgraded", async () => {
  const { request, envelope } = fixture(); const pending = parseWorkspaceToolRequest(JSON.stringify(envelope), request)!;
  const result = await retrieveLiveFullText({ sourceScopeSha256: "a".repeat(64), queries: plan }, { transport: { mode: "injected_test", send: async () =>
    new Response(String.raw`\documentclass{article}\begin{document}Synthetic complete text. \(q=r\).\end{document}`) } });
  assert.equal(result.evidenceRecords.length, 1);
  const binding = workspaceToolReceiptBinding(pending, "completed");
  const receipts = [{ schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material", workspaceToolBinding: binding, retrievalResult: result },
    ...result.evidenceRecords.map(record => ({ ...record, workspaceToolBinding: binding }))].map((record, i) =>
      artifact(`receipt:${i}`, "external_evidence", { admission: "engine_observed", record }));
  const artifacts = [...request.artifacts, ...receipts], ids = receipts.map(item => item.id);
  validateWorkspaceToolReceipts(pending, "completed", artifacts, ids);
  assert.throws(() => validateWorkspaceToolReceipts(pending, "completed", artifacts, ids.slice(0, 1)), /inventory/);
  assert.throws(() => validateWorkspaceToolReceipts({ ...pending, tool: "literature_search" }, "completed", artifacts, ids));
  for (const change of [
    (a: V4Artifact[]) => { a.at(-1)!.content.admission = "operator_supplied"; },
    (a: V4Artifact[]) => { (a.at(-1)!.content.record as Record<string, unknown>).text = "changed"; },
    (a: V4Artifact[]) => { const r = a.at(-2)!.content.record as { retrievalResult: typeof result }; r.retrievalResult.receipt.queries[0].query = "2501.00002v1"; },
  ]) { const changed = structuredClone(artifacts); change(changed); assert.throws(() => validateWorkspaceToolReceipts(pending, "completed", changed, ids)); }
});
