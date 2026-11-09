import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { manualResearchProtocol, researchContextArtifacts } from "../server/src/v4/manualResearchProtocol.js";
import { effectiveManualProvider, fingerprintForSession, stageContract, subjectForSession } from "../server/src/v4/contract.js";
import { readResearchPromptSection } from "../server/src/v4/losslessPromptSections.js";
import { LOSSLESS_CONTEXT_FORMAT } from "../server/src/v4/losslessContextEncoding.js";
import { researchContextReadingHistory } from "../server/src/v4/researchContext.js";
import type { V4Artifact, V4ProviderRequest, V4Session } from "../server/src/v4/types.js";

// Read-only preflight with the actual pinned provider declaration, never a larger
// synthetic allowance. Output is an engineering receipt, not an author request.
async function audit() {
  const [sessionId, output] = process.argv.slice(2);
  assert.match(sessionId ?? "", /^v4-[a-zA-Z0-9-]+$/);
  const destination = path.resolve(output ?? "");
  assert.ok(destination.startsWith(path.resolve("output/qa") + path.sep) && destination.endsWith(".json"));
  const url = `http://127.0.0.1:8788/api/v4/sessions/${sessionId}`;
  const fetchSession = async (): Promise<V4Session> => {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    assert.equal(response.status, 200);
    return response.json() as Promise<V4Session>;
  };
  const before = await fetchSession();
  assert.equal(before.activeAttemptId, null);
  assert.ok(before.manualProvider);
  const provider = effectiveManualProvider(before)!;
  const request: V4ProviderRequest = {
    sessionId: before.id, stageId: before.stageId, attemptId: "read-only-unreserved-preflight", kind: "author",
    stageProtocolId: before.stageProtocolId, modelId: provider.modelId, manualProvider: provider,
    subject: subjectForSession(before), artifacts: before.artifacts, inputFingerprint: fingerprintForSession(before),
    contextReadingHistory: researchContextReadingHistory(before),
    requiredArtifactKinds: stageContract(before.stageId).requiredArtifactKinds, repairIssues: before.repairIssues,
    signal: new AbortController().signal,
  };
  const prepared = manualResearchProtocol.prepare!(request);
  assert.equal(prepared.protocolSha256, before.stageProtocolSha256);
  const decoded = readResearchPromptSection(prepared.prompt, "AUTHORITY_JSON_WITH_DECLARED_EVIDENCE_REPRESENTATIONS") as V4Artifact[];
  const selected = researchContextArtifacts(request).filter(item => item.author !== "user_seed");
  const byteReceipts: { artifactId: string; bytes: number; sha256: string; textExactlyEquivalent: boolean }[] = [];
  const sha = (raw: string | Buffer) => createHash("sha256").update(raw).digest("hex");
  function normalized(artifact: V4Artifact) {
    const copy = structuredClone(artifact);
    if (copy.kind !== "external_evidence") return copy;
    const visit = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      const value = node as Record<string, unknown>;
      if (typeof value.contentBase64 === "string") {
        const bytes = Buffer.from(value.contentBase64, "base64");
        const equivalent = typeof value.text === "string" && Buffer.from(value.text, "utf8").equals(bytes);
        byteReceipts.push({ artifactId: copy.id, bytes: bytes.length, sha256: sha(bytes), textExactlyEquivalent: equivalent });
        delete value.contentBase64;
        value.rawRepresentation = { sha256: sha(bytes), bytes: bytes.length,
          suppliedAs: equivalent ? "complete_byte_equivalent_utf8_text" : "raw_binary_omitted_not_read",
          notice: "Original bytes remain downloadable from the immutable accepted artifact. Extracted PDF text is not visual inspection." };
      }
      Object.values(value).forEach(visit);
    };
    visit(copy.content);
    return copy;
  }
  const expected = selected.map(normalized);
  assert.deepEqual(decoded, expected);
  assert.deepEqual(prepared.readArtifactIds, researchContextArtifacts(request).map(item => item.id));
  const currentSchema = stageContract(before.stageId);
  assert.ok(currentSchema.requiredArtifactKinds.length);
  const after = await fetchSession();
  assert.deepEqual(after, before);
  const report = {
    kind: "actual-pinned-context-read-only-preflight", observedAt: new Date().toISOString(), sessionId,
    revision: before.revision, stageId: before.stageId, totalRequests: before.totalRequests,
    priorPreparationReason: before.stages[before.stageId].reason, pinnedProvider: provider,
    originalProvider: before.manualProvider, capacityPolicyAdoption: before.capacityPolicyAdoption ?? null,
    inputCeilingBytes: provider.contextTokens - provider.maxOutputTokens - provider.safetyTokens,
    newCompletePromptBytes: prepared.inputBytes, promptSha256: prepared.promptSha256,
    protocolSha256Unchanged: prepared.protocolSha256, encodingFormat: LOSSLESS_CONTEXT_FORMAT,
    completeAuthorityWireRoundtripExact: true, fullSessionUnchanged: true, callReserved: false,
    artifactIdentities: selected.map(({ id, sha256, kind }) => ({ id, kind, sha256 })), byteReceipts,
    sourceReceipts: prepared.sourceReceipts,
  };
  await writeFile(destination, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ ...report, sourceReceipts: "preserved completely in receipt" }, null, 2));
}
void audit().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
