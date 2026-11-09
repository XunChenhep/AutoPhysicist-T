import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createExecutionBridge, resolveExecutionSource } from "../src/v4/executionBridge.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { fingerprintForSession } from "../src/v4/contract.js";
import { PROGRAM_AMENDMENT_BINDING } from "../src/v4/programAmendmentPolicy.js";
import { programArtifactHash, matchingProgramAmendmentReceipt } from "../src/v4/programAmendmentBindings.js";
import { executionHash, type V4ProgramPackage } from "../src/v4/programPackage.js";
import { executionRuntimeBindingIssues } from "../src/v4/executionRuntimeBinding.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";

// Isolated bridge/scheduler fixtures: real bounded Python arithmetic, inert
// scientific artifacts, and a controller persistence stub. No API or research run.
const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
const artifact = (id: string, kind: string, stageId: string, content: Record<string, unknown>, author: V4Artifact["author"] = "externally_supplied"): V4Artifact =>
  ({ id, kind, stageId, content, author, sha256: programArtifactHash(content) });
async function fixture(t: TestContext, stageId: "program_execution" | "computation_review") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-amendment-bridge-"));
  const programPackage: V4ProgramPackage = { files: [{ path: "main.py", content: "print(6 * 7)\n" }], entryPoint: "main.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] };
  const original = artifact("original-pdp", "program_data_preparation", "program_data_preparation", { summary: "Synthetic arithmetic fixture", programPackage });
  const current = { id: "v4-amendment-bridge-fixture", mode: "simulation", stageProtocolId: "manual-research-v1", manualProvider: { modelId: "fixture-only" },
    programAmendmentPolicy: { ...PROGRAM_AMENDMENT_BINDING }, stageId: "program_execution", status: "ready", deadlineAt: Date.now() + 60_000,
    limits: { stageMs: 30_000 }, activeAttemptId: null, activeCommandKey: null, terminal: null, revision: 0,
    stages: { program_execution: { startedAt: Date.now(), status: "pending" }, computation_review: { startedAt: Date.now(), status: "pending" },
      program_data_preparation: { status: "accepted", acceptedArtifactIds: [original.id] } },
    artifacts: [artifact("seed", "source", "source", { fixture: true }, "user_seed"), original] } as unknown as V4Session;
  let rejectAdmission = false;
  const controller = { read: async () => structuredClone(current), settleProgramAmendmentExecutionBudget: async () => structuredClone(current),
    appendEvidence: async (_id: string, input: { requestId: string; inputFingerprint: string; content: Record<string, unknown> }) => {
    if (rejectAdmission) throw new Error("synthetic disk admission interruption");
    assert.equal(input.inputFingerprint, fingerprintForSession(current));
    const content = { schemaVersion: "v4-external-evidence-v1", admission: "engine_observed", sourceInputFingerprint: input.inputFingerprint, record: structuredClone(input.content) };
    current.artifacts.push(artifact(`external:${executionHash(JSON.stringify(input.requestId))}`, "external_evidence", current.stageId, content, "local_mechanical")); current.revision++;
    return structuredClone(current);
  } };
  const bridge = createExecutionBridge(controller, { rootPath: root, pythonExecutable: python, limits: { timeoutMs: 5000 } });
  await bridge.runForTask(current.id, { requestId: "original-run" });
  current.stageId = stageId;
  const initial = artifact(`${stageId}:program_amendment_initial_assessment`, "program_amendment_initial_assessment", stageId,
    { originalArtifactId: original.id, originalSha256: original.sha256, assessment: { syntheticAdverseResult: true } });
  const revised = structuredClone(original.content); (revised.programPackage as V4ProgramPackage).files[0].content = "print(6 * 7 + 1)\n";
  const candidate = artifact(`${stageId}:program_amendment_candidate`, "program_amendment_candidate", stageId,
    { originalArtifactId: original.id, originalSha256: original.sha256, assessmentArtifactId: initial.id, assessmentSha256: initial.sha256,
      unchangedTargetAndStandards: true, changes: [{ syntheticOnly: true }], content: revised });
  current.artifacts.push(initial, candidate);
  t.after(async () => { bridge.dispose(); assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^ap-v4-amendment-bridge-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); });
  return { bridge, controller, original, candidate, read: () => structuredClone(current), change: (update: (s: V4Session) => void) => { update(current); },
    rejectAdmission: (reject: boolean) => { rejectAdmission = reject; } };
}

for (const stageId of ["program_execution", "computation_review"] as const) test(`workspace executes the new ${stageId} candidate despite an admitted old receipt`, async t => {
  const f = await fixture(t, stageId), before = f.read(), scope = await f.bridge.prepare(before.id);
  assert.equal(scope.stageId, stageId); assert.equal(scope.packageArtifactId, f.candidate.id);
  const runtime = new V4OriginalWorkspaceRuntime({ controller: f.controller, execution: f.bridge } as never);
  const execute = (runtime as unknown as { executeCurrentPackage(session: V4Session, signal: AbortSignal): Promise<V4Session> }).executeCurrentPackage.bind(runtime);
  t.after(() => runtime.dispose());
  const after = await execute(before, new AbortController().signal), observed = matchingProgramAmendmentReceipt(after, f.candidate)!;
  assert.equal(after.stageId, stageId); assert.equal(observed.stageId, stageId); assert.equal((observed.content.record as { stageId: string }).stageId, stageId);
  const journal = (await f.bridge.read(before.id))!; assert.equal(journal.attempts.length, 2); assert.equal(journal.attemptLimit, 2);
  assert.equal(journal.attempts[1].receipt!.stdout.text!.trim(), "43"); assert.equal(journal.attempts[0].receipt!.stdout.text!.trim(), "42");
  assert.deepEqual(after.artifacts.slice(0, before.artifacts.length), before.artifacts);
  assert.deepEqual(executionRuntimeBindingIssues(after.artifacts, observed.content.record as Record<string, unknown>, after.artifacts.map(item => item.id)), []);
  assert.deepEqual(await execute(after, new AbortController().signal), after, "an admitted candidate receipt never reruns code");
  assert.equal((await f.bridge.read(before.id))!.attempts.length, 2);
});

test("sealed candidate receipt recovers by exact admission and cannot leak into another stage", async t => {
  const f = await fixture(t, "computation_review"), before = f.read(); f.rejectAdmission(true);
  await assert.rejects(f.bridge.runForTask(before.id, { requestId: "candidate-run" }), /disk admission interruption/);
  const receipt = (await f.bridge.read(before.id))!.attempts[1].receipt!; assert.equal(receipt.processExitConfirmed, true);
  f.rejectAdmission(false); f.change(s => { s.stageId = "evidence_synthesis"; });
  await assert.rejects(f.bridge.admit(before.id, { runId: "run-2" }), /superseded research inputs/);
  f.change(s => { s.stageId = "computation_review"; });
  const recovered = await f.bridge.admit(before.id, { runId: "run-2" });
  assert.equal(recovered.attempt.receipt!.receiptSha256, receipt.receiptSha256); assert.equal(recovered.session.stageId, "computation_review");
  assert.equal((await f.bridge.read(before.id))!.attempts.length, 2);
});

test("candidate receipt cannot reuse original bytes, omit provenance or claim a different stage", async t => {
  const f = await fixture(t, "computation_review"), result = await f.bridge.runForTask(f.read().id, { requestId: "candidate-run" });
  const receipt = result.attempt.receipt!, artifacts = result.session.artifacts;
  for (const mutate of [
    (r: Record<string, unknown>) => { r.packageSha256 = (f.original.content.programPackage as V4ProgramPackage).files[0].content; },
    (r: Record<string, unknown>) => { r.codeFiles = (f.original.content.programPackage as V4ProgramPackage).files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: executionHash(file.content) })); },
    (r: Record<string, unknown>) => { delete r.programAmendment; },
    (r: Record<string, unknown>) => { r.stageId = "program_execution"; },
    (r: Record<string, unknown>) => { r.runtimeAmendment = { artifactId: "old-runtime-change", artifactSha256: executionHash("old") }; },
  ]) {
    const invalid = structuredClone(receipt) as unknown as Record<string, unknown>; mutate(invalid);
    assert.ok(executionRuntimeBindingIssues(artifacts, invalid).length);
  }
  assert.match(executionRuntimeBindingIssues(artifacts, receipt as unknown as Record<string, unknown>, [f.candidate.id]).join(" "), /complete original package/);
});

test("Computation Review cannot run an original package without an active candidate", async t => {
  const f = await fixture(t, "computation_review"); f.change(s => { s.artifacts = s.artifacts.filter(a => a.id !== f.candidate.id); });
  assert.throws(() => resolveExecutionSource(f.read()), /explicit current-stage amendment candidate/);
  assert.equal((await f.bridge.read(f.read().id))!.attempts.length, 1);
});
