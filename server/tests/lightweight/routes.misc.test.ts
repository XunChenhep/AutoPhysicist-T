// M5 routes over HTTP: execution configuration (working directory confined to working/), user tool
// requests (provenance: user action), the legacy interface's dispatch of Auto and external acquisition,
// the inherited write-release guard, and the answer to a body the JSON parser refuses.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { MODEL_CAPACITY_HTTP_JSON_BYTES } from "../../../shared/model-capacity.mjs";
import { BACKEND_RELEASE_CONTRACT } from "../../src/services/releaseContract.js";
import { ScriptedTools } from "./helpers/scriptedTools.js";
import { LW, oversizedJsonBody, rawRequest, startHarness, type Harness } from "./helpers/lightweightHttp.js";
import { readJson, readJsonLines, snapshotChanges, snapshotTask, tempDirectory } from "./helpers/taskFixture.js";

const taskRoot = (h: Harness, taskId: string) => path.join(h.appData, "lightweight", "tasks", taskId);

test("FP-E01 / FP-X01 execution-config keeps the configured Python and confines the program working directory to working/", async t => {
  const detected = path.join(os.tmpdir(), "detected", "python.exe");
  const h = await startHarness(t, { detectPython: async () => detected });
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  const initial = (await h.call("GET", `${LW}/tasks/${taskId}/execution-config`)).body;
  assert.deepEqual([initial.configured, initial.pythonExecutable, initial.workingDirectory, initial.detectedPython], [false, null, "working", detected]);
  const pythonDirectory = await tempDirectory(t);
  const python = path.join(pythonDirectory, "python.exe");
  await fs.writeFile(python, "not really python");
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { pythonExecutable: python, workingDirectory: "working/runs", timeoutMs: 120000 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual([saved.body.pythonExecutable, saved.body.workingDirectory, saved.body.timeoutMs, saved.body.configured], [python, "working/runs", 120000, true]);
  const absoluteInside = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { workingDirectory: path.join(root, "working", "second") });
  assert.equal(absoluteInside.body.workingDirectory, "working/second");
  for (const outside of [pythonDirectory, "run", "working/../run", "../other-task", path.join(root, "stages"), "", "C:/", ".."]) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { workingDirectory: outside });
    assert.equal(answer.status, 409, `rejects ${outside}`);
    assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
    assert.match(answer.body.rejection.acceptable, /working/);
  }
  for (const body of [{ pythonExecutable: path.join(pythonDirectory, "missing", "python.exe") }, { pythonExecutable: "python" }, { timeoutMs: 5 }, { shell: "bash" }])
    assert.equal((await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, body)).status, 409, JSON.stringify(body));
  const stored = await readJson<{ workingDirectory: string; pythonExecutable: string }>(root, "service/execution-config.json");
  assert.deepEqual([stored.workingDirectory, stored.pythonExecutable], ["working/second", python], "rejected changes left the saved configuration as it was");
  const cleared = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { pythonExecutable: null });
  assert.equal(cleared.body.pythonExecutable, null);
});

test("FP-E01 / FP-X01 execution-config resolves links on disk: a junction under working/ that leads outside the task is rejected, with any directory beneath it; a link that stays inside working/ is accepted", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  const outside = await tempDirectory(t);
  await fs.writeFile(path.join(outside, "sentinel.txt"), "outside the task");
  await fs.mkdir(path.join(root, "working", "real"), { recursive: true });
  // Junctions need no privilege on Windows; elsewhere the type is ignored and a directory link is made.
  await fs.symlink(outside, path.join(root, "working", "escape"), "junction");
  await fs.symlink(path.join(root, "working", "real"), path.join(root, "working", "inner"), "junction");
  const saved = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { workingDirectory: "working/real" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  for (const target of ["working/escape", "working/escape/runs", "working/escape/../escape", path.join(root, "working", "escape"), path.join(root, "working", "escape", "deeper", "runs")]) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { workingDirectory: target });
    assert.equal(answer.status, 409, `rejects ${target}: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.rejection.checkId, "operation-input-invalid");
    assert.match(answer.body.rejection.acceptable, /working/);
  }
  assert.equal((await readJson<{ workingDirectory: string }>(root, "service/execution-config.json")).workingDirectory, "working/real", "a rejected directory is never saved");
  for (const inside of ["working/inner", "working/inner/runs", "working/not-created-yet"]) {
    const answer = await h.call("PUT", `${LW}/tasks/${taskId}/execution-config`, { workingDirectory: inside });
    assert.equal(answer.status, 200, `accepts ${inside}: ${JSON.stringify(answer.body)}`);
    assert.equal(answer.body.workingDirectory, inside);
  }
  assert.deepEqual(await fs.readdir(outside), ["sentinel.txt"], "nothing was written through the junction");
});

test("user tool requests are recorded with the user as their origin; executed only when this build has an executor", async t => {
  const plain = await startHarness(t);
  const a = (await plain.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const recorded = await plain.call("POST", `${LW}/tasks/${a}/tools`, { tool: "search", params: { query: "synthetic query" } });
  assert.equal(recorded.status, 201);
  assert.deepEqual([recorded.body.operation.origin, recorded.body.operation.status], ["user", "not_executed"]);
  assert.deepEqual((await readJsonLines<{ origin: string; tool: string }>(taskRoot(plain, a), "service/user-tools.jsonl")).map(line => [line.origin, line.tool]), [["user", "search"]]);
  assert.deepEqual((await plain.call("GET", `${LW}/tasks/${a}`)).body.engine.machine, { kind: "waiting_user", reason: "not_started" }, "a user tool never starts the run");
  assert.equal((await plain.call("POST", `${LW}/tasks/${a}/tools`, { params: {} })).body.rejection.checkId, "operation-input-invalid");

  const tools = new ScriptedTools();
  const withTools = await startHarness(t, { tools });
  const b = (await withTools.call("POST", `${LW}/tasks`, {})).body.task.taskId as string;
  const executed = await withTools.call("POST", `${LW}/tasks/${b}/tools`, { tool: "list_files", params: { path: "." } });
  assert.deepEqual([executed.body.operation.origin, executed.body.operation.status], ["user", "completed"]);
  assert.equal(tools.count, 1);
  assert.equal(tools.operations[0].tool, "list_files");
  assert.equal(withTools.fetch.count + plain.fetch.count, 0);
});

test("the legacy interface's dispatch: PATCH auto-research maps to Auto, POST auto-research/resume is Auto On (resuming a paused run), external acquisition has a fixed meaning", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { modelId: "route-model" })).body.task.taskId as string;
  await h.call("PUT", `${LW}/tasks/${taskId}/boundary`, { stopAfterStageId: "reference_intake" });
  const on = await h.call("PATCH", `${LW}/tasks/${taskId}/auto-research`, { autoResearchEnabled: true });
  assert.equal(on.status, 200);
  await h.service.idle(taskId);
  assert.equal(h.fetch.count, 1, "Auto ran up to the boundary");
  const off = await h.call("PATCH", `${LW}/tasks/${taskId}/auto-research`, { autoResearchEnabled: false });
  assert.equal(off.body.engine.control.auto, false);
  await h.call("POST", `${LW}/tasks/${taskId}/pause`);
  const resumed = await h.call("POST", `${LW}/tasks/${taskId}/auto-research/resume`);
  assert.ok([200, 202].includes(resumed.status));
  await h.service.idle(taskId);
  const afterResume = (await h.call("GET", `${LW}/tasks/${taskId}`)).body;
  assert.deepEqual(afterResume.engine.machine, { kind: "waiting_user", reason: "stop_boundary" });
  assert.equal(afterResume.runConfig.auto, true, "the legacy Auto On turns Auto on");
  const fixed = await h.call("PATCH", `${LW}/tasks/${taskId}/external-data-acquisition`, { externalDataAcquisitionEnabled: true });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.body.fixed, true);
  const refused = await h.call("PATCH", `${LW}/tasks/${taskId}/external-data-acquisition`, { externalDataAcquisitionEnabled: false });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.rejection.checkId, "operation-input-invalid");
  const invalidAuto = await h.call("POST", `${LW}/tasks/${taskId}/auto`, { enabled: "yes" });
  assert.equal(invalidAuto.body.rejection.checkId, "operation-input-invalid");
});

test("the routes inherit the write-release guard: a write from a page of another release is refused before any handler", async t => {
  const h = await startHarness(t);
  const stale = await h.call("POST", `${LW}/tasks`, { title: "x" }, { "X-AutoPhysicist-Release": "0".repeat(64) });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "frontend_backend_release_mismatch");
  const current = await h.call("POST", `${LW}/tasks`, { title: "x" }, { "X-AutoPhysicist-Release": BACKEND_RELEASE_CONTRACT.fingerprint });
  assert.equal(current.status, 201);
  assert.equal((await h.call("GET", `${LW}/status`)).body.definitionVersion, "1.5.9");
});

test("a lightweight request body the /api/v4 JSON parser refuses is answered in the registry's shape (400 not JSON, 413 over the 64 MiB limit), never a 500; nothing is written", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { title: "Body errors" })).body.task.taskId as string;
  const before = await snapshotTask(taskRoot(h, taskId));
  const oversizedBody = oversizedJsonBody(MODEL_CAPACITY_HTTP_JSON_BYTES);
  for (const [method, url] of [["POST", `${LW}/tasks`], ["PUT", `${LW}/tasks/${taskId}/boundary`], ["POST", `${LW}/tasks/${taskId}/files`], ["DELETE", `${LW}/tasks`]] as const) {
    const malformed = await rawRequest(h.base, method, url, "{bad");
    assert.equal(malformed.status, 400, `${method} ${url}: ${malformed.text.slice(0, 160)}`);
    assert.deepEqual([malformed.body.rejection.checkId, malformed.body.rejection.httpStatus, malformed.body.rejection.location], ["operation-input-invalid", 400, "request body"]);
    assert.equal(malformed.body.error, malformed.body.rejection.message);
    // An upload of more than about 48 MiB is more than 64 MiB as base64 in JSON: the parser refuses it from its length.
    const oversized = await rawRequest(h.base, method, url, oversizedBody);
    assert.equal(oversized.status, 413, `${method} ${url}: ${oversized.text.slice(0, 160)}`);
    assert.deepEqual([oversized.body.rejection.checkId, oversized.body.rejection.httpStatus], ["operation-input-invalid", 413]);
    assert.match(oversized.body.rejection.acceptable, /at most 40 MiB/);
  }
  assert.deepEqual(snapshotChanges(before, await snapshotTask(taskRoot(h, taskId))), [], "nothing was written to the task");
  assert.equal((await h.call("GET", `${LW}/tasks`)).body.length, 1, "no task was created");
});

test("user goal additions are appended to the record (never replacing it) and go with the next request; an empty addition is rejected", async t => {
  const h = await startHarness(t);
  const taskId = (await h.call("POST", `${LW}/tasks`, { userGoal: { researchQuestion: "Original question?" } })).body.task.taskId as string;
  const root = taskRoot(h, taskId);
  const before = await fs.readFile(path.join(root, "run/user-goal.md"), "utf8");
  const added = await h.call("PATCH", `${LW}/tasks/${taskId}/goal`, { text: "Also compare with the second method." });
  assert.equal(added.status, 200);
  const after = await fs.readFile(path.join(root, "run/user-goal.md"), "utf8");
  assert.ok(after.startsWith(before), "nothing already in the record changed");
  assert.match(after, /## Addition by the user \([^)]+\)\n\nAlso compare with the second method\./);
  assert.equal((await h.call("PATCH", `${LW}/tasks/${taskId}/goal`, { text: "  " })).body.rejection.checkId, "operation-input-invalid");
  await h.call("POST", `${LW}/tasks/${taskId}/advance`, {});
  await h.service.idle(taskId);
  const callId = (await h.call("GET", `${LW}/tasks/${taskId}`)).body.manualWait.callId as string;
  const request = await fs.readFile(path.join(root, "calls", callId, "request.md"), "utf8");
  assert.ok(request.includes("Also compare with the second method."), "the addition goes with the next request");
});
