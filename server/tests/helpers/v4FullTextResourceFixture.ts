/** Pure synthetic archive/transport fixtures only. No real HTTP, model, filesystem or task. */
import assert from "node:assert/strict";
import { acquisitionHash } from "../../src/v4/acquisitionHttp.js";
import { retrieveLiveFullText } from "../../src/v4/liveFullText.js";
import { createFullTextResourceRecords, type FullTextResourceRecordInput } from "../../src/v4/fullTextResources.js";
import { workspaceFullTextPolicyRecord, workspaceToolReceiptBinding } from "../../src/v4/workspaceToolRequests.js";
import type { V4Artifact, V4PendingWorkspaceTool, V4Session } from "../../src/v4/types.js";
import { FULL_TEXT_READING_ROUTE, fullTextContextRouting } from "../../src/v4/fullTextContextRouting.js";
import { contributionEvidencePolicyRecord } from "../../src/v4/contributionEvidencePolicy.js";

export const scope = "a".repeat(64), fingerprint = "b".repeat(64);
export const tex = String.raw`\documentclass{article}\begin{document}Synthetic 数学 \(\rho=\partial p/\partial\mu\).\input{part}\end{document}` + "\r\n";
export const part = String.raw`Exact second file: \[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]` + "\n";
export const bib = "@article{synthetic,title={Not a real scientific reference}}\r\n";
export const rec = (value: unknown) => value as Record<string, unknown>;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export const hash = (value: unknown) => acquisitionHash(canonical(value));
export function rehash(artifact: V4Artifact) { artifact.sha256 = hash(artifact.content); }
export function engine(id: string, record: Record<string, unknown>, stageId = "data_auto_acquisition"): V4Artifact {
  const artifact: V4Artifact = { id, kind: "external_evidence", stageId, author: "local_mechanical", sha256: "",
    content: { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: fingerprint, record: structuredClone(record) } };
  rehash(artifact); return artifact;
}
function archive(textChars?: number) {
  const padding = textChars ? Array.from({ length: Math.ceil(textChars / 65) }, (_, index) => acquisitionHash(String(index))).join("\n").slice(0, textChars) : "";
  const sourceText = padding ? `${tex}\n${padding}` : tex;
  const entries = [{ name: "00README.json", text: '{"note":"SUPPORTING_INVENTORY_ONLY"}' }, { name: "main.tex", text: sourceText },
    { name: "part.tex", text: part }, { name: "ref.bib", text: bib }, { name: "figure.eps", text: "%!PS BINARY_ORIGINAL_NOT_READ" }];
  return Buffer.concat([...entries.flatMap(entry => {
    const content = Buffer.from(entry.text), header = Buffer.alloc(512);
    header.write(entry.name, 0, 100); header.write(content.length.toString(8).padStart(11, "0") + "\0", 124, 12);
    header.fill(32, 148, 156); header.write("0", 156); header.write("ustar\0", 257);
    header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148, 8);
    return [header, content, Buffer.alloc((512 - content.length % 512) % 512)];
  }), Buffer.alloc(1024)]);
}
export async function fixture(options: { unavailableSecond?: boolean; count?: number; textChars?: number; proactiveRouting?: boolean; contributionStage?: "novelty_context_check" | "evidence_synthesis" } = {}) {
  const stageId = options.contributionStage ?? "data_auto_acquisition";
  const plan = Array.from({ length: options.count ?? 2 }, (_, index) => ({ id: `paper-${index + 1}`, provider: "arxiv" as const,
    query: index === 0 ? "2501.00001" : `2501.${String(index + 1).padStart(5, "0")}v1` }));
  let calls = 0;
  const result = await retrieveLiveFullText({ sourceScopeSha256: scope, queries: plan }, { transport: { mode: "injected_test", send: async url => {
    calls++;
    if (url.includes("api/query")) return new Response('<feed xmlns="http://www.w3.org/2005/Atom"><totalResults>1</totalResults><entry><id>http://arxiv.org/abs/2501.00001v3</id><title>Synthetic</title><summary>Abstract only</summary></entry></feed>');
    if (options.unavailableSecond && url.endsWith("2501.00002v1")) return new Response("Unavailable", { status: 404 });
    return new Response(archive(options.textChars));
  } } });
  assert.equal(result.evidenceRecords.length, options.unavailableSecond ? 1 : plan.length, JSON.stringify(result.receipt.observations.map(item => item.issues)));
  const policy = engine("policy:full-text", options.contributionStage ? contributionEvidencePolicyRecord(true) : workspaceFullTextPolicyRecord(true), stageId);
  const pending: V4PendingWorkspaceTool = { schemaVersion: "v4-pending-workspace-tool-v1", stageId, tool: "arxiv_full_text",
    attemptId: "synthetic-tool-attempt", responseSha256: "c".repeat(64), inputFingerprint: fingerprint, policyArtifactId: policy.id, policySha256: policy.sha256, queries: plan };
  const routingPolicy = options.proactiveRouting ? fullTextContextRouting(467812, result.evidenceRecords.reduce((sum, item) => sum + item.textBytes, 0), result.evidenceRecords.length) : null;
  if (options.proactiveRouting) assert(routingPolicy);
  const outcome = routingPolicy ? "completed" : "failed";
  const storedOutcome = { schemaVersion: "v4-workspace-tool-recorded-outcome-v1", pending, sourceScopeSha256: scope, outcome, retrievalResult: result,
    contextNonAdmission: { code: routingPolicy ? FULL_TEXT_READING_ROUTE : "complete_followup_context_exceeds_fixed_capacity",
      reason: routingPolicy?.notice ?? "Synthetic complete follow-up exceeds fixed context.",
      resultSha256: acquisitionHash(JSON.stringify(result)), resultBytes: Buffer.byteLength(JSON.stringify(result)), ...(routingPolicy ? { routingPolicy } : {}) },
    ...(routingPolicy ? {} : { error: "Synthetic retained failure" }) };
  const blobRef = { schemaVersion: "v4-blob-ref-v1" as const, sha256: acquisitionHash(JSON.stringify(storedOutcome)), byteLength: Buffer.byteLength(JSON.stringify(storedOutcome)) };
  const sessionId = "v4-synthetic-resource-test", claimId = "full-text-claim";
  const root = engine("external:non-admitted-root", { schemaVersion: "v4-workspace-tool-receipt-v1", category: "supporting_document", accessLevel: "supporting_material",
    workspaceToolBinding: workspaceToolReceiptBinding(pending, outcome),
    ...(routingPolicy ? { contextRoutingReason: storedOutcome.contextNonAdmission.reason } : { error: storedOutcome.contextNonAdmission.reason }),
    unadmittedRetrieval: { reason: storedOutcome.contextNonAdmission.code, claimId, storedOutcomeBlob: blobRef,
      ...(routingPolicy ? { routingPolicy } : {}),
      resultSha256: storedOutcome.contextNonAdmission.resultSha256, resultBytes: storedOutcome.contextNonAdmission.resultBytes,
      sourceScopeSha256: scope, queries: plan, receiptDownloadUrl: `/api/v4/workspace/projects/${sessionId}/retrieval-receipts/${claimId}`, notice: "Not admitted, not read." } }, stageId);
  const source: V4Artifact = { id: "source_seed:source_seed", kind: "source_seed", stageId: "reference_intake", author: "user_seed", sha256: "", content: { sourceScopeSha256: scope } }; rehash(source);
  const contract: V4Artifact = { id: "data_contract:data_contract", stageId: "data_contract", kind: "data_contract", author: "externally_supplied", sha256: "",
    content: { requirements: plan.map((query, index) => ({ dataNeedId: `D${index + 1}`, sourceIdentity: index === 0 ? "arXiv:2501.00001" : `https://arxiv.org/pdf/${query.query}.pdf`, requiredAccess: "full_text" })) } }; rehash(contract);
  if (options.contributionStage) {
    contract.kind = stageId === "novelty_context_check" ? "idea_board" : "research_contract_bundle";
    contract.stageId = stageId === "novelty_context_check" ? "idea_generation" : "research_target_contract";
    contract.id = `${contract.stageId}:${contract.kind}`; contract.content = { summary: "Synthetic unchanged contribution authority only." }; rehash(contract);
  }
  const session = { id: sessionId, stageId, status: "paused", artifacts: [source, contract, policy, root],
    stages: { [contract.stageId]: { status: "accepted", acceptedArtifactIds: [contract.id] } },
    attempts: [{ id: pending.attemptId, stageId: pending.stageId, status: "tool_requested", inputFingerprint: pending.inputFingerprint, responseSha256: pending.responseSha256,
      workspaceToolCompletion: { outcome, receiptArtifactIds: [root.id], completedAt: 1, payloadSha256: hash({ attemptId: pending.attemptId,
        responseSha256: pending.responseSha256, receiptArtifactIds: [root.id], outcome }) } }] } as unknown as V4Session;
  return { session, storedOutcome, claimId, blobRef, source, contract, policy, root, calls: () => calls };
}
export type Fixture = Awaited<ReturnType<typeof fixture>>;
export const create = (f: Fixture) => createFullTextResourceRecords(f);
export function append(f: Fixture, item: FullTextResourceRecordInput) { const artifact = engine(item.artifactId, item.record, f.session.stageId); f.session.artifacts.push(artifact); return artifact; }
export function admitted(f: Fixture) { const records = create(f); const library = append(f, records.index); const resources = records.resources.map(item => append(f, item)); return { records, library, resources }; }
