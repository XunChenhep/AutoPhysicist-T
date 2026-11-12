// Pure neutral DTOs only. No fs, HTTP, Native, actual task, or scientific input.
// A valid result is continuity evidence, not author admission or scientific pass.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isFinalExecutionStatus } from "../../src/lightweight/tools/python.js";

const blindRoot = process.env.AP_BLIND_HARNESS_UNDER_TEST ? path.resolve(process.env.AP_BLIND_HARNESS_UNDER_TEST)
  : fileURLToPath(new URL("../../../tools/lightweight/blind/", import.meta.url));
const boundary = await import(pathToFileURL(path.join(blindRoot, "codexSavedStageBoundary.mjs")).href);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- intentionally malformed neutral DTOs exercise public validators
type Json = Record<string, any>;
const raw = (value: unknown) => Buffer.from(JSON.stringify(value) + "\n");
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const h = (c: string) => c.repeat(64);
const parse = <T = Json>(bytes: Buffer): T => JSON.parse(bytes.toString("utf8"));
const budget = (control: Json) => Object.fromEntries(Object.entries(control).filter(([key]) => !["auto", "request", "updatedAt"].includes(key)));
const task = "lw-00000000-0000-4000-8000-000000000001";
const call = "call-00000000-0000-4000-8000-000000000002";
const beforeAt = "2026-01-01T00:01:00.000Z";
const heldAt = "2026-01-01T00:01:01.000Z";
const afterAt = "2026-01-01T00:01:02.000Z";
const neutralRoot = path.resolve(path.parse(process.cwd()).root, "neutral-saved-boundary-never-created");
const prefixNames: Record<string, string> = { control: "beforeControl", state: "beforeState", identity: "beforeIdentity",
  history: "beforeHistory", runtime: "beforeRuntime", inventory: "beforeInventory" };

function fixture({ supervised = true, executionStatus }: { supervised?: boolean; executionStatus?: string } = {}): Json {
  const instance = path.join(neutralRoot, "instance"), run = path.join(neutralRoot, "run"), relay = path.join(neutralRoot, "relay");
  const stageIds = Array.from({ length: 25 }, (_,index) => `neutral_stage_${index + 1}`);
  stageIds.splice(16, 9, "programming_plan", "program_data_preparation", "program_execution", "computation_review", "evidence_synthesis",
    "manuscript_draft", "writing_review", "journal_fit_review", "final_report");
  const beforeControl = { schemaVersion: 1, auto: true, request: "none", updatedAt: beforeAt, requestLimit: 36, roundCap: 8,
    modelId: "neutral-relay", stopAfterStageId: stageIds[20], writingReserveRequests: 0, costLimit: null, timeLimitMs: null };
  const heldControl = { ...beforeControl, auto: false, updatedAt: heldAt };
  const afterControl = { ...heldControl, stopAfterStageId: null, updatedAt: afterAt };
  const beforeState = { schemaVersion: 1, identityUnverifiedAccepted: false, updatedAt: beforeAt, requestShape: "full", pendingNotes: [], openCall: null,
    position: { stageId: stageIds[21], inherited: stageIds.slice(0, 16), delivered: stageIds.slice(16, 21) },
    machine: { kind: "waiting_user", reason: "stop_boundary" } };
  const afterState = { ...beforeState, updatedAt: afterAt, machine: { kind: "waiting_user", reason: "between_stages" } };
  const identity = { taskId: task, createdReleaseFingerprint: h("1") };
  const source = { kind: "linked", inheritedPrefix: stageIds.slice(0, 16), identitySha256: sha(raw(identity)), linkIntentSha256: h("2"), inheritanceSha256: h("3") };
  const runtime = { source, modelId: beforeControl.modelId, deployedRelease: h("1"), profileSha256: h("4"), executableSha256: h("5"),
    instructionSha256: h("6"), toolLimitsSha256: h("7"), callTimeoutMs: 5400000, inputLimitTokens: 210000, planningReserveTokens: 48400 };
  const request = Buffer.from("Neutral immutable input, not research.\n");
  const answer = Buffer.from("Neutral saved stage answer, not research.\n");
  const meta = { schemaVersion: 1, callId: call, stageId: stageIds[20], status: "received", channel: "api", model: { id: beforeControl.modelId },
    releaseFingerprint: h("1"), sentWith: { releaseFingerprint: h("1"), at: "2026-01-01T00:00:00.000Z" }, receipt: { finishReason: "stop" }, plan: { purpose: "stage" } };
  const inputs = { schemaVersion: 1, callId: call, stageId: stageIds[20], entries: [] };
  const timer = { schemaVersion: 1, callId: call, timeoutMs: 5400000, startedAt: meta.sentWith.at, deadlineAt: "2026-01-01T01:30:00.000Z",
    extensions: [], ended: "answered", endedAt: "2026-01-01T00:00:50.000Z" };
  const audit = { verdict: { clean: true, contaminated: false, exactlyOneAuthor: true, delivered: true }, findingCodes: [],
    coverage: { wholeInitialInputObserved: true, evidenceOfWholeReading: null },
    delivered: { engineStatus: "received", engineByteIdentical: true, answerSha256: sha(answer), engineAnswerSha256: sha(answer) } };
  const files = { request: sha(request), inputs: sha(raw(inputs)), meta: sha(raw(meta)), answer: sha(answer), timer: sha(raw(timer)) };
  const retainedExecutionRaw = raw({ schemaVersion: 1, execId: "old-failed-neutral-job", status: executionStatus ?? "failed" });
  const history = { calls: [{ callId: call, status: "received", files }], executions: [{ execId: "old-failed-neutral-job", status: executionStatus ?? "failed", recordSha256: executionStatus === undefined ? h("8") : sha(retainedExecutionRaw) }],
    counters: { engineSent: 1, received: 1, executions: 1, nativeAuthorReservations: 2 } };
  const physicalRoots = Object.fromEntries([["task", path.join(instance, "app-data/lightweight/tasks", task)], ["harness", run], ["relay", relay]]
    .map(([scope, value]) => [scope, { path: value, canonicalPath: value, plain: true }]));
  const inventory = { schemaVersion: "lightweight-saved-boundary-inventory-v1", physicalRoots, callIds: [call], harnessCallIds: [call], relayCallIds: [call],
    reservedCallIds: [call], activeCallIds: [], activeExecutionIds: [], unprepared: [] };
  const beforeHead = { records: 10, sha256: h("9"), runSha256: h("a") };
  const oldAdapter = { fingerprint: h("b"), driverSha256: h("c"), nodeSha256: h("d") };
  const pins = { adapterFingerprint: oldAdapter.fingerprint, driverSha256: oldAdapter.driverSha256, nodeSha256: oldAdapter.nodeSha256,
    runSha256: beforeHead.runSha256, prepare: { file: path.join(instance, "prepare.json"), sha256: h("e") },
    profile: { file: path.join(neutralRoot, "profile.json"), sha256: h("f") }, releaseFingerprint: h("1"), commit: "2".repeat(40) };
  const marker = { action: "auto-on", accepted: true, seq: 3 };
  const priorPermit = supervised ? { schemaVersion: "lightweight-auto-codex-supervision-v3", kind: "checkpoint-budget-continuation", run, task, epoch: 5,
    predecessor: { file: path.join(run, "auto/prior-stopped.json"), sha256: h("3") }, previousAdapter: oldAdapter, currentAdapter: oldAdapter,
    head: { ...beforeHead, records: 7 }, source, budget: budget(beforeControl), autoOn: { seq: marker.seq },
    checkpointProof: { file: path.join(run, "checkpoints/prior/proof.json"), sha256: h("4") }, priorSupervision: null, retries: [], newAutoOn: { seq: 7 } } : null;
  const priorSupervision = supervised ? { file: path.join(run, "prior-permit.json"), sha256: sha(raw(priorPermit)) } : null;
  const report = { schemaVersion: "lightweight-auto-codex-v1", kind: "stopped", task, epoch: 8, passedUnattended: false,
    errorCode: "AUTO_CODEX_WAITING_USER_BOUNDARY", autoControl: marker, pins,
    requests: [{ req: "req-0001", callId: call, stageId: stageIds[20], answerSha256: sha(answer), clean: true, published: true, engineUptake: true }],
    ...(supervised ? { supervision: priorSupervision, operationalContinuation: true, checkpointAutoControl: { action: "auto-on", accepted: true, seq: 7 } } : {}),
    finalBoundary: { head: beforeHead, deliveredPrefix: stageIds.slice(0, 21), machineKind: "waiting_user", machineReason: "stop_boundary",
      openCallId: null, auto: true, controlRequest: "none", budget: budget(beforeControl) } };
  const authority = { schemaVersion: boundary.SAVED_BOUNDARY_AUTHORITY_SCHEMA, taskId: task, reason: "saved-stage-boundary-clear",
    stopAfterStageIdBefore: stageIds[20], stopAfterStageIdAfter: null, requestLimit: 36, roundCap: 8, maxTransitions: 1,
    authorMutationAuthorized: false, deadlineMutationAuthorized: false, counterResetAuthorized: false };
  const values = { beforeControl, heldControl, afterControl, beforeState, heldState: beforeState, afterState, beforeIdentity: identity, afterIdentity: identity,
    beforeHistory: history, afterHistory: history, beforeRuntime: runtime, afterRuntime: runtime, beforeInventory: inventory, heldInventory: inventory,
    afterInventory: inventory, boundaryInputs: inputs, boundaryMeta: meta, boundaryTimer: timer, boundaryAudit: audit, predecessorReport: report,
    priorSupervision: priorPermit, authority, goalAppendProof: null };
  const bytes: Record<string, Buffer> = { ...Object.fromEntries(Object.entries(values).map(([key,value]) => [key,raw(value)])),
    boundaryRequest: request, boundaryAnswer: answer, currentGoal: Buffer.from("Neutral unchanged user goal.\n") };
  const predecessor = { file: path.join(run, "auto/old-stopped.json"), sha256: sha(bytes.predecessorReport) };
  const captureFile = path.join(run, "checkpoints/neutral-clear/capture.json");
  const capture = { schemaVersion: boundary.SAVED_BOUNDARY_CAPTURE_SCHEMA, scope: { run, instance, relay, task, predecessor, priorSupervision,
    stageIds, originalReportHead: beforeHead, observedHead: beforeHead, goalAppend: null },
    files: Object.fromEntries(boundary.SAVED_BOUNDARY_BEFORE_KEYS.map((key: string) => {
      const original = bytes[prefixNames[key] ?? key];
      return [key, { file: `checkpoints/neutral-clear/before-${key}.raw`, bytes: original.length, sha256: sha(original) }];
    })) };
  bytes.captureRecord = raw(capture);
  const captureReference = { file: captureFile, sha256: sha(bytes.captureRecord) };
  const captureKey = path.relative(run, captureFile).split(path.sep).join("/");
  const captureRow: Json = { seq: 11, previousSha256: beforeHead.sha256, kind: "recovery", action: boundary.SAVED_BOUNDARY_CAPTURE_ACTION,
    evidence: { [captureKey]: captureReference.sha256 } };
  captureRow.sha256 = sha(raw(captureRow));
  const captureHead = { records: 11, sha256: captureRow.sha256, runSha256: beforeHead.runSha256 };
  const chain: Json[] = [captureRow];
  let last = captureHead.sha256;
  for (const [index, inputKind, action, method, suffix, body, at] of [
    [0, "auto_off", "auto-off", "POST", "auto", { enabled: false }, heldAt],
    [1, "boundary", "boundary", "PUT", "boundary", { stopAfterStageId: null }, afterAt],
  ] as const) {
    const intent = `control-intents/intent-neutral-${index}.json`;
    const row: Json = { seq: 12 + index, previousSha256: last, kind: "operator_input", inputKind, evidence: { [intent]: h("5") },
      control: { action, task, method, path: `/api/v4/lightweight/tasks/${task}/${suffix}`, body, releaseHeader: h("1"), accepted: true, status: 200,
        intent, operatorEvents: [], requestedAt: at, respondedAt: at } };
    row.sha256 = sha(raw(row)); chain.push(row); last = row.sha256;
  }
  bytes.chain = raw(chain);
  return { bytes, stageIds, expectedTaskId: task, instance, run, relay, beforeHead, observedHead: { ...beforeHead }, captureHead, captureReference,
    afterHead: { records: 13, sha256: last, runSha256: beforeHead.runSha256 }, predecessor, priorSupervision, goalAppend: null, goalBinding: null,
    ...(executionStatus === undefined ? {} : { retainedExecutionRaw }) };
}

const change = (f: Json, key: string, mutate: (value: Json) => void) => { const value = parse(f.bytes[key]); mutate(value); f.bytes[key] = raw(value); };
function refuse(f: Json, code?: string) {
  if (!code) { assert.throws(() => boundary.savedStageBoundaryClearProof(f)); return; }
  assert.throws(() => boundary.savedStageBoundaryClearProof(f), { code: `CODEX_SAVED_BOUNDARY_${code}` });
}
function changeCapture(f: Json, mutate: (value: Json) => void) {
  change(f, "captureRecord", mutate); f.captureReference.sha256 = sha(f.bytes.captureRecord);
  const key = path.relative(f.run, f.captureReference.file).split(path.sep).join("/");
  change(f, "chain", rows => { rows[0].evidence[key] = f.captureReference.sha256; });
}

test("the independently chained capture is an anchor, not an author, budget, or unattended authorization", () => {
  const f = fixture(), pins = Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, sha(value as Buffer)]));
  const proof = boundary.savedStageBoundaryClearProof(f);
  assert.equal(proof.schemaVersion, boundary.SAVED_BOUNDARY_CLEAR_SCHEMA);
  assert.equal(proof.beforeHead.records, 10); assert.equal(proof.captureHead.records, 11); assert.equal(proof.afterHead.records, 13);
  assert.equal(proof.newAppCalls, 0); assert.equal(proof.boundaryStageId, "evidence_synthesis"); assert.equal(proof.nextStageId, "manuscript_draft");
  assert.deepEqual(proof.beforeBudget, budget(parse(f.bytes.beforeControl)));
  assert.deepEqual(proof.afterBudget, { ...proof.beforeBudget, stopAfterStageId: null });
  assert.deepEqual(proof.publicControls.map((row: Json) => row.seq), [12, 13]);
  for (const key of ["qualified", "registrationEstablished", "launchAuthorized", "passedUnattended", "countersReset", "deadlinesExtended", "authorMutation",
    "strictHistoricalVerdictsChanged"]) assert.equal(proof[key], false);
  assert.equal(proof.firstNewAuthorAdmissionRequired, true);
  assert.deepEqual(Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, sha(value as Buffer)])), pins);
  assert.equal(parse(f.bytes.beforeHistory).executions[0].status, "failed");
});

test("without a prior permit the original stopped report remains stopped and no supervision is invented", () => {
  const f = fixture({ supervised: false });
  assert.equal(boundary.savedStageBoundaryClearProof(f).priorSupervision, null);
  assert.equal(parse(f.bytes.predecessorReport).kind, "stopped");
});


const retainedExecutionStatuses = ["completed", "failed", "timed_out", "output_limit", "cancelled", "interrupted", "not_started", "start_failed"] as const;
test("M104 retained Saved boundary preserves all canonical and explicit legacy terminal raw statuses", () => {
  for (const executionStatus of retainedExecutionStatuses) {
    const f = fixture({ executionStatus }), before = Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, sha(value as Buffer)]));
    const proof = boundary.savedStageBoundaryClearProof(f), record = parse(f.retainedExecutionRaw);
    assert.equal(record.status, executionStatus);
    assert.equal(parse(f.bytes.beforeHistory).executions[0].recordSha256, sha(f.retainedExecutionRaw));
    assert.equal(parse(f.bytes.afterHistory).executions[0].status, executionStatus);
    assert.equal(proof.rawPins.beforeHistory.sha256, sha(f.bytes.beforeHistory));
    assert.equal(proof.launchAuthorized, false); assert.equal(proof.qualified, false); assert.equal(proof.strictHistoricalVerdictsChanged, false);
    assert.deepEqual(Object.fromEntries(Object.entries(f.bytes).map(([key, value]) => [key, sha(value as Buffer)])), before);
  }
});
test("M104 retained Saved boundary refuses starting, running and unknown execution statuses", () => {
  for (const executionStatus of ["starting", "running", "unknown"]) refuse(fixture({ executionStatus }), "TERMINAL_HISTORY");
});
test("M104 retained Saved timeout cannot exempt active execution or unknown author history", () => {
  const active = fixture({ executionStatus: "timed_out" });
  for (const key of ["beforeInventory", "heldInventory", "afterInventory"]) change(active, key, value => { value.activeExecutionIds = ["old-failed-neutral-job"]; });
  refuse(active);
  const unknown = fixture({ executionStatus: "timed_out" });
  for (const key of ["beforeHistory", "afterHistory"]) change(unknown, key, value => { value.calls[0].status = "unknown"; });
  refuse(unknown);
});
test("M104 retained Saved timeout cannot be rewritten as success", () => {
  const f = fixture({ executionStatus: "timed_out" }), original = Buffer.from(f.retainedExecutionRaw);
  change(f, "afterHistory", value => { value.executions[0].status = "completed"; });
  refuse(f, "OLD_BYTES_UNCHANGED"); assert.ok(f.retainedExecutionRaw.equals(original)); assert.equal(parse(original).status, "timed_out");
});
test("M104 retained shared canonical statuses match the actual Python executor without treating legacy as current", async () => {
  const terminal = await import(pathToFileURL(path.join(blindRoot, "pythonExecutionTerminalStatus.mjs")).href);
  assert.deepEqual(terminal.REAL_PYTHON_TERMINAL_STATUSES, retainedExecutionStatuses.slice(0, -1));
  assert.deepEqual(terminal.LEGACY_PYTHON_TERMINAL_STATUSES, ["start_failed"]);
  for (const status of [...retainedExecutionStatuses, "starting", "running", "unknown"]) {
    assert.equal(terminal.isRealPythonTerminalStatus(status), isFinalExecutionStatus(status), status);
    assert.equal(terminal.isRetainedPythonTerminalStatus(status), isFinalExecutionStatus(status) || status === "start_failed", status);
  }
});

const anchorNegatives: [string, (f: Json) => void, string][] = [
  ["unbound observed head", f => { f.observedHead.records++; }, "NO_UNBOUND_HEAD"],
  ["capture reference raw digest", f => { f.captureReference.sha256 = h("f"); }, "CAPTURE_BINDING"],
  ["capture outside checkpoint root", f => { f.captureReference.file = path.join(f.run, "capture.json"); }, "SCOPE"],
  ["old report head rewritten", f => { changeCapture(f, c => { c.scope.originalReportHead.sha256 = h("f"); }); }, "CAPTURE_BINDING"],
  ["capture observed head rewritten", f => { changeCapture(f, c => { c.scope.observedHead.records++; }); }, "CAPTURE_BINDING"],
  ["capture task confusion", f => { changeCapture(f, c => { c.scope.task = "lw-00000000-0000-4000-8000-000000000003"; }); }, "CAPTURE_BINDING"],
  ["capture material lost", f => { changeCapture(f, c => { delete c.files.boundaryAnswer; }); }, "CAPTURE_BINDING"],
  ["capture material byte drift", f => { changeCapture(f, c => { c.files.boundaryAnswer.bytes++; }); }, "CAPTURE_PREFIX"],
  ["capture history SHA drift", f => { changeCapture(f, c => { c.files.history.sha256 = h("f"); }); }, "CAPTURE_PREFIX"],
  ["capture traversal", f => { changeCapture(f, c => { c.files.control.file = "checkpoints/../control.json"; }); }, "CAPTURE_PREFIX"],
  ["capture recovery row missing", f => { change(f, "chain", rows => { rows.splice(0, 1); }); }, "CONTROL_CARDINALITY"],
  ["capture recovery action replaced", f => { change(f, "chain", rows => { rows[0].action = "resume"; }); }, "CAPTURE_ANCHOR"],
  ["capture recovery starts at wrong head", f => { change(f, "chain", rows => { rows[0].previousSha256 = h("f"); }); }, "CAPTURE_ANCHOR"],
  ["capture anchor skips a sequence", f => { f.captureHead.records++; }, "CAPTURE_ANCHOR"],
  ["auto off starts from old report instead of capture", f => { change(f, "chain", rows => { rows[1].previousSha256 = f.beforeHead.sha256; }); }, "PUBLIC_CONTROL"],
  ["after head drops capture row", f => { f.afterHead.records--; }, "CONTROL_HEAD"],
];
for (const [name, mutate, code] of anchorNegatives) test(`reject ${name}`, () => { const f = fixture(); mutate(f); refuse(f, code); });

const scopeNegatives: [string, string, (value: Json) => void, string][] = [
  ["budget increase", "afterControl", v => { v.requestLimit++; }, "ONLY_BOUNDARY_CHANGED"],
  ["unknown control field", "afterControl", v => { v.unknown = 1; }, "ONLY_BOUNDARY_CHANGED"],
  ["round cap change", "afterControl", v => { v.roundCap++; }, "ONLY_BOUNDARY_CHANGED"],
  ["Auto on before registration", "afterControl", v => { v.auto = true; }, "ONLY_BOUNDARY_CHANGED"],
  ["hard-budget state masquerades as saved boundary", "beforeState", v => { v.machine = { kind: "technical_pause", cause: "hard_budget" }; }, "SAVED_BOUNDARY_NOT_RUNNING"],
  ["open next call", "afterState", v => { v.openCall = { callId: call }; }, "SAVED_BOUNDARY_NOT_RUNNING"],
  ["original history counter reset", "afterHistory", v => { v.counters.nativeAuthorReservations = 0; }, "OLD_BYTES_UNCHANGED"],
  ["profile replaced", "afterRuntime", v => { v.profileSha256 = h("f"); }, "OLD_BYTES_UNCHANGED"],
  ["unclean saved boundary", "boundaryAudit", v => { v.verdict.clean = false; }, "BOUNDARY_AUDIT"],
  ["whole reading falsely claimed", "boundaryAudit", v => { v.coverage.evidenceOfWholeReading = true; }, "BOUNDARY_AUDIT"],
  ["author mutation authority", "authority", v => { v.authorMutationAuthorized = true; }, "AUTHORITY"],
  ["deadline mutation authority", "authority", v => { v.deadlineMutationAuthorized = true; }, "AUTHORITY"],
  ["refused public boundary", "chain", v => { v[2].control.accepted = false; }, "PUBLIC_CONTROL"],
  ["resume substituted for public boundary", "chain", v => { v[2].control.action = "resume"; }, "PUBLIC_CONTROL"],
];
for (const [name, key, mutate, code] of scopeNegatives) test(`reject ${name}`, () => { const f = fixture(); change(f, key, mutate); refuse(f, code); });

test("coherent old history hashes still do not validate an extended, unanswered, or late timer", () => {
  for (const patch of [{ ended: "timeout" }, { endedAt: "2026-01-01T02:00:00.000Z" }, { extensions: [{ addedMs: 1 }] }]) {
    const f = fixture(); change(f, "boundaryTimer", value => Object.assign(value, patch));
    for (const key of ["beforeHistory", "afterHistory"]) change(f, key, value => { value.calls[0].files.timer = sha(f.bytes.boundaryTimer); });
    refuse(f, "BOUNDARY_TIMER");
  }
});

test("coherently copied inventory cannot hide active, orphan, or unprepared work", () => {
  for (const mutate of [(v: Json) => { v.activeCallIds = [call]; }, (v: Json) => { v.activeExecutionIds = ["neutral-running"]; },
    (v: Json) => { v.unprepared = [{ file: "calls/neutral" }]; }, (v: Json) => { v.harnessCallIds = []; }]) {
    const f = fixture(); for (const key of ["beforeInventory", "heldInventory", "afterInventory"]) change(f, key, mutate);
    assert.throws(() => boundary.savedStageBoundaryClearProof(f), (error: unknown) => error instanceof Error
      && ["CODEX_SAVED_BOUNDARY_NO_PENDING_WORK", "CODEX_SAVED_BOUNDARY_NO_ORPHAN_CALLS"].includes((error as Error & { code: string }).code));
  }
});

// This supplies a neutral already-replayed Goal DTO. It is not evidence that
// the independent production Goal append collector/replay has been exercised.
function goalFixture(): Json {
  const f = fixture();
  f.observedHead = { ...f.beforeHead, records: 11, sha256: h("8") };
  f.bytes.currentGoal = Buffer.from("Neutral unchanged user goal.\nNeutral explicitly authorized procedural append.\n");
  f.goalBinding = { kind: "user-goal-append", taskId: task, run: f.run, instance: f.instance, predecessor: f.predecessor,
    beforeHead: { ...f.beforeHead }, afterHead: { ...f.observedHead }, goalPath: "run/user-goal.md",
    newGoal: { bytes: f.bytes.currentGoal.length, sha256: sha(f.bytes.currentGoal) } };
  f.bytes.goalAppendProof = raw({ schemaVersion: "neutral-replayed-goal-proof", proof: f.goalBinding });
  f.goalAppend = { file: path.join(f.run, "checkpoints/neutral-goal/proof.json"), sha256: sha(f.bytes.goalAppendProof) };
  change(f, "captureRecord", c => {
    c.scope.observedHead = f.observedHead; c.scope.goalAppend = f.goalAppend;
    for (const key of ["goalAppendProof", "currentGoal"]) c.files[key] = { file: `checkpoints/neutral-clear/before-${key}.raw`,
      bytes: f.bytes[key].length, sha256: sha(f.bytes[key]) };
  });
  f.captureReference.sha256 = sha(f.bytes.captureRecord);
  const rows = parse(f.bytes.chain), key = path.relative(f.run, f.captureReference.file).split(path.sep).join("/");
  let last = f.observedHead.sha256;
  for (const [index, row] of rows.entries()) {
    row.seq = f.observedHead.records + index + 1; row.previousSha256 = last;
    if (index === 0) row.evidence[key] = f.captureReference.sha256;
    delete row.sha256; row.sha256 = sha(raw(row)); last = row.sha256;
  }
  f.bytes.chain = raw(rows);
  f.captureHead = { records: 12, sha256: rows[0].sha256, runSha256: f.beforeHead.runSha256 };
  f.afterHead = { records: 14, sha256: last, runSha256: f.beforeHead.runSha256 };
  return f;
}

test("an explicitly replayed Goal append introduces a separate observed head without rewriting the original report", () => {
  const f = goalFixture(), previous = sha(f.bytes.predecessorReport), proof = boundary.savedStageBoundaryClearProof(f);
  assert.equal(proof.beforeHead.records, 10); assert.equal(proof.observedHead.records, 11);
  assert.equal(proof.captureHead.records, 12); assert.equal(proof.afterHead.records, 14);
  assert.deepEqual(proof.goalAppend, f.goalAppend);
  assert.equal(sha(f.bytes.predecessorReport), previous);
  assert.equal(proof.newAppCalls, 0); assert.equal(proof.launchAuthorized, false);
});

const goalNegatives: [string, (f: Json) => void][] = [
  ["raw append proof SHA", f => { f.goalAppend.sha256 = h("f"); }],
  ["old report head", f => { f.goalBinding.beforeHead.records++; }],
  ["new observed head", f => { f.goalBinding.afterHead.sha256 = h("f"); }],
  ["current Goal bytes", f => { f.bytes.currentGoal = Buffer.from("Neutral changed after replay.\n"); }],
  ["missing replay binding", f => { f.goalBinding = null; }],
  ["another task", f => { f.goalBinding.taskId = "lw-00000000-0000-4000-8000-000000000003"; }],
  ["another Goal path", f => { f.goalBinding.goalPath = "stages/22/answer.txt"; }],
];
for (const [name, mutate] of goalNegatives) test(`Goal append rejects ${name}`, () => { const f = goalFixture(); mutate(f); refuse(f, "GOAL_BINDING"); });

function predecessorFixture({ supervised = true }: { supervised?: boolean } = {}): Json {
  const transitionOptions = fixture({ supervised }), proof = boundary.savedStageBoundaryClearProof(transitionOptions);
  const previous = parse(transitionOptions.bytes.predecessorReport), old = previous.pins;
  const proofBytes = raw({ schemaVersion: boundary.SAVED_BOUNDARY_RECORD_SCHEMA, proof });
  const checkpointProof = { file: path.join(transitionOptions.run, "checkpoints/neutral-clear/proof.json"), sha256: sha(proofBytes) };
  const originalMarker = previous.autoControl, newMarker = { action: "auto-on", accepted: true, seq: 15 };
  const registered: Json = { seq: 14, previousSha256: proof.afterHead.sha256, kind: "recovery", action: boundary.SAVED_BOUNDARY_REGISTRATION_ACTION,
    evidence: { [path.relative(transitionOptions.run, checkpointProof.file).split(path.sep).join("/")]: checkpointProof.sha256 } };
  registered.sha256 = sha(raw(registered));
  const intent = "control-intents/intent-neutral-next-on.json";
  const on: Json = { seq: newMarker.seq, previousSha256: registered.sha256, kind: "operator_input", inputKind: "auto_on", evidence: { [intent]: h("6") },
    control: { action: "auto-on", task, accepted: true, status: 200, method: "POST", path: `/api/v4/lightweight/tasks/${task}/auto`, body: { enabled: true },
      releaseHeader: old.releaseFingerprint, operatorEvents: [], intent } };
  on.sha256 = sha(raw(on));
  const head = { records: on.seq, sha256: on.sha256, runSha256: old.runSha256 };
  const config: Json = { schemaVersion: "lightweight-auto-codex-v1", mode: "checkpoint", run: transitionOptions.run, instance: transitionOptions.instance, task,
    epoch: 9, operationId: "neutral-boundary-e9", adapterFingerprint: h("7"), driverSha256: h("8"), nodeSha256: old.nodeSha256, runSha256: old.runSha256,
    prepare: old.prepare, profile: old.profile, releaseFingerprint: old.releaseFingerprint, commit: old.commit, predecessor: transitionOptions.predecessor };
  const permit = { schemaVersion: boundary.SAVED_BOUNDARY_SUPERVISION_SCHEMA, kind: "saved-stage-boundary-continuation", run: config.run, task, epoch: config.epoch,
    predecessor: config.predecessor, previousAdapter: { fingerprint: old.adapterFingerprint, driverSha256: old.driverSha256, nodeSha256: old.nodeSha256 },
    currentAdapter: { fingerprint: config.adapterFingerprint, driverSha256: config.driverSha256, nodeSha256: config.nodeSha256 }, head, source: proof.source,
    budget: proof.afterBudget, checkpointProof, priorSupervision: transitionOptions.priorSupervision, retries: [], autoOn: { seq: originalMarker.seq },
    priorCheckpointAutoOn: supervised ? { seq: 7 } : null, newAutoOn: { seq: newMarker.seq } };
  const permitBytes = raw(permit); config.supervision = { file: path.join(config.run, "saved-boundary-permit.json"), sha256: sha(permitBytes) };
  const current = { head, epoch: config.epoch - 1, source: proof.source, budget: proof.afterBudget, deliveredPrefix: proof.deliveredPrefix,
    stageId: proof.nextStageId, auto: true, controlRequest: "none", stop: false, lock: false, intents: false, stopped: false, historyFailure: false,
    machineKind: "waiting_user", machineReason: "between_stages", openCallId: null, currentStatus: null,
    requests: [{ label: "req-0001", state: "audited", claims: 1, abandoned: [] }] };
  const oldMarkers = [originalMarker.seq, ...(supervised ? [7] : [])].map(seq => ({ seq, kind: "operator_input", inputKind: "auto_on",
    control: { action: "auto-on", task, accepted: true, method: "POST", path: `/api/v4/lightweight/tasks/${task}/auto`, body: { enabled: true }, releaseHeader: old.releaseFingerprint } }));
  const chain = [...oldMarkers, ...parse<Json[]>(transitionOptions.bytes.chain), registered, on];
  return { config, permit, permitBytes, proof, proofBytes, transitionOptions, previous, current, originalMarker, newMarker, chain,
    priorPermit: supervised ? parse(transitionOptions.bytes.priorSupervision) : null, priorPermitBytes: supervised ? transitionOptions.bytes.priorSupervision : null,
    retryReplays: [] };
}
const validatePredecessor = (f: Json) => boundary.validateSavedBoundaryPredecessor(f.config, f);

test("v4 preserves the original stopped report and prior v3 markers without granting a first author admission", () => {
  const f = predecessorFixture(), before = sha(f.transitionOptions.bytes.predecessorReport);
  assert.equal(boundary.validateSavedBoundaryPermit(f.permit), f.permit);
  const result = validatePredecessor(f);
  assert.equal(result.previous, f.previous); assert.equal(result.previous.kind, "stopped");
  assert.equal(result.passedUnattended, false); assert.equal(result.operationalContinuation, true);
  assert.equal(result.firstNewAuthorAdmissionRequired, true); assert.equal(result.originalNativeQualificationRepeated, false);
  assert.equal(result.strictHistoricalVerdictsChanged, false);
  assert.deepEqual(result.savedBoundaryAutoControl, f.newMarker);
  assert.equal(sha(f.transitionOptions.bytes.predecessorReport), before);
});

test("v4 with no historical supervision does not invent a prior busy retry or checkpoint marker", () => {
  const f = predecessorFixture({ supervised: false });
  assert.equal(validatePredecessor(f).originalCheckpointAutoControl, undefined);
  assert.deepEqual(f.permit.retries, []); assert.equal(f.permit.priorSupervision, null);
});

test("the next stage may be composing, but only one zero-claim queued request and no existing failed receipt are allowed", () => {
  const f = predecessorFixture();
  Object.assign(f.current, { machineKind: "executing", activity: "model_call", openCallId: "call-00000000-0000-4000-8000-000000000003", currentStatus: "sent" });
  const pin = { bytes: 1, sha256: h("a") };
  f.current.currentAppCall = { callId: f.current.openCallId, stageId: f.proof.nextStageId, modelId: f.permit.budget.modelId,
    releaseFingerprint: f.config.releaseFingerprint, budget: { ...f.permit.budget }, uniqueCurrentCall: true, nativeClaimPresent: false,
    deadlineQualified: true, request: pin, inputs: pin, meta: pin, timer: pin, relay: pin };
  f.current.requests.push({ label: "req-0002", state: "queued", claims: 0 });
  assert.equal(validatePredecessor(f).firstNewAuthorAdmissionRequired, true);
  f.current.currentStatus = "prepared";
  f.current.currentAppCall.timer = null; f.current.currentAppCall.relay = null; f.current.currentAppCall.deadlineQualified = false;
  assert.equal(validatePredecessor(f).firstNewAuthorAdmissionRequired, true);
  f.current.currentAppCall.nativeClaimPresent = true;
  assert.throws(() => validatePredecessor(f));
  f.current.currentAppCall.nativeClaimPresent = false;
  f.current.requests[1].claims = 1;
  assert.throws(() => validatePredecessor(f));
});

const predecessorNegatives: [string, (f: Json) => void][] = [
  ["hard-budget v3 proof substituted", f => { f.proof.reason = "hard-budget-request-increase"; }],
  ["changed original stopped report", f => { f.previous.kind = "rotation"; }],
  ["other failed predecessor", f => { f.previous.errorCode = "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED"; }],
  ["previous strict unattended pass", f => { f.previous.passedUnattended = true; }],
  ["source identity drift", f => { f.current.source = { ...f.current.source, identitySha256: h("f") }; }],
  ["unknown budget field even undefined", f => { f.current.budget = { ...f.current.budget, unknown: undefined }; }],
  ["new request budget", f => { f.current.budget = { ...f.current.budget, requestLimit: 37 }; }],
  ["current head moved", f => { f.current.head = { ...f.current.head, sha256: h("f") }; }],
  ["new Auto-on marker missing", f => { f.chain = f.chain.filter((row: Json) => row.seq !== 15); }],
  ["unregistered checkpoint", f => { f.chain = f.chain.filter((row: Json) => row.seq !== 14); }],
  ["old checkpoint marker fabricated", f => { f.previous.checkpointAutoControl = { action: "auto-on", accepted: true, seq: 8 }; }],
  ["pause instead of idle or composing", f => { f.current.machineKind = "technical_pause"; }],
  ["public Auto-off still held", f => { f.current.auto = false; }],
  ["operator stop", f => { f.current.stop = true; }],
  ["active ownership lock", f => { f.current.lock = true; }],
  ["unclosed control intent", f => { f.current.intents = true; }],
  ["wrong next stage", f => { f.current.stageId = "final_report"; }],
  ["historical author failed receipt", f => { f.current.requests[0].state = "failed"; }],
  ["two pending zero-claim authors", f => { f.current.requests.push({ state: "queued", claims: 0 }, { state: "queued", claims: 0 }); }],
  ["new Auto-on wrong task", f => { f.chain.find((row: Json) => row.seq === 15).control.task = "lw-00000000-0000-4000-8000-000000000003"; }],
];
for (const [name, mutate] of predecessorNegatives) test(`v4 rejects ${name}`, () => { const f = predecessorFixture(); mutate(f); assert.throws(() => validatePredecessor(f)); });

test("v4 refuses extra prose, mutable budget controls, and unbound checkpoint paths before predecessor replay", () => {
  for (const mutate of [(p: Json) => { p.solution = "Neutral unwanted content"; }, (p: Json) => { p.budget = { ...p.budget, auto: true }; },
    (p: Json) => { p.checkpointProof.file = path.join(neutralRoot, "unbound-proof.json"); }, (p: Json) => { p.schemaVersion = "unknown"; }]) {
    const f = predecessorFixture(); mutate(f.permit);
    assert.throws(() => boundary.validateSavedBoundaryPermit(f.permit));
  }
});
