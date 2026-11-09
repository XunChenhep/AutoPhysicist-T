import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { V4WorkspaceProjects } from "../src/v4/workspaceProjects.js";
import { V4ExecutionStore, type V4ExecutionScope } from "../src/v4/executionStore.js";
import { createConfigurableExecutionBridge } from "../src/v4/configurableExecutionBridge.js";
import type { createExecutionBridge } from "../src/v4/executionBridge.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import { fixedManualProvider } from "../../shared/model-capacity.mjs";

type Bridge = ReturnType<typeof createExecutionBridge>;
const scopeHash = "a".repeat(64);
const approval = { requestId: "synthetic-approved-run", approved: true as const, scopeSha256: scopeHash, riskAcknowledgement: "host_execution_not_sandboxed" as const };
async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "v4-configurable-execution-test-"));
  const workspace = path.join(root, "workspace"), otherWorkspace = path.join(root, "other-workspace"), python = path.join(root, "synthetic-python.exe");
  await fs.mkdir(workspace); await fs.mkdir(otherWorkspace);
  await fs.writeFile(python, "Not executable. Synthetic file bytes only. These tests must never spawn it.");
  const projects = new V4WorkspaceProjects(path.join(root, "drafts"));
  const project = await projects.create(workspace);
  const controller = new V4Controller({ store: new V4SessionStore(path.join(root, "sessions")), stageProtocols: [manualResearchProtocol],
    provider: { mode: "simulation", complete: async () => { throw new Error("No API is authorized by an execution configuration test."); } } });
  const calls: Array<{ action: string; rootPath: string; pythonExecutable: string; id?: string }> = [];
  let beforePrepare: (() => Promise<void>) | null = null;
  const bridgeFactory: typeof createExecutionBridge = (_controller, location) => {
    calls.push({ action: "construct", ...location });
    const record = (action: string, id?: string) => { calls.push({ action, ...location, id }); };
    return {
      read: async id => { record("read", id); return null; },
      prepare: async id => { record("prepare", id); if (beforePrepare) await beforePrepare(); return { scopeSha256: scopeHash,
        interpreter: { executable: location.pythonExecutable, sha256: "b".repeat(64) }, workspace: { sessionRoot: path.join(location.rootPath, id), runDirectoryLayout: "run-N/work" } } as V4ExecutionScope; },
      run: async id => { record("run", id); return {} as Awaited<ReturnType<Bridge["run"]>>; },
      recover: async id => { record("recover", id); return {} as Awaited<ReturnType<Bridge["recover"]>>; },
      cancel: async id => { record("cancel", id); return {} as Awaited<ReturnType<Bridge["cancel"]>>; },
      admit: async id => { record("admit", id); return {} as Awaited<ReturnType<Bridge["admit"]>>; },
      interrupt: async id => { record("interrupt", id); return null; },
      dispose: () => { record("dispose"); },
    };
  };
  const bridges: ReturnType<typeof createConfigurableExecutionBridge>[] = [];
  const make = (options: Partial<Parameters<typeof createConfigurableExecutionBridge>[0]> = {}) => {
    const bridge = createConfigurableExecutionBridge({ projects, controller, bridgeFactory, ...options }); bridges.push(bridge); return bridge;
  };
  const bridge = make();
  const activate = () => controller.create({ id: project.id, seed: { syntheticRoutingTestOnly: true }, stageProtocolId: manualResearchProtocol.id, manualProvider: fixedManualProvider("synthetic") });
  const input = async (selectedWorkspace = workspace) => ({ expectedRevision: (await controller.read(project.id))?.revision ?? (await projects.read(project.id))!.revision,
    expectedConfigRevision: (await bridge.configuration(project.id)).revision, pythonExecutable: python, workspacePath: selectedWorkspace });
  t.after(async () => { bridges.forEach(item => item.dispose()); controller.dispose(); assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^v4-configurable-execution-test-/); await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); });
  return { root, workspace, otherWorkspace, python, projects, project, controller, bridge, make, bridgeFactory, calls, activate, input,
    setBeforePrepare: (run: (() => Promise<void>) | null) => { beforePrepare = run; } };
}

test("execution configuration reads are passive and unconfigured projects never select or probe Python", async t => {
  const f = await fixture(t), before = await f.projects.read(f.project.id);
  const config = await f.bridge.configuration(f.project.id);
  assert.equal(config.configured, false); assert.equal(config.effective, null); assert.equal(config.source, "unconfigured");
  assert.equal(await f.bridge.read(f.project.id), null); assert.deepEqual(f.calls, []);
  assert.deepEqual(await f.projects.read(f.project.id), before);
  await f.activate();
  await assert.rejects(f.bridge.prepare(f.project.id), /explicit Python|configuration/);
  assert.deepEqual(f.calls, []);
});

test("explicit configuration persists exact interpreter bytes and selected output root without creating a scientific session or execution", async t => {
  const f = await fixture(t), config = await f.bridge.configure(f.project.id, await f.input());
  assert.equal(config.source, "project"); assert.equal(config.revision, 1); assert.equal(config.approvalRequired, false);
  assert.equal(config.effective!.rootPath, path.join(f.workspace, "autophysicist-output", "v4-executions"));
  assert.equal(config.effective!.pythonExecutable, f.python); assert.match(config.configuration!.interpreterSha256, /^[a-f0-9]{64}$/);
  assert.equal(await f.controller.read(f.project.id), null); assert.deepEqual(f.calls, []);
  await assert.rejects(fs.stat(path.join(f.workspace, "autophysicist-output")), { code: "ENOENT" });
  assert.deepEqual(await f.make().configuration(f.project.id), config);
});

test("stale revisions, relative paths and missing interpreter files cannot change execution configuration", async t => {
  const f = await fixture(t), original = await f.input();
  const saved = await f.bridge.configure(f.project.id, original);
  await assert.rejects(f.bridge.configure(f.project.id, original), /changed/);
  await assert.rejects(f.bridge.configure(f.project.id, { ...await f.input(), pythonExecutable: "python" }), /absolute/);
  await assert.rejects(f.bridge.configure(f.project.id, { ...await f.input(), workspacePath: path.parse(f.root).root }), /filesystem root/);
  await assert.rejects(f.bridge.configure(f.project.id, { ...await f.input(), pythonExecutable: path.join(f.root, "missing.exe") }), /ENOENT/);
  assert.deepEqual(await f.bridge.configuration(f.project.id), saved); assert.deepEqual(f.calls, []);
});

test("a scientific API reservation blocks interpreter changes without modifying its frozen input or budget", async t => {
  const f = await fixture(t); const session = await f.activate();
  // A synthetic active checkpoint is used only to exercise routing, never as scientific evidence.
  const reader = { read: async () => ({ ...session, activeAttemptId: "synthetic-waiting-attempt" }), appendEvidence: f.controller.appendEvidence.bind(f.controller) };
  const bridge = f.make({ controller: reader });
  await assert.rejects(bridge.configure(f.project.id, { ...await f.input(), expectedRevision: session.revision }), /idle/);
  assert.equal((await f.bridge.configuration(f.project.id)).revision, 0); assert.deepEqual(await f.controller.read(session.id), session);
});

test("prepare uses the selected workspace transparently and historical approval retains its exact validation", async t => {
  const f = await fixture(t); await f.bridge.configure(f.project.id, await f.input()); await f.activate();
  const scope = await f.bridge.prepare(f.project.id);
  assert.equal(scope.workspace.sessionRoot, path.join(f.workspace, "autophysicist-output", "v4-executions", f.project.id));
  await assert.rejects(f.bridge.run(f.project.id, { ...approval, approved: false } as unknown as Parameters<Bridge["run"]>[1]), /approval/);
  await assert.rejects(f.bridge.run(f.project.id, { ...approval, scopeSha256: "c".repeat(64) }), /changed since approval/);
  assert.equal(f.calls.filter(call => call.action === "run").length, 0);
  assert.equal((await f.projects.read(f.project.id))!.executionFence, undefined);
  await f.bridge.run(f.project.id, approval);
  assert.equal(f.calls.filter(call => call.action === "run").length, 1);
  assert((await f.projects.read(f.project.id))!.executionFence);
  await assert.rejects(f.bridge.configure(f.project.id, await f.input(f.otherWorkspace)), /journal|pinned/);
});

test("changing executable bytes invalidates previews and run dispatch while passive receipt controls remain usable", async t => {
  const f = await fixture(t); await f.bridge.configure(f.project.id, await f.input()); await f.activate();
  await fs.writeFile(f.python, "Changed synthetic bytes, still never executed.");
  await assert.rejects(f.bridge.prepare(f.project.id), /interpreter bytes changed/);
  await assert.rejects(f.bridge.run(f.project.id, approval), /interpreter bytes changed/);
  await f.bridge.recover(f.project.id, { requestId: "recover-only" });
  await f.bridge.cancel(f.project.id, { requestId: "cancel-only", runId: "run-1" });
  await f.bridge.admit(f.project.id, { runId: "run-1" });
  assert.equal(f.calls.filter(call => call.action === "run").length, 0);
  assert.deepEqual(f.calls.filter(call => ["recover", "cancel", "admit"].includes(call.action)).map(call => call.action), ["recover", "cancel", "admit"]);
});

test("a historical environment journal remains readable and forbids moving to a fresh output root", async t => {
  const f = await fixture(t), legacyRoot = path.join(f.root, "historical-executions"); await f.activate();
  const journal = { schemaVersion: "v4-execution-journal-v1" as const, sessionId: f.project.id, revision: 0, attemptLimit: 2, attempts: [] };
  await new V4ExecutionStore(legacyRoot).commit(f.project.id, -1, journal);
  const bridge = f.make({ legacy: { rootPath: legacyRoot, pythonExecutable: f.python } });
  assert.equal((await bridge.configuration(f.project.id)).source, "environment");
  assert.equal((await bridge.configuration(f.project.id)).pinnedAfterExecution, true);
  await assert.rejects(bridge.configure(f.project.id, await f.input(f.otherWorkspace)), /journal/);
  await bridge.read(f.project.id);
  assert.equal(f.calls.at(-1)!.rootPath, legacyRoot);
  assert.deepEqual(await new V4ExecutionStore(legacyRoot).read(f.project.id), journal);
});

test("an existing selected-root journal prevents a first configuration from reopening its execution allowance", async t => {
  const f = await fixture(t), executionRoot = path.join(f.workspace, "autophysicist-output", "v4-executions");
  await new V4ExecutionStore(executionRoot).commit(f.project.id, -1, { schemaVersion: "v4-execution-journal-v1", sessionId: f.project.id,
    revision: 0, attemptLimit: 2, attempts: [] });
  await assert.rejects(f.bridge.configure(f.project.id, await f.input()), /journal/);
  assert.equal((await f.projects.read(f.project.id))!.executionConfig, undefined);
});

test("a concurrent settings publication invalidates a pending first-run approval before the delegated process call", async t => {
  const f = await fixture(t); await f.bridge.configure(f.project.id, await f.input()); await f.activate();
  let ready!: () => void, release!: () => void;
  const began = new Promise<void>(resolve => { ready = resolve; }), unblock = new Promise<void>(resolve => { release = resolve; });
  f.setBeforePrepare(async () => { ready(); await unblock; });
  const running = f.bridge.run(f.project.id, approval);
  await began;
  const other = f.make({ projects: new V4WorkspaceProjects(f.projects.rootPath) });
  await other.configure(f.project.id, await f.input(f.otherWorkspace));
  release();
  await assert.rejects(running, /settings changed/);
  assert.equal(f.calls.filter(call => call.action === "run").length, 0);
});

test("a first-run path fence defeats a concurrent configuration CAS and survives a routing restart", async t => {
  const f = await fixture(t); await f.bridge.configure(f.project.id, await f.input()); await f.activate();
  const otherProjects = new V4WorkspaceProjects(f.projects.rootPath), update = otherProjects.update.bind(otherProjects);
  let ready!: () => void, release!: () => void;
  const began = new Promise<void>(resolve => { ready = resolve; }), unblock = new Promise<void>(resolve => { release = resolve; });
  otherProjects.update = async (id, revision, edit) => { ready(); await unblock; return update(id, revision, edit); };
  const other = f.make({ projects: otherProjects });
  const configuring = other.configure(f.project.id, await f.input(f.otherWorkspace));
  await began;
  await f.bridge.run(f.project.id, approval);
  release();
  await assert.rejects(configuring, /changed|Concurrent/);
  assert.equal(f.calls.filter(call => call.action === "run").length, 1);
  const restarted = f.make(); assert.equal((await restarted.configuration(f.project.id)).pinnedAfterExecution, true);
  await assert.rejects(restarted.configure(f.project.id, await f.input(f.otherWorkspace)), /journal|pinned/);
});

test("the real bridge remains a read-only scientific-stage gate and cannot run a draft or unprepared source", async t => {
  const f = await fixture(t); await f.bridge.configure(f.project.id, await f.input());
  const real = f.make({ bridgeFactory: undefined });
  await assert.rejects(real.prepare(f.project.id), /draft/);
  await f.activate();
  await assert.rejects(real.prepare(f.project.id), /Program Execution or amendment Computation Review checkpoint/);
  assert.equal((await f.projects.read(f.project.id))!.executionFence, undefined);
  await assert.rejects(fs.stat(path.join(f.workspace, "autophysicist-output")), { code: "ENOENT" });
});
