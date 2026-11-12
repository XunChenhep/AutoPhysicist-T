import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4ExecutionService } from "../src/v4/execution.js";
import { executionCanonical, executionHash, type V4ExecutionSource } from "../src/v4/programPackage.js";
import { V4ExecutionStore, type V4ExecutionJournal } from "../src/v4/executionStore.js";

// Fixed local arithmetic fixtures only; no scientific package or provider is run.
const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
const id = "v4-program-amendment-execution-fixture";
const source = (): V4ExecutionSource => ({ sessionId: id, stageId: "program_execution", inputFingerprint: executionHash("original-context"),
  packageArtifactId: "original-pdp", packageArtifactSha256: executionHash("original-pdp-content"), inputs: [], hardDeadlineAt: Date.now() + 60_000,
  programPackage: { files: [{ path: "main.py", content: "print(6 * 7)\n" }], entryPoint: "main.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] } });
function candidate(original: V4ExecutionSource, stageId: V4ExecutionSource["stageId"] = "computation_review"): V4ExecutionSource {
  const result = structuredClone(original);
  result.stageId = stageId; result.inputFingerprint = executionHash("candidate-context");
  result.packageArtifactId = "current-stage-candidate"; result.packageArtifactSha256 = executionHash("candidate-full-content");
  result.programAmendment = { basePackageArtifactId: original.packageArtifactId, basePackageArtifactSha256: original.packageArtifactSha256 };
  result.programPackage.files[0].content = "print(6 * 7 + 1)\n";
  return result;
}
async function fixture(t: TestContext, attempts = 2) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-program-amendment-")), original = source();
  let current = structuredClone(original);
  const options = { rootPath: root, pythonExecutable: python, limits: { attempts, timeoutMs: 5000, outputBytes: 1024 }, resolveSource: async () => structuredClone(current) };
  const services = [new V4ExecutionService(options)];
  t.after(async () => {
    services.forEach(service => service.dispose());
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^ap-v4-program-amendment-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { root, original, service: services[0], change: (next: V4ExecutionSource) => { current = structuredClone(next); },
    restart: () => { const service = new V4ExecutionService(options); services.push(service); return service; } };
}
async function run(service: V4ExecutionService, requestId: string) {
  const scope = await service.prepare(id);
  return service.execute(id, { requestId, scopeSha256: scope.scopeSha256, executionIntent: "task_start_or_continue" });
}

for (const stageId of ["program_execution", "computation_review"] as const) test(`amendment at ${stageId} uses the same journal, remaining allowance and actual stage`, async t => {
  const f = await fixture(t), first = await run(f.service, "original-run"), originalBytes = executionCanonical(first);
  const revised = candidate(f.original, stageId); f.change(revised);
  const second = await run(f.restart(), "candidate-run"), journal = await f.service.read(id);
  assert.equal(second.runId, "run-2"); assert.equal(second.scope.stageId, stageId); assert.equal(second.receipt?.stageId, stageId);
  assert.equal(second.receipt?.stdout.text, "43\r\n".replace(/\r/g, process.platform === "win32" ? "\r" : ""));
  assert.equal(journal?.attemptLimit, 2); assert.equal(journal?.attempts.length, 2);
  assert.equal(executionCanonical(journal!.attempts[0]), originalBytes); assert.equal(first.receipt?.stdout.text?.trim(), "42");
  assert.equal(second.scope.packageArtifactId, revised.packageArtifactId); assert.equal(second.scope.packageArtifactSha256, revised.packageArtifactSha256);
  assert.deepEqual(second.receipt?.programAmendment, revised.programAmendment); assert.deepEqual(second.scope.limits, first.scope.limits);
  assert.equal(second.scope.hardDeadlineAt, revised.hardDeadlineAt); assert.ok(second.deadlineAt <= revised.hardDeadlineAt!);
  assert.deepEqual(await run(f.restart(), "candidate-run"), second, "same request replays immutable receipt without consuming a new attempt");
  await assert.rejects(run(f.service, "third-run"), /budget exhausted/);
});

test("candidate cannot create a fresh journal or claim an unrelated original run", async t => {
  const f = await fixture(t); f.change(candidate(f.original));
  await assert.rejects(run(f.service, "no-original"), /remaining original execution allowance/); assert.equal(await f.service.read(id), null);
  f.change(f.original); await run(f.service, "original-run");
  const next = candidate(f.original); next.programAmendment!.basePackageArtifactSha256 = executionHash("wrong-base"); f.change(next);
  await assert.rejects(run(f.service, "wrong-base"), /remaining original execution allowance/);
  assert.equal((await f.service.read(id))?.attempts.length, 1);
});

test("orphan recovery remains unknown and cannot authorize amendment execution", async t => {
  const f = await fixture(t), scope = await f.service.prepare(id), at = Date.now();
  const journal: V4ExecutionJournal = { schemaVersion: "v4-execution-journal-v1", sessionId: id, revision: 0, attemptLimit: 2,
    attempts: [{ runId: "run-1", requestIdSha256: executionHash("orphan"), ownerId: "synthetic-orphan", ownerPid: process.pid,
      childPid: null, status: "reserved", scope, initiation: "task_start_or_continue", initiatedAt: at, startedAt: null,
      deadlineAt: Math.min(at + scope.limits.timeoutMs, scope.hardDeadlineAt!), receipt: null }] };
  await f.service.store.commit(id, -1, journal);
  assert.equal((await f.service.recover(id, { requestId: "explicit-recover" })).status, "interrupted_unknown");
  f.change(candidate(f.original));
  await assert.rejects(run(f.restart(), "candidate-after-unknown"), /remaining original execution allowance/);
  assert.equal((await f.service.read(id))?.attempts.length, 1);
});

test("once reserved, the single amendment cannot be bypassed with a new request or original package", async t => {
  const f = await fixture(t, 3); await run(f.service, "original-run"); f.change(candidate(f.original)); await run(f.service, "candidate-run");
  f.change(f.original);
  await assert.rejects(run(f.restart(), "back-to-original"), /single program amendment/);
  assert.equal((await f.service.read(id))?.attempts.length, 2);
});

test("expired current-stage ceiling prevents amendment reservation without renewing the journal", async t => {
  const f = await fixture(t); await run(f.service, "original-run"); const next = candidate(f.original); next.hardDeadlineAt = Date.now() - 1; f.change(next);
  await assert.rejects(run(f.service, "expired-candidate"), /deadline expired/);
  assert.equal((await f.service.read(id))?.attempts.length, 1);
});

test("historical receipts without stageId remain readable without automatic rewriting", async t => {
  const f = await fixture(t), first = await run(f.service, "original-run"), legacy = structuredClone(first);
  delete legacy.receipt!.stageId;
  const { receiptSha256: _discarded, ...body } = legacy.receipt!; void _discarded;
  legacy.receipt!.receiptSha256 = executionHash(executionCanonical(body));
  const root = path.join(f.root, "historical"), store = new V4ExecutionStore(root);
  await store.commit(id, -1, { schemaVersion: "v4-execution-journal-v1", sessionId: id, revision: 0, attemptLimit: 2, attempts: [legacy] });
  assert.deepEqual((await store.read(id))!.attempts[0], legacy); assert.equal((await store.read(id))!.attempts[0].receipt!.stageId, undefined);
});

test("journal rejects rehashed amendment records with wrong stage or unconfirmed original execution", async t => {
  const f = await fixture(t); await run(f.service, "original-run"); f.change(candidate(f.original)); await run(f.service, "candidate-run");
  const journal = (await f.service.read(id))!;
  for (const [index, mutate] of [
    (value: V4ExecutionJournal) => { value.attempts[1].receipt!.stageId = "program_execution"; },
    (value: V4ExecutionJournal) => { value.attempts[0].receipt!.processExitConfirmed = false; },
  ].entries()) {
    const forged = structuredClone(journal); forged.revision = 0; mutate(forged);
    for (const attempt of forged.attempts) {
      const { receiptSha256: _discarded, ...body } = attempt.receipt!; void _discarded;
      attempt.receipt!.receiptSha256 = executionHash(executionCanonical(body));
    }
    await assert.rejects(new V4ExecutionStore(path.join(f.root, `forged-${index}`)).commit(id, -1, forged), /receipt|confirmed original execution/);
  }
});
