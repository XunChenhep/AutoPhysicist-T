import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { effectiveManualProvider, fingerprintForSession, subjectForSession, stageContract, validateV4Result } from "../server/src/v4/contract.js";
import { manualResearchProtocol } from "../server/src/v4/manualResearchProtocol.js";
import type { V4ProviderRequest, V4Session } from "../server/src/v4/types.js";

// Read-only operator QA. This does not prove scientific correctness, prepare a
// replacement request, rewrite a response, submit anything, or mark artifacts read.
async function checkResponse() {
const root = path.resolve(process.argv[2] ?? "");
const prefix = process.argv[3] ?? "";
if (!root.startsWith(path.resolve("output/research-validation") + path.sep)
  || !/^[a-z_]+-[a-f0-9-]{36}$/.test(prefix)) throw new Error("Expected an explicit validation run and saved attempt prefix.");
const sha = (raw: string) => createHash("sha256").update(raw, "utf8").digest("hex");
const get = async (suffix: string) => readFile(path.join(root, `${prefix}.${suffix}`), "utf8");
const saved = JSON.parse(await get("request.json"));
const raw = await get("response.json");
const submissionRaw = await get("submission.json");
const submission = JSON.parse(submissionRaw);
const binding = JSON.parse(await readFile(path.join(root, "session-binding.json"), "utf8"));
assert.equal(saved.sessionId, binding.sessionId);
assert.match(saved.sessionId, /^v4-[a-zA-Z0-9-]+$/);
const response = await fetch(`http://127.0.0.1:8788/api/v4/sessions/${saved.sessionId}`, { signal: AbortSignal.timeout(15000) });
assert.equal(response.status, 200);
const session = await response.json() as V4Session;
assert.equal(session.activeAttemptId, saved.attemptId);
assert.equal(session.stageId, saved.stageId);
assert.equal(fingerprintForSession(session), saved.inputFingerprint);
const attempt = session.attempts.find(item => item.id === saved.attemptId);
assert.ok(attempt);
assert.equal(attempt.status, "waiting_manual");
assert.deepEqual(saved.preparedInput, attempt.preparedInput);
assert.equal(saved.inputFingerprint, attempt.inputFingerprint);
assert.equal(saved.requestDeadlineAt, attempt.deadlineAt);
assert.equal(saved.preparedInput.prompt, await get("prompt.txt"));
assert.equal(sha(saved.preparedInput.prompt), saved.promptSha256);
assert.equal(saved.preparedInput.promptSha256, saved.promptSha256);
assert.equal(saved.preparedInput.inputBytes, Buffer.byteLength(saved.preparedInput.prompt, "utf8"));
assert.deepEqual(saved.manualProvider, effectiveManualProvider(session));
for (const field of ["attemptId", "inputFingerprint", "promptSha256"]) assert.equal(submission[field], saved[field]);
assert.equal(submission.response, raw);
const request: V4ProviderRequest = {
  stageProtocolId: session.stageProtocolId, sessionId: session.id, attemptId: saved.attemptId,
  stageId: session.stageId, kind: attempt.kind, modelId: saved.manualProvider.modelId,
  inputFingerprint: saved.inputFingerprint, subject: subjectForSession(session), artifacts: session.artifacts,
  requiredArtifactKinds: stageContract(session.stageId).requiredArtifactKinds, repairIssues: session.repairIssues,
  signal: new AbortController().signal, preparedInput: saved.preparedInput, manualProvider: effectiveManualProvider(session),
};
const result = validateV4Result(raw, request);
const issues = manualResearchProtocol.validate?.(result, request) ?? [];
assert.deepEqual(issues, []);
console.log(JSON.stringify({ validation: "mechanical_only_no_mutation", sessionId: session.id, revision: session.revision,
  stageId: saved.stageId, attemptId: saved.attemptId, responseBytes: Buffer.byteLength(raw), responseSha256: sha(raw),
  submissionSha256: sha(submissionRaw), disposition: result.disposition, issues,
  suppliedReadManifest: saved.preparedInput.readArtifactIds, authoredReadManifest: result.decision.readArtifactIds,
}, null, 2));
}

void checkResponse().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
