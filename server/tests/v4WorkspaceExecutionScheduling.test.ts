/** Offline wiring fixtures only: no Python, real API or scientific results. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4AutomaticDriver } from "../src/v4/automaticDriver.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4WorkspaceMetadataStore } from "../src/v4/workspaceMetadata.js";
import { V4OriginalWorkspaceRuntime } from "../src/v4/originalWorkspaceRuntime.js";
import { createOriginalWorkspaceRouter } from "../src/v4/originalWorkspaceRoutes.js";
import { fingerprintForSession, V4_STAGE_IDS } from "../src/v4/contract.js";
import { mockStageSuccess } from "../src/v4/mockProvider.js";
import { MANUAL_RESEARCH_LIMITS } from "../src/v4/manualResearchPolicy.js";
import { executionCanonical, type V4ProgramPackage } from "../src/v4/programPackage.js";
import type { ModelConfig } from "../src/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";
import type { V4ExecutionJournal, V4ExecutionScope } from "../src/v4/executionStore.js";
import { remainingReadingBudgetInstructions, workspaceRetrievalBudget, workspaceRetrievalBudgetFields, workspaceRetrievalBudgetInstructions } from "../src/v4/workspaceRetrievalBudget.js";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const artifactCanonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(artifactCanonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${artifactCanonical(child)}`).join(",")}}`
    : JSON.stringify(value) ?? "null";
const model: ModelConfig = { id: "execution-scheduling-fixture", label: "Offline fixture", model: "fixture-only", provider: "openai-compatible", baseUrl: "https://never-network.invalid/v1" };
const protocol: V4StageProtocol = {
  id: "manual-research-v1", definitionSha256: "a".repeat(64), stageIds: V4_STAGE_IDS,
  prepare(request) {
    assert(request.artifacts.some(artifact => (artifact.content.record as Record<string, unknown> | undefined)?.schemaVersion === "v4-execution-receipt-v1"),
      "A real controller reservation must follow the fixture's sealed receipt admission");
    // Scheduling stubs must preserve the same operational prepared-input facts
    // as the real protocol; they never grant a retrieval or scientific pass.
    const prompt = [...workspaceRetrievalBudgetInstructions(request), ...remainingReadingBudgetInstructions(request),
      JSON.stringify({ syntheticTestOnly: true, inputFingerprint: request.inputFingerprint, completeArtifactIds: request.artifacts.map(item => item.id) })].join("\n\n");
    return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt), inputBytes: Buffer.byteLength(prompt),
      ...workspaceRetrievalBudgetFields(request),
      inputTokenUpperBound: Buffer.byteLength(prompt), ...fixedManualProvider(request.modelId), estimateKind: "utf8_byte_upper_bound",
      readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [], responseTemplate: mockStageSuccess(request) as unknown as Record<string, unknown> };
  }, validate: () => [],
};
async function fixture(t: TestContext, prior: "none" | "sealed" | "orphan" | "failed" = "none", configuredInitially = true) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-workspace-execution-scheduling-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", complete: async () => { throw new Error("Legacy provider forbidden."); } } });
  const created = await controller.create({ seed: { syntheticOnly: true }, stageProtocolId: protocol.id, manualProvider: fixedManualProvider(model.id), limits: MANUAL_RESEARCH_LIMITS });
  const ready = structuredClone(created); ready.revision++; ready.stageId = "program_execution"; ready.status = "paused";
  const programPackage: V4ProgramPackage = { files: [{ path: "main.py", content: "# Synthetic scheduling fixture; never executed.\n" }],
    entryPoint: "main.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] };
  const packageContent = { syntheticOnly: true, programPackage };
  const packageArtifactSha256 = hash(artifactCanonical(packageContent));
  ready.artifacts.push({ id: "fixture-package", kind: "program_data_preparation", stageId: "program_data_preparation", author: "externally_supplied", sha256: packageArtifactSha256,
    content: packageContent });
  ready.stages.program_data_preparation.status = "accepted"; ready.stages.program_data_preparation.acceptedArtifactIds = ["fixture-package"];
  await store.commit(ready.id, created.revision, ready);
  const projects = new V4WorkspaceProjects(path.join(root, "projects")), metadata = new V4WorkspaceMetadataStore({ rootPath: path.join(root, "metadata") });
  const project = await projects.create(path.join(root, "workspace"), ready.id);
  await projects.update(ready.id, project.revision, next => { next.selectedModelId = model.id; if (prior === "failed") next.error = "Previous mechanical execution fault"; });
  let calls = 0, runs = 0, admissions = 0, recoveries = 0, interrupts = 0, discoveries = 0, configurations = 0, configured = configuredInitially;
  let blockRun: (() => Promise<void>) | undefined;
  const order: string[] = [];
  const record = { schemaVersion: "v4-execution-receipt-v1", syntheticTestOnly: true, sessionId: ready.id, runId: "run-1",
    status: prior === "failed" ? "output_limit" : "completed", processStarted: true, processExitConfirmed: true,
    receiptSha256: hash("synthetic first sealed receipt"), packageArtifactId: "fixture-package", packageArtifactSha256,
    packageSha256: hash(executionCanonical(programPackage)), inputFingerprint: fingerprintForSession(ready),
    codeFiles: programPackage.files.map(file => ({ relativePath: file.path, bytes: Buffer.byteLength(file.content), sha256: hash(file.content) })) };
  const scope = { schemaVersion: "v4-execution-scope-v1", sessionId: ready.id, stageId: "program_execution", inputFingerprint: record.inputFingerprint,
    packageArtifactId: record.packageArtifactId, packageArtifactSha256, packageSha256: record.packageSha256, codeFiles: record.codeFiles, inputs: [], outputContracts: [],
    interpreter: { executable: path.join(root, "existing-python.exe"), sha256: hash("synthetic interpreter") },
    workspace: { sessionRoot: path.join(root, "execution", ready.id), runDirectoryLayout: "run-N/work" },
    command: { entryPoint: "main.py", arguments: [], argv: ["fixture-not-executed"], wrapperSha256: hash("wrapper"), shell: false },
    environment: { inheritedNames: [], values: {}, localDirectories: [], installDependencies: false },
    limits: { attempts: 2, timeoutMs: 1800000, stdoutBytes: 256, stderrBytes: 256, outputBytes: 1024, outputFiles: 8 },
    hardDeadlineAt: ready.deadlineAt, isolation: "host_execution_not_sandboxed", enforcement: { outputMonitoring: "periodic_not_filesystem_quota" },
    scopeSha256: hash("synthetic first scope") } as unknown as V4ExecutionScope;
  let scopeMutation: ((value: V4ExecutionScope) => void) | undefined;
  let journal = prior === "none" ? null : { schemaVersion: "v4-execution-journal-v1", sessionId: ready.id, revision: 1, attemptLimit: 2,
    attempts: [{ runId: "run-1", requestIdSha256: hash("first execution"), scope, status: prior === "orphan" ? "running" : record.status,
      receipt: prior === "orphan" ? null : record }] } as unknown as V4ExecutionJournal;
  const driver = new V4AutomaticDriver({ rootPath: path.join(root, "transport"), controller, readModels: async () => [model], resolveModel: async () => model,
    fetch: (async () => { calls++; order.push("api"); const s = (await controller.read(ready.id))!;
      const answer = s.attempts.find(attempt => attempt.id === s.activeAttemptId)!.preparedInput!.responseTemplate;
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] }), { status: 200 }); }) as typeof fetch });
  const admit = async (runId = journal!.attempts.at(-1)!.runId) => {
    const s = (await controller.read(ready.id))!;
    const attempt = journal!.attempts.find(item => item.runId === runId)!;
    const receipt = attempt.receipt!;
    const requestId = `synthetic-sealed-receipt:${runId}`, evidenceArtifactId = `external:${hash(JSON.stringify(requestId))}`;
    if (s.artifacts.some(artifact => artifact.id === evidenceArtifactId)) return { session: s, attempt, evidenceArtifactId };
    assert.equal(fingerprintForSession(s), receipt.inputFingerprint, "Recovery must admit sealed bytes before adding optional new context");
    admissions++; order.push("admit");
    const session = await controller.appendEvidence(ready.id, { requestId, inputFingerprint: receipt.inputFingerprint, content: receipt as unknown as Record<string, unknown> }, true);
    return { session, attempt, evidenceArtifactId };
  };
  const execution = {
    read: async () => structuredClone(journal), snapshot: async () => {
      const latest = journal?.attempts.at(-1); return latest ? { sessionId: ready.id, revision: journal!.revision, runId: latest.runId,
        status: latest.status, startedAt: latest.startedAt, deadlineAt: latest.deadlineAt, timeoutMs: latest.scope.limits.timeoutMs } : null;
    },
    prepare: async () => { const next = structuredClone(scope); next.inputFingerprint = fingerprintForSession((await controller.read(ready.id))!);
      scopeMutation?.(next); next.scopeSha256 = hash(executionCanonical({ ...next, scopeSha256: undefined })); return next; },
    interrupt: async () => { interrupts++; order.push("interrupt"); return null; },
    configuration: async () => ({ configured, revision: 0 }),
    configure: async () => { configurations++; configured = true; },
    runForTask: async (_id: string, input: { requestId: string }) => {
      assert.deepEqual(Object.keys(input), ["requestId"], "No separate human approval is manufactured");
      runs++; order.push("run");
      const currentScope = await execution.prepare(), runId = `run-${(journal?.attempts.length ?? 0) + 1}`;
      journal ??= { schemaVersion: "v4-execution-journal-v1", sessionId: ready.id, revision: 0, attemptLimit: 2, attempts: [] };
      journal.revision++;
      journal.attempts.push({ runId, scope: currentScope, requestIdSha256: hash(input.requestId), status: "running", receipt: null,
        initiation: "task_start_or_continue", initiatedAt: Date.now(), startedAt: Date.now(), deadlineAt: Date.now() + currentScope.limits.timeoutMs } as never);
      await blockRun?.();
      const attempt = journal.attempts.at(-1)!; attempt.status = "completed";
      attempt.receipt = { ...record, runId, status: "completed", inputFingerprint: currentScope.inputFingerprint,
        receiptSha256: hash(`synthetic sealed receipt ${runId}`) } as never;
      journal.revision++;
      return admit(runId);
    },
    admit: async (_id?: string, input?: { runId: string }) => admit(input?.runId),
    recover: async () => { recoveries++; journal!.attempts[0].status = "interrupted_unknown"; return journal!.attempts[0]; },
  };
  const runtime = new V4OriginalWorkspaceRuntime({ projects, controller, driver, metadata, readModels: async () => [model], workspacePath: async () => path.join(root, "workspace"),
    existingPython: async workspace => { assert.equal(workspace, path.join(root, "workspace")); discoveries++; return path.join(root, "existing-python.exe"); }, execution: execution as never });
  t.after(async () => {
    runtime.dispose(); await runtime.settle(ready.id); controller.dispose();
    assert.equal(path.dirname(root), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^v4-workspace-execution-scheduling-/);
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  });
  const act = async (input: Record<string, unknown> = {}) => {
    const session = (await controller.read(ready.id))!;
    return runtime.action(ready.id, { expectedRevision: session.revision, modelId: model.id, action: "turn", content: "continue", ...input });
  };
  return { root, ready, runtime, controller, driver, execution, act, order, store, setRunGate: (fn: () => Promise<void>) => { blockRun = fn; },
    retry: () => ({ runId: "run-1", receiptSha256: record.receiptSha256, expectedExecutionRevision: 1 }),
    changeJournal: (change: (value: V4ExecutionJournal) => void) => { assert(journal); change(journal); },
    changeScope: (change: (value: V4ExecutionScope) => void) => { scopeMutation = change; },
    counts: () => ({ calls, runs, admissions, recoveries, interrupts, discoveries, configurations }) };
}

test("intentional Continue executes once, admits the sealed receipt, then reserves exactly one Program Execution API request", async t => {
  const f = await fixture(t); await f.act(); await f.runtime.settle(f.ready.id);
  const view = await f.runtime.read(f.ready.id);
  assert.equal(view.runtime.error, null); assert.equal(view.session!.stageId, "computation_review", JSON.stringify(view.session!.forwardCompletion));
  assert.deepEqual(f.order, ["run", "admit", "api"]); assert.equal(f.counts().runs, 1);
  assert.equal(view.session!.totalRequests, 1); assert.equal(view.session!.stages.program_execution.requests, 1);
  assert.deepEqual(view.session!.attempts[0].workspaceRetrievalBudget, workspaceRetrievalBudget(0));
  assert.deepEqual(view.session!.attempts[0].preparedInput!.workspaceRetrievalBudget, workspaceRetrievalBudget(0));
  await f.runtime.read(f.ready.id); await f.runtime.list(); assert.equal(f.counts().calls, 1); assert.equal(f.counts().runs, 1);
});

test("existing sealed execution survives restart-style Continue by receipt admission only, never a second process", async t => {
  const f = await fixture(t, "sealed"); await f.act(); await f.runtime.settle(f.ready.id);
  assert.equal((await f.runtime.read(f.ready.id)).runtime.error, null);
  assert.deepEqual(f.order, ["admit", "api"]); assert.equal(f.counts().runs, 0);
});

test("an already admitted receipt advances through the ordinary API without recovering, reconfiguring or rerunning", async t => {
  const f = await fixture(t, "sealed"); await f.execution.admit();
  await f.act(); await f.runtime.settle(f.ready.id);
  assert.equal((await f.runtime.read(f.ready.id)).runtime.error, null);
  assert.equal(f.counts().admissions, 1); assert.equal(f.counts().runs, 0); assert.equal(f.counts().recoveries, 0);
  assert.equal(f.counts().calls, 1); assert.equal(f.counts().configurations, 0);
});

test("explicit same-stage retry uses the original busy/timer job, preserves the failed attempt, and then makes one API call", async t => {
  const f = await fixture(t, "failed"), before = await f.execution.read();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  f.setRunGate(async () => { entered(); await gate; });
  await f.act({ action: "turn", content: "Retry after the diagnosed mechanical fault.", executionRetry: f.retry() });
  await started;
  const live = await f.runtime.read(f.ready.id);
  assert.equal(live.runtime.busy, true); assert.equal(live.runtime.autoResearchEnabled, false); assert.equal(live.runtime.error, null);
  assert.equal(live.runtime.execution?.runId, "run-2"); assert.equal(live.runtime.execution?.status, "running");
  assert.ok(live.runtime.execution!.deadlineAt! > live.runtime.execution!.startedAt!);
  assert.equal(live.session!.stageId, "program_execution"); assert.equal(live.session!.totalRequests, 0);
  assert.equal(f.counts().admissions, 1); assert.equal(f.counts().runs, 1); assert.equal(f.counts().calls, 0);
  await assert.rejects(f.act({ executionRetry: f.retry() }), /active operation/);
  release(); await f.runtime.settle(f.ready.id);
  const completed = await f.runtime.read(f.ready.id), journal = (await f.execution.read())!;
  assert.equal(completed.runtime.busy, false); assert.equal(completed.runtime.error, null);
  assert.equal(completed.session!.stageId, "computation_review", JSON.stringify(completed.session!.forwardCompletion)); assert.equal(completed.session!.totalRequests, 1);
  assert.deepEqual(f.order, ["admit", "run", "admit", "api"]);
  assert.equal(journal.attemptLimit, 2); assert.equal(journal.attempts.length, 2); assert.deepEqual(journal.attempts[0], before!.attempts[0]);
  assert.equal(journal.attempts[1].approvedAt, undefined); assert.equal(journal.attempts[1].initiation, "task_start_or_continue");
  await assert.rejects(f.act({ executionRetry: f.retry() }), /idle Program Execution/);
  assert.equal(f.counts().runs, 1);
});

test("ordinary Continue after a failed receipt never requests another execution attempt", async t => {
  const f = await fixture(t, "failed"); await f.act(); await f.runtime.settle(f.ready.id);
  assert.equal(f.counts().runs, 0); assert.equal(f.counts().admissions, 1); assert.equal(f.counts().calls, 1);
  assert.equal((await f.execution.read())!.attempts.length, 1);
});

test("retry input is bounded, only explicit Start/Continue, and rejects stale research/execution checkpoints before work", async t => {
  const f = await fixture(t, "failed"), before = await f.execution.read();
  for (const executionRetry of [null, {}, { ...f.retry(), expectedExecutionRevision: "1" }, { ...f.retry(), extra: true },
    { ...f.retry(), runId: "../run-1" }, { ...f.retry(), receiptSha256: "bad" }, { ...f.retry(), expectedExecutionRevision: -1 }])
    await assert.rejects(f.act({ executionRetry }), /exact failed run/);
  for (const action of ["auto", "model", "external-data", "pause", "stop"])
    await assert.rejects(f.act({ action, enabled: true, executionRetry: f.retry() }), /only through explicit task/);
  await assert.rejects(f.act({ content: "pause", executionRetry: f.retry() }), /only through explicit task/);
  await assert.rejects(f.act({ expectedRevision: 0, executionRetry: f.retry() }), /checkpoint changed/);
  for (const executionRetry of [{ ...f.retry(), expectedExecutionRevision: 0 }, { ...f.retry(), receiptSha256: "0".repeat(64) }, { ...f.retry(), runId: "run-2" }])
    await assert.rejects(f.act({ executionRetry }), /exact latest sealed failed execution/);
  assert.deepEqual(await f.execution.read(), before);
  assert.deepEqual(f.counts(), { calls: 0, runs: 0, admissions: 0, recoveries: 0, interrupts: 0, discoveries: 0, configurations: 0 });
});

test("retry rejects completed, unsealed, unconfirmed, cancelled, uncertain and exhausted execution records", async t => {
  for (const kind of ["completed", "unsealed", "unconfirmed", "cancelled", "interrupted_unknown", "exhausted"] as const) {
    const f = await fixture(t, "failed");
    f.changeJournal(journal => {
      const attempt = journal.attempts[0];
      if (kind === "unsealed") attempt.receipt = null;
      else if (kind === "unconfirmed") attempt.receipt!.processExitConfirmed = false;
      else if (kind === "exhausted") journal.attemptLimit = 1;
      else { attempt.status = kind; attempt.receipt!.status = kind; }
    });
    await assert.rejects(f.act({ executionRetry: f.retry() }), /exact latest sealed failed execution|budget exhausted/, kind);
    assert.equal(f.counts().runs, 0); assert.equal(f.counts().admissions, 0); assert.equal(f.counts().calls, 0);
  }
});

test("retry rejects changes to every prior execution plan boundary without admitting or running", async t => {
  const f = await fixture(t, "failed");
  const changes: Array<(scope: V4ExecutionScope) => void> = [
    scope => { scope.codeFiles[0].sha256 = hash("changed code"); },
    scope => { scope.packageSha256 = hash("different package"); },
    scope => { scope.inputs.push({ evidenceArtifactId: "new", selector: "/contentBase64", relativePath: "new.txt", sha256: hash("input"), bytes: 5 }); },
    scope => { scope.command.argv.push("changed"); }, scope => { scope.interpreter.sha256 = hash("different interpreter"); },
    scope => { scope.workspace.sessionRoot += "-other"; }, scope => { scope.environment.values.EXTRA = "changed"; },
    scope => { scope.limits.timeoutMs++; }, scope => { scope.hardDeadlineAt!++; }, scope => { delete scope.hardDeadlineAt; },
    scope => { scope.runtimeAmendment = { artifactId: "new", artifactSha256: hash("changed amendment") }; },
    scope => { scope.outputContracts.push({ id: "new", relativePath: "new.txt", kind: "text", claimIds: [] }); },
  ];
  for (const change of changes) { f.changeScope(change); await assert.rejects(f.act({ executionRetry: f.retry() }), /cannot change the prior/); }
  assert.equal(f.counts().admissions, 0); assert.equal(f.counts().runs, 0); assert.equal(f.counts().calls, 0);
});

test("retry preserves a newly stricter outer stage deadline without changing the fixed execution allowance", async t => {
  const f = await fixture(t, "failed"), first = structuredClone((await f.execution.read())!.attempts[0]);
  f.changeScope(scope => { scope.hardDeadlineAt! -= 1000; });
  await f.act({ executionRetry: f.retry() }); await f.runtime.settle(f.ready.id);
  const journal = (await f.execution.read())!;
  assert.equal((await f.runtime.read(f.ready.id)).runtime.error, null);
  assert.equal(journal.attempts.length, 2); assert.deepEqual(journal.attempts[0], first);
  assert.equal(journal.attempts[1].scope.hardDeadlineAt, first.scope.hardDeadlineAt! - 1000);
  assert.deepEqual(journal.attempts[1].scope.limits, first.scope.limits);
  assert.equal(f.counts().runs, 1); assert.equal(f.counts().calls, 1);
});

test("retry cannot run while a Program Execution author request is already active", async t => {
  const f = await fixture(t, "failed"); await f.execution.admit();
  const active = await f.controller.command(f.ready.id, { requestId: "already-pending-author", action: "continue" });
  assert(active.activeAttemptId);
  await assert.rejects(f.act({ executionRetry: f.retry() }), /idle Program Execution/);
  assert.equal(f.counts().runs, 0); assert.equal(f.counts().calls, 0);
  assert.equal((await f.controller.read(f.ready.id))!.activeAttemptId, active.activeAttemptId);
});

test("a reserved retry identity cannot authorize a third run even if a caller supplies a fresh checkpoint", async t => {
  const f = await fixture(t, "failed"), retry = f.retry();
  const requestId = `workspace-retry:${hash(JSON.stringify([f.ready.id, retry.runId, retry.receiptSha256]))}`;
  f.changeJournal(journal => { journal.attempts.push({ ...structuredClone(journal.attempts[0]), runId: "run-2", requestIdSha256: hash(requestId) }); journal.revision++; });
  await assert.rejects(f.act({ executionRetry: { ...retry, expectedExecutionRevision: 2 } }), /already reserved/);
  assert.equal(f.counts().runs, 0); assert.equal((await f.execution.read())!.attempts.length, 2);
});

test("Pause during an explicit retry interrupts the same workspace job without a following scientific call", async t => {
  const f = await fixture(t, "failed"); await f.execution.admit();
  const first = structuredClone((await f.execution.read())!.attempts[0]);
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  f.setRunGate(async () => { entered(); await gate; });
  await f.act({ action: "resume", executionRetry: f.retry() }); await started;
  assert.equal((await f.runtime.read(f.ready.id)).runtime.busy, true);
  await f.act({ action: "pause" }); release(); await f.runtime.settle(f.ready.id);
  const after = await f.runtime.read(f.ready.id);
  assert.equal(after.runtime.busy, false); assert.equal(after.session!.status, "paused");
  assert.ok(f.counts().interrupts >= 1); assert.equal(f.counts().calls, 0); assert.equal(f.counts().runs, 1);
  assert.deepEqual((await f.execution.read())!.attempts[0], first);
});

test("a changed execution journal after failed-receipt admission blocks the job before retry dispatch", async t => {
  const f = await fixture(t, "failed"), admit = f.execution.admit;
  t.mock.method(f.execution, "admit", async (...args: Parameters<typeof admit>) => {
    const result = await admit(...args); f.changeJournal(journal => { journal.revision++; }); return result;
  });
  await f.act({ executionRetry: f.retry() }); await f.runtime.settle(f.ready.id);
  assert.match((await f.runtime.read(f.ready.id)).runtime.error!, /exact latest sealed failed execution/);
  assert.equal(f.counts().runs, 0); assert.equal(f.counts().calls, 0);
});

test("an orphan is recovered only on intentional Continue and remains stopped without a fabricated receipt or automatic rerun", async t => {
  const f = await fixture(t, "orphan"); await f.runtime.read(f.ready.id);
  assert.equal(f.counts().recoveries, 0); await f.act(); await f.runtime.settle(f.ready.id);
  const view = await f.runtime.read(f.ready.id);
  assert.match(view.runtime.error!, /no sealed observed receipt/); assert.equal(view.session!.totalRequests, 0);
  assert.equal(f.counts().recoveries, 1); assert.equal(f.counts().runs, 0); assert.equal(f.counts().calls, 0);
  await f.act(); await f.runtime.settle(f.ready.id);
  assert.equal(f.counts().runs, 0); assert.equal(f.counts().calls, 0);
});

test("Workspace existing interpreter configuration is reused or detected only at intentional execution, never during reads", async t => {
  const f = await fixture(t, "none", false); await f.runtime.read(f.ready.id); await f.runtime.list();
  assert.equal(f.counts().discoveries, 0); assert.equal(f.counts().configurations, 0);
  await f.act(); await f.runtime.settle(f.ready.id);
  assert.equal((await f.runtime.read(f.ready.id)).runtime.error, null);
  assert.equal(f.counts().discoveries, 1); assert.equal(f.counts().configurations, 1); assert.equal(f.counts().runs, 1);
});

test("duplicate Continue is rejected while execution is active and Pause cancels it without a following API call", async t => {
  const f = await fixture(t); let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  f.setRunGate(async () => { entered(); await gate; });
  await f.act(); await started;
  await assert.rejects(f.act(), /active operation/);
  await f.act({ action: "pause" }); release(); await f.runtime.settle(f.ready.id);
  assert.ok(f.counts().interrupts >= 1); assert.equal(f.counts().runs, 1); assert.equal(f.counts().calls, 0);
  assert.equal((await f.controller.read(f.ready.id))!.status, "paused");
});

test("exact chat Pause/Stop controls do not start generated code or reserve scientific calls", async t => {
  for (const content of ["pause", "安全暂停", "stop"]) {
    const f = await fixture(t); await f.act({ content }); await f.runtime.settle(f.ready.id);
    assert.equal(f.counts().runs, 0); assert.equal(f.counts().calls, 0); assert.ok(f.counts().interrupts >= 1);
  }
});

test("a provider cancellation failure cannot prevent interruption of the separately owned computation", async t => {
  const f = await fixture(t);
  f.driver.cancel = async () => { throw new Error("Synthetic provider audit failure"); };
  await assert.rejects(f.act({ action: "pause" }), /not every operation cancellation/);
  assert.equal(f.counts().interrupts, 1); assert.equal(f.counts().runs, 0);
  assert.equal((await f.controller.read(f.ready.id))!.status, "paused");
});

test("execution extension route forwards the exact run and displayed CAS without invoking legacy endpoints", async () => {
  let observed: unknown;
  const router = createOriginalWorkspaceRouter({ extendExecution: async (...args: unknown[]) => { observed = args; return {}; } } as never) as unknown as {
    stack: { route?: { path: string; stack: { handle: (req: unknown, res: unknown, next: (error?: unknown) => void) => void }[] } }[] };
  const route = router.stack.find(layer => layer.route?.path === "/:id/executions/:runId/extend")!.route!;
  const body = { requestId: "exact-click", expectedRevision: 9, expectedExecutionRevision: 3, expectedDeadlineAt: 1800000, additionalSeconds: 1800 };
  await new Promise<void>((resolve, reject) => route.stack[0].handle({ params: { id: "v4-fixture", runId: "run-1" }, body }, { json: () => resolve() }, reject));
  assert.deepEqual(observed, ["v4-fixture", "run-1", body]);
});
