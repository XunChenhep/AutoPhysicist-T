import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import express from "express";
import { V4Controller } from "../src/v4/controller.js";
import { createExecutionBridge } from "../src/v4/executionBridge.js";
import { executionHash } from "../src/v4/programPackage.js";
import { createV4Router } from "../src/v4/routes.js";
import { V4SessionStore } from "../src/v4/sessionStore.js";
import { manualResearchProtocol } from "../src/v4/manualResearchProtocol.js";
import type { V4Artifact } from "../src/v4/types.js";

const python = process.env.AP_V4_TEST_PYTHON ?? execFileSync(process.platform === "win32" ? "python" : "python3",
  ["-I", "-c", "import os, sys; print(os.path.realpath(sys.executable))"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim();
// Leave time for durable journal publication and the replay/cancellation requests on hosted Windows.
const hostedWindows = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" && process.env.AP_LW_HOSTED_CORRECTNESS === "true";
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
async function fixture(t: TestContext, code = `import time\nprint('trusted controlled sleep',flush=True)\ntime.sleep(${hostedWindows ? 60 : 10})\n`) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "ap-v4-execution-http-"));
  const store = new V4SessionStore(path.join(root, "sessions"));
  let calls = 0;
  const controller = new V4Controller({ store, stageProtocols: [manualResearchProtocol], provider: { mode: "simulation", async complete() { calls++; throw new Error("No real/scientific provider allowed in fixture."); } } });
  const first = await controller.create({ seed: { source: "isolated execution HTTP authority fixture, not a real paper" }, stageProtocolId: "manual-research-v1",
    manualProvider: { modelId: "test-operator", contextTokens: 200000, maxOutputTokens: 4000, safetyTokens: 400 } });
  const content = { summary: "explicit trusted fixture package", programPackage: { files: [{ path: "main.py", content: code }],
    entryPoint: "main.py", arguments: [], requirements: [], inputBindings: [], outputContracts: [], smokeChecks: [] } };
  const pkg: V4Artifact = { id: "pdp-fixture", kind: "program_data_preparation", stageId: "program_data_preparation", content,
    sha256: executionHash(canonical(content)), author: "externally_supplied" };
  const ready = structuredClone(first); ready.stageId = "program_execution"; ready.revision++;
  ready.stages.program_data_preparation.status = "accepted"; ready.stages.program_data_preparation.acceptedArtifactIds = [pkg.id]; ready.artifacts.push(pkg);
  await store.commit(ready.id, first.revision, ready);
  const bridge = createExecutionBridge(controller, { rootPath: path.join(root, "execution"), pythonExecutable: python, limits: { timeoutMs: hostedWindows ? 30_000 : 5000 } });
  const app = express(); app.use(express.json({ limit: "128kb" }));
  app.use("/api/v4", createV4Router(controller, { manualResearch: true, execution: bridge }));
  app.use((error: Error, _request: express.Request, response: express.Response, next: express.NextFunction) => {
    if (response.headersSent) { next(error); return; }
    response.status(500).json({ error: error.message, unhandled: true });
  });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(async () => {
    bridge.dispose(); controller.dispose();
    await new Promise<void>((resolve, reject) => { server.close(error => error ? reject(error) : resolve()); server.closeAllConnections(); });
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir())); assert.match(path.basename(root), /^ap-v4-execution-http-/);
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await fs.rm(root, { recursive: true, force: true, maxRetries: 0 }); return; }
      catch (error) {
        if (!["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
        if (attempt === 2) { t.diagnostic(`Locked temporary HTTP fixture retained: ${root}`); return; }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
  const request = (suffix: string, body?: unknown) => fetch(`${base}/sessions/${ready.id}${suffix}`, {
    method: body === undefined ? "GET" : "POST", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const start = async () => {
    const scopeResponse = await request("/execution/prepare", {}); assert.equal(scopeResponse.status, 200);
    const scope = await scopeResponse.json();
    const running = request("/execution/run", { requestId: "trusted-http-run", scopeSha256: scope.scopeSha256, approved: true, riskAcknowledgement: "host_execution_not_sandboxed" });
    const deadline = Date.now() + (hostedWindows ? 15_000 : 3500);
    while ((await bridge.read(ready.id))?.attempts[0].status !== "running") {
      if (Date.now() >= deadline) throw new Error("Trusted HTTP fixture did not begin.");
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return { running, scope };
  };
  return { root, base, ready, controller, store, bridge, request, start, calls: () => calls };
}

test("HTTP execution rejects incomplete/false authorization, foreign scopes, forged receipts and unknown actions without reserving a run", async t => {
  const f = await fixture(t);
  const scope = await (await f.request("/execution/prepare", {})).json();
  for (const input of [{ requestId: "missing" }, { requestId: "false", approved: false, scopeSha256: scope.scopeSha256, riskAcknowledgement: "host_execution_not_sandboxed" },
    { requestId: "wrong-risk", approved: true, scopeSha256: scope.scopeSha256, riskAcknowledgement: "sandboxed" },
    { requestId: "forged", approved: true, scopeSha256: scope.scopeSha256, riskAcknowledgement: "host_execution_not_sandboxed", receipt: { exitCode: 0 } }])
    assert.equal((await f.request("/execution/run", input)).status, 400);
  assert.equal((await f.request("/execution/run", { requestId: "stale", approved: true, scopeSha256: "0".repeat(64), riskAcknowledgement: "host_execution_not_sandboxed" })).status, 409);
  assert.equal((await f.request("/execution/auto", {})).status, 400);
  assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.calls(), 0);
});

test("ordinary continue/auto does not execute the accepted program or reserve an API while explicit execution is missing", async t => {
  const f = await fixture(t);
  for (const action of ["continue", "auto"]) {
    const response = await f.request("/commands", { requestId: action, action }); assert.equal(response.status, 200);
    const state = await response.json(); assert.equal(state.status, "paused"); assert.equal(state.totalRequests, 0);
  }
  assert.equal(await f.bridge.read(f.ready.id), null); assert.equal(f.calls(), 0);
});

test("HTTP task intent executes exact scope without separate approval and preserves bounded retry history", async t => {
  const f = await fixture(t, "print('task-intent receipt')\n");
  const scope = await (await f.request("/execution/prepare", {})).json();
  const firstInput = { requestId: "task-intent-first", scopeSha256: scope.scopeSha256, executionIntent: "task_start_or_continue" };
  for (const input of [{ ...firstInput, approved: true }, { ...firstInput, executionIntent: "auto_retry" }])
    assert.equal((await f.request("/execution/run", input)).status, 400);
  assert.equal(await f.bridge.read(f.ready.id), null);
  const response = await f.request("/execution/run", firstInput); assert.equal(response.status, 200);
  const result = await response.json(); assert.equal(result.attempt.status, "completed");
  assert.equal(result.attempt.initiation, "task_start_or_continue"); assert.equal(result.attempt.approvedAt, undefined);
  assert.ok(result.evidenceArtifactId);
  const replay = await f.request("/execution/run", firstInput); assert.equal(replay.status, 200);
  assert.equal((await replay.json()).attempt.runId, result.attempt.runId);
  const nextScope = await (await f.request("/execution/prepare", {})).json();
  const second = await f.request("/execution/run", { ...firstInput, requestId: "task-intent-second", scopeSha256: nextScope.scopeSha256 });
  assert.equal(second.status, 200); assert.equal((await second.json()).attempt.runId, "run-2");
  const lastScope = await (await f.request("/execution/prepare", {})).json();
  const third = await f.request("/execution/run", { ...firstInput, requestId: "task-intent-third", scopeSha256: lastScope.scopeSha256 });
  assert.equal(third.status, 409); assert.match((await third.json()).error, /attempt budget exhausted/);
  const journal = await f.bridge.read(f.ready.id); assert.equal(journal?.attempts.length, 2);
  assert.deepEqual(journal?.attempts[0], result.attempt); assert.equal(f.calls(), 0);
});

for (const action of ["pause", "stop"] as const) test(`HTTP ${action} stops the exact running local attempt and persists independent workflow control`, async t => {
  const f = await fixture(t); const { running } = await f.start();
  const response = await f.request("/commands", { requestId: `operator-${action}`, action }); assert.equal(response.status, 200);
  const state = await response.json();
  assert.equal(state.status, action === "stop" ? "terminal" : "paused");
  if (action === "stop") assert.equal(state.terminal.kind, "cancelled");
  const finished = await running; assert.equal(finished.status, 200);
  const result = await finished.json(); assert.equal(result.attempt.status, "cancelled"); assert.equal(result.evidenceArtifactId, null);
  assert.equal((await f.request("/execution/admit", { runId: "run-1" })).status, 409);
  assert.equal((await f.bridge.read(f.ready.id))?.attempts.length, 1); assert.equal(f.calls(), 0);
});

test("historical pause replay and malformed/conflicting commands cannot cancel a later newly approved run", async t => {
  const f = await fixture(t);
  assert.equal((await f.request("/commands", { requestId: "old-pause", action: "pause" })).status, 200);
  const { running } = await f.start();
  assert.equal((await f.request("/commands", { requestId: "old-pause", action: "pause" })).status, 200);
  assert.equal((await f.request("/commands", { requestId: "old-pause", action: "stop" })).status, 409);
  assert.equal((await f.request("/commands", { requestId: "wrong-model", action: "stop", modelId: "different" })).status, 400);
  assert.equal((await f.request("/commands", { requestId: "unknown", action: "stop", execute: true })).status, 400);
  assert.equal((await f.bridge.read(f.ready.id))?.attempts[0].status, "running");
  assert.equal((await f.request("/commands", { requestId: "new-stop", action: "stop" })).status, 200);
  await running;
});

test("failed local cancellation still durably pauses workflow and exposes the unconfirmed interruption", async t => {
  const f = await fixture(t); const { running } = await f.start();
  const original = f.bridge.interrupt.bind(f.bridge);
  const hook = t.mock.method(f.bridge, "interrupt", async () => { throw new Error("synthetic cancellation storage fault"); });
  const response = await f.request("/commands", { requestId: "fault-pause", action: "pause" }); assert.equal(response.status, 409);
  const result = await response.json(); assert.equal(result.controlPersisted, true); assert.equal(result.executionInterruptionConfirmed, false);
  assert.match(result.error, /synthetic cancellation storage fault/); assert.equal(result.session.status, "paused");
  assert.equal((await f.controller.read(f.ready.id))?.status, "paused");
  hook.mock.restore(); assert.ok(original);
  await f.request("/commands", { requestId: "explicit-follow-up-stop", action: "stop" }); await running;
});

test("manual child routes reject malformed session IDs as input errors, without falling through as server faults", async t => {
  const f = await fixture(t);
  for (const suffix of ["/execution", "/context", "/artifacts/x"]) {
    const response = await fetch(`${f.base}/sessions/bad.id${suffix}`);
    assert.equal(response.status, 400, suffix);
  }
  assert.equal(await f.bridge.read(f.ready.id), null);
});

test("HTTP admit recovers an uncertain sealed receipt after browser key loss without executing or consuming another attempt", async t => {
  const f = await fixture(t, "print('sealed result')\n");
  const scope = await (await f.request("/execution/prepare", {})).json();
  const hook = t.mock.method(f.controller, "appendEvidence", async () => { throw new Error("synthetic admission outage"); });
  const input = { requestId: "original-browser-request", approved: true, scopeSha256: scope.scopeSha256, riskAcknowledgement: "host_execution_not_sandboxed" };
  assert.equal((await f.request("/execution/run", input)).status, 500);
  hook.mock.restore();
  const journal = await f.bridge.read(f.ready.id); assert.equal(journal?.attempts[0].status, "completed");
  const mistakenNewRun = await f.request("/execution/run", { ...input, requestId: "lost-browser-key" });
  assert.equal(mistakenNewRun.status, 409); assert.match((await mistakenNewRun.json()).error, /explicit receipt admission/);
  assert.equal((await f.request("/execution/admit", { runId: "run-1", receipt: { exitCode: 0 } })).status, 400);
  const response = await f.request("/execution/admit", { runId: "run-1" }); assert.equal(response.status, 200);
  const result = await response.json(); assert.ok(result.evidenceArtifactId); assert.equal(result.session.totalRequests, 0);
  assert.deepEqual(await f.bridge.read(f.ready.id), journal);
  const replay = await f.request("/execution/admit", { runId: "run-1" }); assert.equal(replay.status, 200); assert.deepEqual(await replay.json(), result);
  assert.equal(f.calls(), 0);
});
