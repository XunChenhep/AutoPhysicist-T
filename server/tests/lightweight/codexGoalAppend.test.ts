// SYNTHETIC / NOT RESEARCH. Pure DTOs and owned-temp byte captures only.
// No HTTP, service, Native, interpreter, scientific input or actual application task.
import "../offline-audit/deny-network.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const goal = await import(pathToFileURL(path.join(blindRoot, "codexGoalAppend.mjs")).href);
const controls = await import(pathToFileURL(path.join(blindRoot, "control.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- malformed neutral DTOs exercise plain-ESM validators
type Json = Record<string, any>;
const raw = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const h = (c: string) => c.repeat(64);
const parse = (bytes: Buffer): Json => JSON.parse(bytes.toString("utf8"));
const task = "lw-00000000-0000-4000-8000-000000000001";
const instant = "2026-01-01T00:01:00.000Z", requested = "2026-01-01T00:01:01.000Z", appended = "2026-01-01T00:01:02.000Z", responded = "2026-01-01T00:01:03.000Z";
const TEXT = "SYNTHETIC explicit user addition - NOT RESEARCH\r\nContinue the same synthetic task without overwriting its old instruction.\r\n\r\n";
const keys = ["goal", "goalMeta", "control", "state", "identity"];
const paths: Record<string, string> = { goal: "run/user-goal.md", goalMeta: "run/user-goal.json", control: "control.json", state: "run/state.json", identity: "task.json" };
const addition = (text: string, at: string) => Buffer.from(`\n## Addition by the user (${at})\n\n${text.replace(/\r\n?/g, "\n").replace(/\n+$/, "")}\n`);

function fixture(base = path.resolve(path.parse(process.cwd()).root, "neutral-goal-never-created")): Json {
  const instance = path.join(base, "instance"), runDir = path.join(base, "blind-run"), head = { records: 146, sha256: h("a"), runSha256: h("b") };
  const state = { schemaVersion: 1, requestShape: "full", identityUnverifiedAccepted: false, openCall: null, updatedAt: instant,
    machine: { kind: "waiting_user", reason: "stop_boundary" }, position: { stageId: "manuscript_draft", inherited: ["synthetic_inherited"], delivered: ["evidence_synthesis"] } };
  const control = { schemaVersion: 1, auto: true, request: "none", updatedAt: instant, requestLimit: 36, roundCap: 8,
    stopAfterStageId: "evidence_synthesis", modelId: "synthetic-fixed-model", writingReserveRequests: 0 };
  const report = { schemaVersion: "lightweight-auto-codex-v1", operationId: "synthetic-e8", endedAt: instant, kind: "stopped", errorCode: "AUTO_CODEX_WAITING_USER_BOUNDARY", task,
    passedUnattended: false, pins: { releaseFingerprint: h("1") }, requests: [{ clean: true, published: true, engineUptake: true }],
    finalBoundary: { head, deliveredPrefix: [...state.position.inherited, ...state.position.delivered], requests: [{ state: "audited", claims: 1 }] } };
  const before = { goal: Buffer.from("# Synthetic original user goal\n\nORIGINAL_PROTOCOL_BYTES - NOT RESEARCH\n"),
    goalMeta: raw({ schemaVersion: 1, researchQuestionGiven: true, syntheticOnly: true }), control: raw(control), state: raw(state),
    identity: raw({ taskId: task, createdReleaseFingerprint: h("1") }), report: raw(report), text: Buffer.from(TEXT) };
  const predecessor = { file: path.join(runDir, "auto-codex", `${report.operationId}.json`), sha256: sha(before.report) };
  const capture = { schemaVersion: goal.CODEX_GOAL_CAPTURE_SCHEMA, run: runDir, instance, task, predecessor, head,
    observedAt: instant, directory: path.join(runDir, "checkpoints", "synthetic-goal") };
  const captureReference = { file: path.join(capture.directory, "capture.json"), sha256: h("c") };
  const after = Object.fromEntries(keys.map(key => [key, Buffer.from(before[key as keyof typeof before])])) as Record<string, Buffer>;
  after.goal = Buffer.concat([before.goal, addition(TEXT, appended)]);
  const intent = "control-intents/intent-synthetic-goal.json";
  const row = { seq: 147, previousSha256: head.sha256, sha256: h("d"), kind: "operator_input", inputKind: "goal_addition", evidence: { [intent]: h("e") },
    control: { action: "goal", task, method: "PATCH", path: `/api/v4/lightweight/tasks/${task}/goal`, body: { text: TEXT }, releaseHeader: h("1"),
      accepted: true, status: 200, operatorEvents: [], requestedAt: requested, respondedAt: responded, intent, goalCapture: captureReference } };
  return { capture, before, after, row, runDir, afterHead: { records: 147, sha256: row.sha256, runSha256: head.runSha256 }, captureReference };
}
const proof = (f: Json) => goal.codexGoalAppendProof(f);
const rejects = (f: Json, code: string) => assert.throws(() => proof(f), (error: Json) => error.code === `CODEX_GOAL_APPEND_${code}`);
const change = (f: Json, side: string, key: string, mutate: (value: Json) => void) => {
  const value = parse(f[side][key]); mutate(value); f[side][key] = raw(value);
};

test("one timed public PATCH appends normalized exact text while every old byte and accepted-boundary fact stays intact", () => {
  const f = fixture(), pins = Object.fromEntries(Object.entries(f.before).map(([key, value]) => [key, sha(value as Buffer)])), result = proof(f);
  assert.deepEqual(result.oldGoal, { bytes: f.before.goal.length, sha256: sha(f.before.goal) });
  assert.deepEqual(result.newGoal, { bytes: f.after.goal.length, sha256: sha(f.after.goal) });
  assert.deepEqual(result.text, { bytes: f.before.text.length, sha256: sha(f.before.text) });
  assert.equal(result.appendAt, appended); assert.equal(result.countersReset, false); assert.equal(result.acceptedRecordsChanged, false); assert.equal(result.passedUnattended, false);
  assert.deepEqual(Object.fromEntries(Object.entries(f.before).map(([key, value]) => [key, sha(value as Buffer)])), pins);
  for (const key of keys.filter(key => key !== "goal")) assert.ok(f.after[key].equals(f.before[key]));
  assert.equal(parse(f.before.report).kind, "stopped"); assert.equal(parse(f.after.control).requestLimit, 36); assert.equal(parse(f.after.control).roundCap, 8);
});

for (const [name, mutate, code] of [
  ["rewritten old goal", (f: Json) => { f.after.goal[0] ^= 1; }, "OLD_GOAL_REWRITTEN"],
  ["a second appended instruction", (f: Json) => { f.after.goal = Buffer.concat([f.after.goal, addition("extra synthetic addition", appended)]); }, "APPEND_FORMAT"],
  ["changed text body", (f: Json) => { f.row.control.body.text = "different synthetic instruction"; }, "PUBLIC_APPEND"],
  ["wrong release header", (f: Json) => { f.row.control.releaseHeader = h("f"); }, "PUBLIC_APPEND"],
  ["wrong method", (f: Json) => { f.row.control.method = "POST"; }, "PUBLIC_APPEND"],
  ["refused call", (f: Json) => { f.row.control.accepted = false; f.row.control.status = 409; }, "PUBLIC_APPEND"],
  ["unknown transport outcome", (f: Json) => { f.row.control.accepted = null; f.row.control.status = null; }, "PUBLIC_APPEND"],
  ["wrong chain head", (f: Json) => { f.afterHead.sha256 = h("f"); }, "PUBLIC_APPEND"],
  ["two chain changes", (f: Json) => { f.afterHead.records = 148; }, "PUBLIC_APPEND"],
  ["wrong predecessor link", (f: Json) => { f.row.previousSha256 = h("f"); }, "PUBLIC_APPEND"],
  ["invented engine event", (f: Json) => { f.row.control.operatorEvents = [{ kind: "exit" }]; }, "PUBLIC_APPEND"],
  ["invalid goal capture reference", (f: Json) => { f.row.control.goalCapture.sha256 = "bad"; }, "PUBLIC_APPEND"],
  ["unbound report bytes", (f: Json) => { change(f, "before", "report", value => { value.passedUnattended = true; }); }, "NATURAL_BOUNDARY"],
  ["old stopped report relabelled rotation", (f: Json) => { change(f, "before", "report", value => { value.kind = "rotation"; }); f.capture.predecessor.sha256 = sha(f.before.report); }, "NATURAL_BOUNDARY"],
  ["active author pointer", (f: Json) => { change(f, "before", "state", value => { value.openCall = { callId: "synthetic-active" }; }); }, "NATURAL_BOUNDARY"],
  ["not an actual saved boundary", (f: Json) => { change(f, "before", "state", value => { value.machine = { kind: "executing", activity: "model_call" }; }); }, "NATURAL_BOUNDARY"],
  ["empty instruction", (f: Json) => { f.before.text = Buffer.from(" \n"); }, "CAPTURE"],
  ["oversized explicit instruction", (f: Json) => { f.before.text = Buffer.from("x".repeat(100001)); }, "CAPTURE"],
  ["malformed UTF8 instruction", (f: Json) => { f.before.text = Buffer.from([0xff]); }, "CAPTURE"]
] as const) test(`reject ${name} without replacing old goal or author retry`, () => { const f = fixture(); mutate(f); rejects(f, code); });

for (const key of ["control", "state", "goalMeta", "identity"]) test(`append cannot change saved ${key}`, () => {
  const f = fixture(); change(f, "after", key, value => { value.unexpectedChange = true; }); rejects(f, "ONLY_GOAL_APPEND");
});
test("append timestamp must be canonical and inside this one control interval", () => {
  for (const at of ["not-a-time", "2026-01-01T00:01:02Z", instant, "2026-01-01T00:01:04.000Z"]) {
    const f = fixture(); f.after.goal = Buffer.concat([f.before.goal, addition(TEXT, at)]); rejects(f, "APPEND_TIME");
  }
  const f = fixture(); f.row.control.requestedAt = "2025-12-31T23:59:59.000Z"; rejects(f, "PUBLIC_APPEND");
});
test("goal action needs all three explicit options, carries only text, and refuses unrelated options before any send", async () => {
  const f = fixture(), complete = { run: f.runDir, action: "goal", task, note: "SYNTHETIC explicit append", text: TEXT,
    "goal-capture": f.captureReference.file, "goal-capture-sha256": f.captureReference.sha256 };
  assert.deepEqual(controls.CONTROL_ACTIONS.goal.needs, ["text", "goal-capture", "goal-capture-sha256"]);
  assert.deepEqual(controls.CONTROL_ACTIONS.goal.call(task, complete), { method: "PATCH", path: `/tasks/${task}/goal`, body: { text: TEXT } });
  assert.deepEqual(controls.optionsTaken("goal"), ["run", "action", "task", "note", "req", "text", "goal-capture", "goal-capture-sha256"]);
  let sent = 0; const inject = { fetchImpl: async () => { sent++; assert.fail("No HTTP even to a fixture endpoint is allowed"); } };
  for (const required of ["text", "goal-capture", "goal-capture-sha256"]) {
    const options: Json = { ...complete }; delete options[required];
    await assert.rejects(() => controls.control(options, inject), (error: Json) => error.code === "INVALID_OPTION");
  }
  for (const extra of [{ model: "fallback" }, { stage: "none" }, { "request-limit": "100" }, { unrecognized: true }])
    await assert.rejects(() => controls.control({ ...complete, ...extra }, inject), (error: Json) => error.code === "INVALID_OPTION");
  assert.equal(sent, 0);
});

async function ownedFixture(t: TestContext) {
  const parent = await fs.realpath(os.tmpdir()), root = await fs.mkdtemp(path.join(parent, "lw-goal-append-neutral-")), links: string[] = [];
  t.after(async () => {
    for (const file of links) await fs.unlink(file).catch(error => { if (error.code !== "ENOENT") throw error; });
    assert.equal(path.dirname(root), parent); assert.ok(path.basename(root).startsWith("lw-goal-append-neutral-"));
    assert.equal(path.resolve(await fs.realpath(root)).toLowerCase(), path.resolve(root).toLowerCase());
    await fs.rm(root, { recursive: true, force: true }); // only this exact verified mkdtemp root
  });
  const f = fixture(root), taskRoot = path.join(f.capture.instance, "app-data", "lightweight", "tasks", task);
  for (const directory of [f.runDir, path.dirname(f.capture.predecessor.file), path.join(taskRoot, "run")]) await fs.mkdir(directory, { recursive: true });
  for (const key of keys) await fs.writeFile(path.join(taskRoot, paths[key]), f.before[key], { flag: "wx" });
  await fs.writeFile(f.capture.predecessor.file, f.before.report, { flag: "wx" });
  const run = { dir: f.runDir, config: { tasksRoot: path.dirname(taskRoot) }, chain: Array.from({ length: 146 }, () => ({})), lastSha256: f.capture.head.sha256, runSha256: f.capture.head.runSha256 };
  const snapshot = async () => Object.fromEntries(await Promise.all(keys.map(async key => [key, sha(await fs.readFile(path.join(taskRoot, paths[key])))])));
  return { f, root, run, taskRoot, links, snapshot };
}
test("owned capture/replay pins exact bytes, stays scoped wx, and refuses live state/control/meta drift without app writes", async t => {
  const x = await ownedFixture(t), before = await x.snapshot();
  const externalTextFile = path.join(x.root, "explicit-user-text.txt"); await fs.writeFile(externalTextFile, TEXT, { flag: "wx" });
  const externalText = await fs.readFile(externalTextFile, "utf8");
  const captured = await goal.collectCodexGoalBefore({ run: x.run, task, predecessor: x.f.capture.predecessor, text: externalText, name: "synthetic-goal" });
  const replay = await goal.replayCodexGoalCapture({ run: x.run, reference: captured.reference, task, text: TEXT, requireLive: true });
  assert.equal(replay.qualified, true); assert.equal(replay.modelCalled, false); assert.equal(captured.appWritten, false); assert.equal(captured.nativeLaunches, 0);
  assert.ok(replay.bytes.text.equals(Buffer.from(TEXT))); assert.deepEqual(await x.snapshot(), before);
  assert.equal(await fs.readFile(externalTextFile, "utf8"), TEXT, "explicit external user text is copied by value, never moved or rewritten");
  const capturedBytes = await fs.readFile(captured.reference.file);
  await assert.rejects(() => goal.collectCodexGoalBefore({ run: x.run, task, predecessor: x.f.capture.predecessor, text: TEXT, name: "synthetic-goal" }), (error: Json) => error.code === "EEXIST");
  assert.ok((await fs.readFile(captured.reference.file)).equals(capturedBytes));
  for (const key of ["state", "control", "goalMeta"]) {
    const file = path.join(x.taskRoot, paths[key]), original = await fs.readFile(file), changed = parse(original); changed.syntheticDrift = true;
    await fs.writeFile(file, raw(changed));
    await assert.rejects(() => goal.replayCodexGoalCapture({ run: x.run, reference: captured.reference, requireLive: true }), (error: Json) => error.code === "CODEX_GOAL_APPEND_LIVE_CHANGED");
    await fs.writeFile(file, original);
  }
  await assert.rejects(() => goal.replayCodexGoalCapture({ run: { ...x.run, lastSha256: h("f") }, reference: captured.reference, requireLive: true }), (error: Json) => error.code === "CODEX_GOAL_APPEND_HEAD_CHANGED");
  assert.deepEqual(await x.snapshot(), before);
});
test("capture refuses executing state before making evidence and external/junction proof scopes stay refused", async t => {
  const x = await ownedFixture(t), file = path.join(x.taskRoot, paths.state), state = parse(await fs.readFile(file));
  state.machine = { kind: "executing", activity: "model_call" }; state.openCall = { callId: "synthetic-active" }; await fs.writeFile(file, raw(state));
  await assert.rejects(() => goal.collectCodexGoalBefore({ run: x.run, task, predecessor: x.f.capture.predecessor, text: TEXT, name: "active-refused" }), (error: Json) => error.code === "CODEX_GOAL_APPEND_NATURAL_BOUNDARY");
  await assert.rejects(() => fs.stat(path.join(x.run.dir, "checkpoints", "active-refused")), (error: Json) => error.code === "ENOENT");
  await fs.writeFile(file, x.f.before.state);
  const captured = await goal.collectCodexGoalBefore({ run: x.run, task, predecessor: x.f.capture.predecessor, text: TEXT, name: "synthetic-goal" });
  const external = path.join(x.root, "operator", "capture.json"); await fs.mkdir(path.dirname(external)); await fs.copyFile(captured.reference.file, external);
  const externalSha256 = sha(await fs.readFile(external));
  await assert.rejects(() => goal.replayCodexGoalCapture({ run: x.run, reference: { file: external, sha256: externalSha256 } }), (error: Json) => error.code === "CODEX_GOAL_APPEND_REFERENCE");
  const link = path.join(x.root, "linked-run"); await fs.symlink(x.run.dir, link, process.platform === "win32" ? "junction" : "dir"); x.links.push(link);
  await assert.rejects(() => goal.collectCodexGoalBefore({ run: { ...x.run, dir: link }, task, predecessor: x.f.capture.predecessor, text: TEXT, name: "linked-refused" }), (error: Json) => error.code === "CODEX_GOAL_APPEND_ROOT");
});
test("after/replay require the exact capture and intent ref; one simulated append never authorizes a second append or outside proof", async t => {
  const x = await ownedFixture(t), captured = await goal.collectCodexGoalBefore({ run: x.run, task, predecessor: x.f.capture.predecessor, text: TEXT, name: "synthetic-goal" });
  const record = parse(await fs.readFile(captured.reference.file)), requestedAt = new Date(Date.parse(record.observedAt) + 1).toISOString(), row = x.f.row;
  row.control.requestedAt = requestedAt; row.control.respondedAt = requestedAt; row.control.goalCapture = captured.reference;
  await fs.writeFile(path.join(x.taskRoot, paths.goal), Buffer.concat([x.f.before.goal, addition(TEXT, requestedAt)]));
  x.run.chain.push(row); x.run.lastSha256 = row.sha256;
  row.control.goalCapture = { ...captured.reference, sha256: h("f") };
  await assert.rejects(() => goal.collectCodexGoalAfter({ run: x.run, captureReference: captured.reference }), (error: Json) => error.code === "CODEX_GOAL_APPEND_CAPTURE_NOT_IN_INTENT");
  row.control.goalCapture = captured.reference;
  const result = await goal.collectCodexGoalAfter({ run: x.run, captureReference: captured.reference });
  assert.equal(result.controlsSent, 0); assert.equal(result.nativeLaunches, 0); assert.equal(result.qualified, false);
  const intentFile = path.join(x.run.dir, row.control.intent); await fs.mkdir(path.dirname(intentFile));
  const intent = { call: { goalCapture: captured.reference, body: row.control.body } }; await fs.writeFile(intentFile, raw(intent), { flag: "wx" });
  const replay = await goal.replayCodexGoalAppend({ run: x.run, reference: result.reference, requireLiveGoal: true });
  assert.equal(replay.qualified, true); assert.equal(replay.modelCalled, false); assert.equal(replay.proof.kind, "user-goal-append");
  assert.deepEqual(replay.proof.oldGoal, { bytes: x.f.before.goal.length, sha256: sha(x.f.before.goal) });
  // These are the exact references a later boundary consumer can take. This
  // test does not invoke that consumer's deployment/qualification/admission.
  const nextBoundaryGoalReferences = { goalAppend: result.reference, goalBinding: replay.proof, goalAppendProof: await fs.readFile(result.reference.file), currentGoal: await fs.readFile(path.join(x.taskRoot, paths.goal)) };
  assert.equal(sha(nextBoundaryGoalReferences.goalAppendProof), nextBoundaryGoalReferences.goalAppend.sha256);
  assert.equal(sha(nextBoundaryGoalReferences.currentGoal), nextBoundaryGoalReferences.goalBinding.newGoal.sha256);
  const changedIntent = { call: { ...intent.call, goalCapture: { ...captured.reference, sha256: h("f") } } }; await fs.writeFile(intentFile, raw(changedIntent));
  await assert.rejects(() => goal.replayCodexGoalAppend({ run: x.run, reference: result.reference }), (error: Json) => error.code === "CODEX_GOAL_APPEND_INTENT_CHANGED");
  await fs.writeFile(intentFile, raw(intent)); row.control.goalCapture = { ...captured.reference, sha256: h("f") };
  await assert.rejects(() => goal.replayCodexGoalAppend({ run: x.run, reference: result.reference }), (error: Json) => error.code === "CODEX_GOAL_APPEND_CAPTURE_NOT_IN_INTENT");
  row.control.goalCapture = captured.reference;
  await assert.rejects(() => goal.collectCodexGoalAfter({ run: x.run, captureReference: captured.reference }), (error: Json) => error.code === "EEXIST");
  const currentGoal = await fs.readFile(path.join(x.taskRoot, paths.goal)); await fs.writeFile(path.join(x.taskRoot, paths.goal), Buffer.concat([currentGoal, addition("second synthetic addition", requestedAt)]));
  await assert.rejects(() => goal.replayCodexGoalAppend({ run: x.run, reference: result.reference, requireLiveGoal: true }), (error: Json) => error.code === "CODEX_GOAL_APPEND_LIVE_GOAL_CHANGED");
});
