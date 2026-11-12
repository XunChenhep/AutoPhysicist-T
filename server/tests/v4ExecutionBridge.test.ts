import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { V4Controller } from "../src/v4/controller.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { fingerprintForSession, V4_STAGE_IDS } from "../src/v4/contract.js";
import { createExecutionBridge, resolveExecutionSource } from "../src/v4/executionBridge.js";
import { executionHash, type V4ProgramPackage } from "../src/v4/programPackage.js";
import type { V4Artifact, V4Session } from "../src/v4/types.js";
import type { V4StageProtocol } from "../src/v4/stageProtocol.js";

const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
const hash = executionHash;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
const artifact = (id: string, kind: string, content: Record<string, unknown>): V4Artifact => ({ id, kind, stageId: kind,
  content, sha256: hash(canonical(content)), author: "externally_supplied" });
const authorization = (scopeSha256: string) => ({ requestId: "trusted-execution", approved: true as const, scopeSha256, riskAcknowledgement: "host_execution_not_sandboxed" as const });
const rawFile = (text: string) => ({ contentBase64: Buffer.from(text).toString("base64"), rawSha256: hash(text), rawBytes: Buffer.byteLength(text) });
const evidenceVariants = [
  { engineObserved: false, content: { note: "ordinary operator evidence fixture" } },
  { engineObserved: true, content: { note: "ordinary engine-observed receipt fixture" } },
  { engineObserved: false, content: { schemaVersion: "v4-execution-runtime-amendment-v1", provenance: "explicit_user_runtime_budget_change",
    policy: "v4-single-operation-30m-v1", scientificChangeAuthorized: false } },
];

async function fixture(t: TestContext, code = "import pathlib\nx=int(pathlib.Path('input.txt').read_text())\npathlib.Path('result.txt').write_text(str(x*3))\nprint('observed result',x*3)\n",
  fixtureOptions: { historical?: boolean; prepareManualHandoff?: boolean } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-execution-bridge-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  if (fixtureOptions.historical) {
    // An unbound revision-zero fixture represents old records without migrating an existing session.
    const create = store.create.bind(store);
    store.create = async session => { const original = structuredClone(session); delete original.forwardRuntimePolicy; await create(original); };
  }
  const protocol: V4StageProtocol = { id: "manual-research-v1", definitionSha256: hash("isolated accepted-package fixture protocol"), stageIds: V4_STAGE_IDS,
    prepare(request) {
      if (!fixtureOptions.prepareManualHandoff) throw new Error("This isolated execution bridge test must not prepare or invoke an API.");
      // A control-only handoff proves explicit resumption; no response or scientific execution verdict is supplied.
      const prompt = JSON.stringify({ syntheticControlFixture: true, artifacts: request.artifacts });
      return { protocolId: protocol.id, protocolSha256: protocol.definitionSha256, prompt, promptSha256: hash(prompt),
        inputBytes: Buffer.byteLength(prompt), inputTokenUpperBound: Buffer.byteLength(prompt),
        contextTokens: request.manualProvider!.contextTokens, maxOutputTokens: request.manualProvider!.maxOutputTokens,
        safetyTokens: request.manualProvider!.safetyTokens, estimateKind: "utf8_byte_upper_bound",
        readArtifactIds: request.artifacts.map(item => item.id), sourceReceipts: [], responseTemplate: {} };
    }, validate: () => [] };
  let apiCalls = 0;
  const controller = new V4Controller({ store, stageProtocols: [protocol], provider: { mode: "simulation", async complete() { apiCalls++; throw new Error("No API call allowed."); } } });
  const created = await controller.create({ seed: { files: [rawFile("14")] }, stageProtocolId: protocol.id,
    manualProvider: { modelId: "operator-fixture", contextTokens: 100000, maxOutputTokens: 2000, safetyTokens: 200 } });
  // Explicit isolated accepted-authority fixture, not a simulated scientific workflow or real paper acceptance.
  const programPackage: V4ProgramPackage = { files: [{ path: "main.py", content: code }], entryPoint: "main.py", arguments: [], requirements: [],
    inputBindings: [{ dataNeedId: "D1", evidenceArtifactId: "seed", selector: "/files/0/contentBase64", relativePath: "input.txt" }],
    outputContracts: [{ id: "result", relativePath: "result.txt", kind: "text", claimIds: ["C1"] }], smokeChecks: [] };
  const packageArtifact = artifact("accepted-pdp", "program_data_preparation", { summary: "trusted fixture only", programPackage });
  const ready = (await controller.read(created.id))!; ready.stageId = "program_execution"; ready.status = "ready"; ready.revision++;
  ready.stages.program_data_preparation.status = "accepted"; ready.stages.program_data_preparation.acceptedArtifactIds = [packageArtifact.id];
  ready.artifacts.push(packageArtifact); await store.commit(ready.id, created.revision, ready);
  const options = { rootPath: path.join(root, "execution"), pythonExecutable: python, limits: { timeoutMs: 5000 } };
  const bridge = createExecutionBridge(controller, options); const bridges = [bridge];
  t.after(async () => {
    bridges.forEach(item => item.dispose()); controller.dispose();
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^ap-v4-execution-bridge-/);
    for (let i = 0; i < 3; i++) {
      try { await fs.rm(root, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EPERM", "EBUSY", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (i === 2) { t.diagnostic(`Locked temporary bridge fixture retained: ${root}`); return; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  });
  return { root, store, controller, bridge, ready, options, apiCalls: () => apiCalls,
    restart: () => { const next = createExecutionBridge(controller, options); bridges.push(next); return next; } };
}

test("bridge preview binds accepted package and exact supplied seed bytes without state mutation", async t => {
  const f = await fixture(t); const before = await f.controller.read(f.ready.id);
  const scope = await f.bridge.prepare(f.ready.id);
  assert.equal(scope.packageArtifactId, "accepted-pdp"); assert.equal(scope.inputs[0].sha256, hash("14"));
  assert.equal(scope.inputFingerprint, fingerprintForSession(f.ready));
  assert.equal(await f.bridge.read(f.ready.id), null);
  assert.deepEqual(await f.controller.read(f.ready.id), before);
  assert.equal(f.apiCalls(), 0);
});

test("task-intent bridge executes once and replay admits evidence without a fabricated user approval", async t => {
  const f = await fixture(t);
  const result = await f.bridge.runForTask(f.ready.id, { requestId: "continue-intent" });
  assert.equal(result.attempt.status, "completed"); assert.equal(result.attempt.approvedAt, undefined);
  assert.equal(result.attempt.initiation, "task_start_or_continue"); assert.ok(result.evidenceArtifactId);
  assert.deepEqual(await f.restart().runForTask(f.ready.id, { requestId: "continue-intent" }), result);
  const snapshot = await f.bridge.snapshot(f.ready.id);
  assert.equal(snapshot?.status, "completed"); assert.equal(snapshot?.timeoutMs, 5000);
  assert.ok(!("outputs" in snapshot!)); assert.equal(f.apiCalls(), 0);
});

test("explicit runtime-only amendment keeps old accepted package immutable and binds complete new bytes into scope and receipt", async t => {
  const f = await fixture(t, "print('trusted original fixture')\n");
  const old = f.ready.artifacts.find(item => item.id === "accepted-pdp")!;
  const originalCode = (old.content.programPackage as unknown as V4ProgramPackage).files[0].content;
  const content = originalCode + "# user-requested runtime budget policy fixture, no scientific change\n";
  const input = { requestId: "runtime-budget-change", inputFingerprint: fingerprintForSession(f.ready),
    basePackageArtifactId: old.id, basePackageArtifactSha256: old.sha256, reason: "Explicit user thirty-minute runtime policy update",
    files: [{ path: "main.py", beforeSha256: hash(originalCode), content, sha256: hash(content) }] };
  const updated = await f.bridge.amendRuntimeBudget(f.ready.id, input);
  assert.deepEqual(updated.artifacts.find(item => item.id === old.id), old);
  assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(updated.totalRequests, 0);
  assert.deepEqual(await f.restart().amendRuntimeBudget(f.ready.id, input), updated);
  const source = resolveExecutionSource(updated);
  assert.equal(source.programPackage.files[0].content, content);
  assert.equal(source.packageArtifactSha256, old.sha256); assert.ok(source.runtimeAmendment);
  const scope = await f.bridge.prepare(f.ready.id);
  assert.equal(scope.codeFiles[0].sha256, hash(content)); assert.deepEqual(scope.runtimeAmendment, source.runtimeAmendment);
  const executed = await f.bridge.runForTask(f.ready.id, { requestId: "run-amended-once" });
  assert.deepEqual(executed.attempt.receipt?.runtimeAmendment, scope.runtimeAmendment);
  assert.equal(executed.attempt.receipt?.codeFiles[0].sha256, hash(content));
  await assert.rejects(f.bridge.amendRuntimeBudget(f.ready.id, { ...input, requestId: "overwrite-after-run" }), /pinned/);
  assert.deepEqual((await f.controller.read(f.ready.id))!.artifacts.find(item => item.id === old.id), old);
});

test("trusted runtime-only amendment preserves the paused checkpoint without changing stages, next call or prior history", async t => {
  const f = await fixture(t, "print('trusted pause-preservation fixture')\n");
  const before = await f.controller.command(f.ready.id, { requestId: "explicit-pause-before-runtime-change", action: "pause" });
  assert.equal(before.status, "paused");
  const pkg = before.artifacts.find(item => item.id === "accepted-pdp")!;
  const originalCode = (pkg.content.programPackage as unknown as V4ProgramPackage).files[0].content;
  const content = originalCode + "# mechanical runtime policy fixture only\n";
  const input = { requestId: "amend-while-staying-paused", inputFingerprint: fingerprintForSession(before),
    basePackageArtifactId: pkg.id, basePackageArtifactSha256: pkg.sha256, reason: "Explicit budget configuration change while research remains paused",
    files: [{ path: "main.py", beforeSha256: hash(originalCode), content, sha256: hash(content) }] };
  const after = await f.bridge.amendRuntimeBudget(f.ready.id, input);
  assert.equal(after.status, "paused"); assert.equal(after.revision, before.revision + 1);
  assert.ok(after.lastObservedAt >= before.lastObservedAt);
  assert.equal(after.artifacts.length, before.artifacts.length + 1);
  assert.deepEqual(after.artifacts.slice(0, before.artifacts.length), before.artifacts);
  const { revision: oldRevision, lastObservedAt: oldTime, artifacts: oldArtifacts, ...oldState } = before;
  const { revision: newRevision, lastObservedAt: newTime, artifacts: newArtifacts, ...newState } = after;
  assert.ok(newRevision > oldRevision && newTime >= oldTime && newArtifacts.length > oldArtifacts.length);
  assert.deepEqual(newState, oldState, "no stage, command, attempt, counter, next-call, timer or authority field changes as a side effect");
  assert.deepEqual(await f.restart().amendRuntimeBudget(f.ready.id, input), after);
  assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.apiCalls(), 0);
});

test("bound sessions preserve explicit pause for ordinary, trusted and amendment-shaped evidence until Continue", async t => {
  for (const [index, variant] of evidenceVariants.entries()) {
    const f = await fixture(t, undefined, { prepareManualHandoff: true });
    const before = await f.controller.command(f.ready.id, { requestId: `pause-ordinary-evidence-${index}`, action: "pause" });
    assert.ok(before.forwardRuntimePolicy); assert.equal(before.forwardOperatorPaused, true);
    const after = await f.controller.appendEvidence(f.ready.id, { requestId: `ordinary-evidence-${index}`,
      inputFingerprint: fingerprintForSession(before), content: variant.content }, variant.engineObserved);
    assert.equal(after.status, "paused", "late evidence cannot clear a bound session's explicit operator pause");
    assert.equal(after.forwardOperatorPaused, true); assert.equal(after.stageId, before.stageId); assert.equal(after.terminal, null);
    assert.equal(after.artifacts.length, before.artifacts.length + 1); assert.deepEqual(after.artifacts.slice(0, before.artifacts.length), before.artifacts);
    assert.equal(after.artifacts.at(-1)!.content.admission, variant.engineObserved ? "engine_observed" : "operator_supplied");
    assert.deepEqual(after.attempts, before.attempts); assert.deepEqual(after.commands, before.commands);
    assert.deepEqual(after.stages, before.stages); assert.equal(after.nextCallKind, before.nextCallKind);
    assert.equal(after.totalRequests, before.totalRequests); assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.apiCalls(), 0);
    const resumed = await f.controller.command(f.ready.id, { requestId: `explicit-continue-after-evidence-${index}`, action: "continue" });
    assert.equal(resumed.forwardOperatorPaused, false); assert.equal(resumed.stageId, after.stageId); assert.equal(resumed.terminal, null);
    assert.equal(resumed.totalRequests, after.totalRequests + 1, "only explicit Continue reserves a new handoff");
    assert.equal(resumed.attempts.length, after.attempts.length + 1); assert.deepEqual(resumed.attempts.slice(0, after.attempts.length), after.attempts);
    assert.equal(resumed.attempts.at(-1)!.status, "waiting_manual"); assert.equal(resumed.attempts.at(-1)!.response, null);
    assert.equal(resumed.stages.program_execution.requests, after.stages.program_execution.requests + 1);
    assert.equal(resumed.stages.program_execution.calls.author, after.stages.program_execution.calls.author + 1);
    assert.deepEqual(resumed.stages.program_execution.acceptedArtifactIds, after.stages.program_execution.acceptedArtifactIds);
    assert.deepEqual(resumed.artifacts, after.artifacts); assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.apiCalls(), 0);
  }
});

test("unbound historical sessions retain ordinary evidence readiness without adopting the new pause policy", async t => {
  for (const [index, variant] of evidenceVariants.entries()) {
    const f = await fixture(t, undefined, { historical: true });
    const before = await f.controller.command(f.ready.id, { requestId: `legacy-pause-evidence-${index}`, action: "pause" });
    assert.equal(before.status, "paused"); assert.equal(before.forwardRuntimePolicy, undefined); assert.equal(before.forwardOperatorPaused, undefined);
    const after = await f.controller.appendEvidence(f.ready.id, { requestId: `legacy-evidence-${index}`,
      inputFingerprint: fingerprintForSession(before), content: variant.content }, variant.engineObserved);
    assert.equal(after.status, "ready"); assert.equal(after.forwardRuntimePolicy, undefined); assert.equal(after.forwardOperatorPaused, undefined);
    assert.equal(after.artifacts.length, before.artifacts.length + 1); assert.deepEqual(after.artifacts.slice(0, before.artifacts.length), before.artifacts);
    assert.equal(after.artifacts.at(-1)!.content.admission, variant.engineObserved ? "engine_observed" : "operator_supplied");
    assert.equal(after.stageId, before.stageId); assert.deepEqual(after.stages, before.stages); assert.equal(after.nextCallKind, before.nextCallKind);
    assert.deepEqual(after.attempts, before.attempts); assert.deepEqual(after.commands, before.commands); assert.equal(after.totalRequests, before.totalRequests);
    assert.equal(after.terminal, null); assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.apiCalls(), 0);
  }
});

test("runtime amendments reject stale original bytes, invented files and operator-evidence impersonation", async t => {
  const f = await fixture(t);
  const old = f.ready.artifacts.find(item => item.id === "accepted-pdp")!;
  const input = { requestId: "bad-runtime", inputFingerprint: fingerprintForSession(f.ready), basePackageArtifactId: old.id,
    basePackageArtifactSha256: old.sha256, reason: "Fixture user timing change", files: [{ path: "main.py", beforeSha256: hash("stale"), content: "pass\n", sha256: hash("pass\n") }] };
  await assert.rejects(f.bridge.amendRuntimeBudget(f.ready.id, input), /original code bytes/);
  await assert.rejects(f.bridge.amendRuntimeBudget(f.ready.id, { ...input, files: [{ ...input.files[0], path: "invented.py" }] }), /original code bytes/);
  assert.deepEqual(await f.controller.read(f.ready.id), f.ready);
  const forged = structuredClone(f.ready);
  const record = { schemaVersion: "v4-execution-runtime-amendment-v1", provenance: "explicit_user_runtime_budget_change", policy: "v4-single-operation-30m-v1",
    basePackageArtifactId: old.id, basePackageArtifactSha256: old.sha256, files: input.files };
  const content = { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", record };
  forged.artifacts.push({ id: "fake", kind: "external_evidence", stageId: "program_execution", author: "local_mechanical", content, sha256: hash(canonical(content)) });
  assert.throws(() => resolveExecutionSource(forged), /trusted operational/);
});

test("real controller admission carries immutable actual outputs/logs, leaves scientific stage and API counters untouched", async t => {
  const f = await fixture(t); const sha = (await f.bridge.prepare(f.ready.id)).scopeSha256;
  const result = await f.bridge.run(f.ready.id, authorization(sha));
  assert.equal(result.attempt.status, "completed"); assert.ok(result.evidenceArtifactId);
  const evidence = result.session.artifacts.find(item => item.id === result.evidenceArtifactId)!;
  assert.equal(evidence.content.admission, "engine_observed"); assert.deepEqual(evidence.content.record, result.attempt.receipt);
  assert.equal(result.attempt.receipt?.outputs[0].text, "42");
  assert.equal(result.attempt.receipt?.stdout.text, `observed result 42${os.EOL}`);
  assert.equal(result.session.stageId, "program_execution"); assert.equal(result.session.totalRequests, 0);
  assert.equal(result.session.stages.program_execution.status, "not_started"); assert.equal(result.session.terminal, null);
  assert.equal(f.apiCalls(), 0);
  const replay = await f.restart().run(f.ready.id, authorization(sha));
  assert.deepEqual(replay, result); assert.equal((await f.bridge.read(f.ready.id))?.attempts.length, 1);
});

test("crash between sealed receipt and evidence admission replays without a second process", async t => {
  const f = await fixture(t); const sha = (await f.bridge.prepare(f.ready.id)).scopeSha256;
  let reject = true;
  const faulty = createExecutionBridge({ read: f.controller.read.bind(f.controller), async appendEvidence(...args) {
    if (reject) { reject = false; throw new Error("synthetic evidence-store outage"); }
    return f.controller.appendEvidence(...args);
  } }, f.options); t.after(() => faulty.dispose());
  await assert.rejects(faulty.run(f.ready.id, authorization(sha)), /synthetic evidence-store/);
  const persisted = await f.bridge.read(f.ready.id);
  assert.equal(persisted?.attempts[0].status, "completed");
  assert.equal((await f.controller.read(f.ready.id))?.artifacts.filter(item => item.kind === "external_evidence").length, 0);
  const repaired = await f.restart().run(f.ready.id, authorization(sha));
  assert.deepEqual(repaired.attempt, persisted!.attempts[0]); assert.ok(repaired.evidenceArtifactId);
  assert.equal((await f.bridge.read(f.ready.id))?.attempts.length, 1); assert.equal(f.apiCalls(), 0);
});

test("lost browser request key cannot silently rerun sealed work; explicit runId admission costs no attempt", async t => {
  const f = await fixture(t); const sha = (await f.bridge.prepare(f.ready.id)).scopeSha256;
  const faulty = createExecutionBridge({ read: f.controller.read.bind(f.controller), async appendEvidence() { throw new Error("browser observed uncertain admission"); } }, f.options);
  t.after(() => faulty.dispose());
  await assert.rejects(faulty.run(f.ready.id, authorization(sha)), /uncertain admission/);
  const journal = await f.bridge.read(f.ready.id);
  const restarted = f.restart();
  await assert.rejects(restarted.run(f.ready.id, { ...authorization(sha), requestId: "browser-lost-original-key" }), /awaits explicit receipt admission/);
  assert.deepEqual(await f.bridge.read(f.ready.id), journal);
  const admitted = await restarted.admit(f.ready.id, { runId: "run-1" });
  assert.ok(admitted.evidenceArtifactId); assert.equal(admitted.session.totalRequests, 0);
  assert.deepEqual(await f.bridge.read(f.ready.id), journal);
  const replay = await f.restart().admit(f.ready.id, { runId: "run-1" });
  assert.deepEqual(replay, admitted); assert.equal(f.apiCalls(), 0);
});

test("admit cannot accept caller-supplied receipts, nonexisting runs or initialize an execution journal", async t => {
  const f = await fixture(t);
  for (const input of [{ runId: "../outside" }, { runId: "run-1", receipt: { status: "completed" } }, {}, { runId: 1 }])
    assert.throws(() => f.bridge.admit(f.ready.id, input as never), /exact persisted runId/);
  await assert.rejects(f.bridge.admit(f.ready.id, { runId: "run-1" }), /No persisted execution/);
  assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.apiCalls(), 0);
});

test("new research evidence during execution prevents stale receipt admission without deleting its journal", async t => {
  const f = await fixture(t, "import pathlib,time\npathlib.Path('result.txt').write_text('42')\ntime.sleep(0.4)\n");
  const sha = (await f.bridge.prepare(f.ready.id)).scopeSha256;
  const executing = f.bridge.run(f.ready.id, authorization(sha));
  const deadline = Date.now() + 4000;
  while ((await f.bridge.read(f.ready.id))?.attempts[0].status !== "running") {
    if (Date.now() >= deadline) throw new Error("Fixture execution did not begin.");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  await f.controller.appendEvidence(f.ready.id, { requestId: "new-authority", inputFingerprint: fingerprintForSession(f.ready), content: { note: "additional supplied fact" } });
  await assert.rejects(executing, /superseded research inputs/);
  assert.equal((await f.bridge.read(f.ready.id))?.attempts[0].status, "completed");
  await assert.rejects(f.restart().admit(f.ready.id, { runId: "run-1" }), /superseded research inputs/);
  const latest = (await f.controller.read(f.ready.id))!;
  assert.equal(latest.artifacts.filter(item => item.content.admission === "engine_observed").length, 0);
});

test("already admitted receipt replays harmlessly after later authority and stage changes", async t => {
  const f = await fixture(t); const sha = (await f.bridge.prepare(f.ready.id)).scopeSha256;
  const first = await f.bridge.run(f.ready.id, authorization(sha));
  const current = structuredClone(first.session); current.stageId = "computation_review"; current.revision++;
  await f.store.commit(current.id, first.session.revision, current);
  const replay = await f.restart().run(current.id, authorization(sha));
  assert.equal(replay.evidenceArtifactId, first.evidenceArtifactId); assert.equal(replay.session.revision, current.revision);
  assert.equal((await f.bridge.read(current.id))?.attempts.length, 1);
});

test("changed physical captured bytes are rejected before trusted evidence admission", async t => {
  const f = await fixture(t); const sha = (await f.bridge.prepare(f.ready.id)).scopeSha256;
  const faulty = createExecutionBridge({ read: f.controller.read.bind(f.controller), async appendEvidence() { throw new Error("hold admission"); } }, f.options);
  t.after(() => faulty.dispose()); await assert.rejects(faulty.run(f.ready.id, authorization(sha)), /hold admission/);
  await fs.writeFile(path.join(f.options.rootPath, f.ready.id, "run-1", "outputs", "result.txt"), "99");
  await assert.rejects(f.bridge.run(f.ready.id, authorization(sha)), /hash changed/);
  await assert.rejects(f.restart().admit(f.ready.id, { runId: "run-1" }), /hash changed/);
  assert.equal((await f.controller.read(f.ready.id))?.artifacts.length, f.ready.artifacts.length);
});

test("input selectors accept only actual seed and external byte fields, never file paths or API execution claims", async t => {
  const f = await fixture(t); const base = structuredClone(f.ready);
  for (const selector of ["/files/00/contentBase64", "/files/0/rawSha256", "/files/0/../../secret", "/__proto__/contentBase64", "C:/private.dat", "/files/2/contentBase64"]) {
    const changed = structuredClone(base); const pkg = changed.artifacts.find(item => item.id === "accepted-pdp")!;
    (pkg.content.programPackage as V4ProgramPackage).inputBindings[0].selector = selector; pkg.sha256 = hash(canonical(pkg.content));
    assert.throws(() => resolveExecutionSource(changed), /exact.*field|selectors/);
  }
  const external: V4Artifact = { id: "external-data", kind: "external_evidence", stageId: "data_intake_validation", author: "local_mechanical",
    content: { schemaVersion: "v4-external-evidence-v1", admission: "operator_supplied", record: rawFile("55") }, sha256: "" };
  external.sha256 = hash(canonical(external.content)); base.artifacts.push(external);
  const pkg = base.artifacts.find(item => item.id === "accepted-pdp")!;
  Object.assign((pkg.content.programPackage as V4ProgramPackage).inputBindings[0], { evidenceArtifactId: external.id, selector: "/contentBase64" });
  pkg.sha256 = hash(canonical(pkg.content));
  assert.equal(resolveExecutionSource(base).inputs[0].sha256, hash("55"));
  (external.content.record as Record<string, unknown>).rawSha256 = hash("different"); external.sha256 = hash(canonical(external.content));
  assert.throws(() => resolveExecutionSource(base), /accepted size\/hash/);
});

test("wrong profile/stage, active manual request, expired task, ambiguous or nonaccepted package cannot authorize execution", async t => {
  const f = await fixture(t);
  const mutations: Array<(value: V4Session) => void> = [
    value => { value.stageProtocolId = "source-lab-v1"; }, value => { value.stageId = "programming_plan"; },
    value => { value.activeAttemptId = "waiting-manual"; }, value => { value.deadlineAt = 0; },
    value => { value.stages.program_data_preparation.status = "not_started"; },
    value => { const copied = structuredClone(value.artifacts.at(-1)!); copied.id = "second-pdp"; value.artifacts.push(copied); value.stages.program_data_preparation.acceptedArtifactIds.push(copied.id); },
  ];
  for (const mutate of mutations) { const next = structuredClone(f.ready); mutate(next); assert.throws(() => resolveExecutionSource(next)); }
  assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.apiCalls(), 0);
});
