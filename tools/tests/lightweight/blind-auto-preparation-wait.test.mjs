// Neutral engineering records only. No services, sockets, native processes,
// author/scientific bodies, builds, deploys, copied runs, or historical changes.
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { promises as fs } from "node:fs";
import test from "node:test";
import { AUTO_CODEX_SCHEMA, readAutoTaskSample, decideAuto, decideAutoIntake, runAutoCodex } from "../../lightweight/blind/auto-codex.mjs";

const SHA = "a".repeat(64), OTHER = "b".repeat(64);
const TASK = "lw-11111111-1111-4111-8111-111111111111";
const CALL = "call-22222222-2222-4222-8222-222222222222";
const NEXT = "call-33333333-3333-4333-8333-333333333333";
const STAGES = ["neutral_stage_1", "neutral_stage_2"], MODEL = "blind-relay/neutral-codex";
const pendingPath = (root, id, kind) => kind === "timer" ? path.join(root, "service/timers", `${id}.json`) : path.join(root, "calls", id, "meta.json");
const pending = (root, id = CALL, stageId = STAGES[0], kind = "metadata") => ({ callId: id, stageId, kind, path: pendingPath(root, id, kind) });

async function tree(root, relative = "") {
  const result = [];
  for (const entry of (await fs.readdir(path.join(root, relative), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) result.push([name, "directory"], ...await tree(root, name));
    else result.push([name, (await fs.readFile(path.join(root, name))).toString("hex")]);
  }
  return result;
}

async function diskFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "auto-preparation-neutral-"));
  t.after(async () => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^auto-preparation-neutral-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  const write = async (relative, value) => {
    const target = path.join(root, relative), temporary = `${target}.neutral-partial`;
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(temporary, Buffer.isBuffer(value) ? value : JSON.stringify(value));
    const delays = [10, 20, 40, 80, 160, 320, 320];
    for (let attempt = 0;; attempt += 1) {
      try { await fs.rename(temporary, target); break; }
      catch (error) {
        if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(error.code) || attempt >= delays.length) throw error;
        await new Promise(resolve => setTimeout(resolve, delays[attempt]));
      }
    }
  };
  const state = (open = CALL, delivered = [], patch = {}) => ({ schemaVersion: 1, identityUnverifiedAccepted: false, requestShape: "full",
    machine: open ? { kind: "executing", activity: "model_call" } : { kind: "waiting_user", reason: "not_started" },
    position: { stageId: STAGES[delivered.length] ?? null, delivered, inherited: [] },
    openCall: open ? { callId: open, stageId: STAGES[delivered.length] } : null, ...patch });
  const ctl = patch => ({ schemaVersion: 1, auto: true, request: "none", modelId: MODEL, ...patch });
  const meta = (status = "sent", id = CALL, stageId = STAGES[0], at = new Date().toISOString()) => ({ schemaVersion: 1,
    callId: id, stageId, status, channel: "api", model: { id: MODEL }, releaseFingerprint: SHA,
    ...(status === "prepared" ? { preparedAt: at } : { sentWith: { at, releaseFingerprint: SHA } }) });
  const timer = m => ({ schemaVersion: 1, callId: m.callId, startedAt: m.sentWith.at,
    deadlineAt: new Date(Date.parse(m.sentWith.at) + 5_400_000).toISOString(), timeoutMs: 5_400_000,
    extensions: [], endedAt: null, ended: null });
  await write("task.json", { taskId: TASK, createdReleaseFingerprint: SHA });
  await write("run/state.json", state()); await write("control.json", ctl());
  const sample = extra => readAutoTaskSample({ taskRoot: root, task: TASK, releaseFingerprint: SHA, modelId: MODEL,
    stages: STAGES, observePreparation: true, pendingWaitMs: 0, pollMs: 1, ...extra });
  return { root, write, state, ctl, meta, timer, sample };
}

async function observeReadOnly(f, options) {
  const before = await tree(f.root), result = await f.sample(options);
  assert.deepEqual(await tree(f.root), before);
  return result;
}
async function rejectReadOnly(f, options, expected) {
  const before = await tree(f.root);
  await assert.rejects(f.sample(options), expected);
  assert.deepEqual(await tree(f.root), before);
}

test("stable first open call returns observation-only preparation promptly, without consuming the old ten-second sample window", async t => {
  const f = await diskFixture(t), started = Date.now();
  const result = await observeReadOnly(f, { pendingWaitMs: 10_000, signal: AbortSignal.timeout(1000) });
  assert.equal(result.ready, false); assert.equal(result.observationOnly, true);
  assert.deepEqual(result.preparationPending, pending(f.root));
  assert.equal(result.current, null); assert.equal(result.currentTimer, null);
  assert.ok(Date.now() - started < 1000);
  await rejectReadOnly(f, { observePreparation: false }, { code: "AUTO_CODEX_CURRENT_METADATA_WAIT_EXHAUSTED" });
});

test("engine publication order stays pending through metadata, prepared dispatch, and first timer, then yields the exact sent pair", async t => {
  const f = await diskFixture(t), originalRequest = Buffer.from("neutral engineering request bytes\n"), originalInputs = { engineeringOnly: true };
  assert.deepEqual((await observeReadOnly(f)).preparationPending, pending(f.root));
  await f.write(`calls/${CALL}/request.md`, originalRequest); await f.write(`calls/${CALL}/inputs.json`, originalInputs);
  assert.deepEqual((await observeReadOnly(f)).preparationPending, pending(f.root));
  await f.write(`calls/${CALL}/meta.json`, f.meta("prepared"));
  for (const expectedCallIds of [[], [CALL]]) {
    const result = await observeReadOnly(f, { expectedCallIds, expectedTimerCallIds: [] });
    assert.equal(result.ready, false); assert.equal(result.current.status, "prepared");
    assert.deepEqual(result.preparationPending, pending(f.root, CALL, STAGES[0], "dispatch"));
  }
  const sent = f.meta(); await f.write(`calls/${CALL}/meta.json`, sent);
  assert.deepEqual((await observeReadOnly(f, { expectedCallIds: [CALL], expectedTimerCallIds: [] })).preparationPending, pending(f.root, CALL, STAGES[0], "timer"));
  const originalTimer = f.timer(sent); await f.write(`service/timers/${CALL}.json`, originalTimer);
  const ready = await observeReadOnly(f, { expectedCallIds: [CALL], expectedTimerCallIds: [CALL] });
  assert.equal(ready.preparationPending == null, true); assert.deepEqual(ready.current, sent); assert.deepEqual(ready.currentTimer, originalTimer);
  assert.deepEqual(await fs.readFile(path.join(f.root, "calls", CALL, "request.md")), originalRequest);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.root, "calls", CALL, "inputs.json"), "utf8")), originalInputs);
  assert.equal((await tree(f.root)).some(([name]) => /answer|claim|launch|auto-codex|correction|retry/i.test(name)), false);
});

test("a complete stable sent/timer sample remains ready at the final zero-length sample deadline", async t => {
  const f = await diskFixture(t), m = f.meta();
  await f.write(`calls/${CALL}/meta.json`, m); await f.write(`service/timers/${CALL}.json`, f.timer(m));
  const result = await observeReadOnly(f, { pendingWaitMs: 0 });
  assert.equal(result.preparationPending == null, true); assert.equal(result.currentTimer.callId, CALL);
});

test("preparation observation cannot turn known metadata or known sent-timer loss into a new wait", async t => {
  const f = await diskFixture(t);
  await fs.mkdir(path.join(f.root, "calls", CALL), { recursive: true });
  await rejectReadOnly(f, { expectedCallIds: [CALL] }, { code: "AUTO_CODEX_HISTORICAL_META_MISSING" });
  await f.write(`calls/${CALL}/meta.json`, f.meta());
  await rejectReadOnly(f, { expectedCallIds: [CALL], expectedTimerCallIds: [CALL] }, { code: "AUTO_CODEX_CURRENT_TIMER_MISSING" });
  await rejectReadOnly(f, { expectedCallIds: [NEXT], expectedTimerCallIds: [] }, { code: "AUTO_CODEX_HISTORICAL_CALL_MISSING" });
  await fs.mkdir(path.join(f.root, "calls", NEXT));
  await rejectReadOnly(f, undefined, { code: "AUTO_CODEX_HISTORICAL_META_MISSING" });
});

test("preparation observes only the next current call while retaining received historical bytes and prefix", async t => {
  const f = await diskFixture(t), old = f.meta("received");
  await f.write(`calls/${CALL}/meta.json`, old); await f.write("run/state.json", f.state(NEXT, [STAGES[0]]));
  const result = await observeReadOnly(f, { expectedCallIds: [CALL] });
  assert.deepEqual(result.preparationPending, pending(f.root, NEXT, STAGES[1]));
  assert.deepEqual(result.calls, [old]); assert.deepEqual(result.state.position.delivered, [STAGES[0]]);
});

test("a metadata identity observed in current-only polling cannot disappear into another preparation window", async t => {
  const f = await diskFixture(t), m = f.meta();
  await f.write(`calls/${CALL}/meta.json`, m); await f.write(`service/timers/${CALL}.json`, f.timer(m));
  const observed = await observeReadOnly(f, { scope: "current" }), known = observed.calls.map(item => item.callId);
  assert.deepEqual(known, [CALL]);
  await fs.unlink(path.join(f.root, "calls", CALL, "meta.json"));
  await rejectReadOnly(f, { scope: "current", expectedCallIds: known, expectedTimerCallIds: [CALL] }, { code: "AUTO_CODEX_HISTORICAL_META_MISSING" });
});

test("known sent/timer qualification cannot roll backward to prepared dispatch pending in either polling scope", async t => {
  const f = await diskFixture(t), m = f.meta();
  await f.write(`calls/${CALL}/meta.json`, m); await f.write(`service/timers/${CALL}.json`, f.timer(m));
  const observed = await observeReadOnly(f, { scope: "current" });
  assert.equal(observed.currentTimer.callId, CALL);
  await f.write(`calls/${CALL}/meta.json`, f.meta("prepared"));
  for (const scope of ["current", "all"])
    await rejectReadOnly(f, { scope, expectedCallIds: [CALL], expectedTimerCallIds: [CALL] }, { code: "AUTO_CODEX_CALL_NOT_PREPARED" });
});

test("malformed, wrong, future-stage, retried, or unknown metadata cannot become preparation pending", async t => {
  const f = await diskFixture(t), m = f.meta();
  for (const patch of [{ schemaVersion: 2 }, { callId: NEXT }, { stageId: STAGES[1] }, { model: { id: "other" } },
    { channel: "manual" }, { releaseFingerprint: OTHER }, { status: "unknown" }, { status: "sent_after_stop" },
    { notSent: true }, { resolution: { kind: "retry" } }, { plan: { resendOf: { callId: NEXT } } }]) {
    await f.write(`calls/${CALL}/meta.json`, { ...m, ...patch });
    await rejectReadOnly(f, undefined, /mechanical Auto boundary/);
  }
  await f.write(`calls/${CALL}/meta.json`, Buffer.from("{ invalid engineering metadata"));
  await rejectReadOnly(f, undefined, SyntaxError);
});

test("prepared dispatch has no sent, receipt, or ended evidence; invalid records remain strict failures", async t => {
  const f = await diskFixture(t), m = f.meta("prepared");
  for (const patch of [{ sentWith: { at: new Date().toISOString(), releaseFingerprint: SHA } }, { receipt: {} }, { endedAt: new Date().toISOString() }]) {
    await f.write(`calls/${CALL}/meta.json`, { ...m, ...patch });
    await rejectReadOnly(f, undefined, { code: "AUTO_CODEX_CALL_NOT_PREPARED" });
  }
});

test("missing first timer never conceals sent identity, invalid/future time, receipt, or the original sent-time cap", async t => {
  const f = await diskFixture(t), m = f.meta();
  for (const patch of [{ sentWith: { ...m.sentWith, releaseFingerprint: OTHER } }, { sentWith: null },
    { receipt: {} }, { endedAt: new Date().toISOString() }]) {
    await f.write(`calls/${CALL}/meta.json`, { ...m, ...patch });
    await rejectReadOnly(f, undefined, { code: "AUTO_CODEX_CALL_NOT_SENT" });
  }
  for (const at of ["not-a-date", new Date(Date.now() + 60_000).toISOString()]) {
    await f.write(`calls/${CALL}/meta.json`, { ...m, sentWith: { ...m.sentWith, at } });
    await rejectReadOnly(f, undefined, { code: "AUTO_CODEX_TIMER_UNKNOWN_ENDED_OR_EXTENDED" });
  }
  await f.write(`calls/${CALL}/meta.json`, f.meta("sent", CALL, STAGES[0], new Date(Date.now() - 5_280_001).toISOString()));
  await rejectReadOnly(f, undefined, { code: "AUTO_CODEX_DEADLINE_EXHAUSTED" });
});

test("an observed ended, extended, mismatched, or expired engine timer is never preparation pending", async t => {
  const f = await diskFixture(t), m = f.meta(), original = f.timer(m);
  await f.write(`calls/${CALL}/meta.json`, m);
  for (const patch of [{ ended: "failed", endedAt: new Date().toISOString() }, { ended: "answered", endedAt: new Date().toISOString() },
    { extensions: [{ additionalSeconds: 1800 }] }, { callId: NEXT }, { timeoutMs: 1_800_000 }, { schemaVersion: 2 }]) {
    await f.write(`service/timers/${CALL}.json`, { ...original, ...patch });
    await rejectReadOnly(f, undefined, /mechanical Auto boundary/);
  }
  const stale = f.meta("sent", CALL, STAGES[0], new Date(Date.now() - 5_280_001).toISOString());
  await f.write(`calls/${CALL}/meta.json`, stale); await f.write(`service/timers/${CALL}.json`, f.timer(stale));
  await rejectReadOnly(f, undefined, { code: "AUTO_CODEX_DEADLINE_EXHAUSTED" });
});

test("Stop, Pause, Auto-off, technical pause, and external abort interrupt preparation without changing the task", async t => {
  const f = await diskFixture(t);
  assert.equal((await observeReadOnly(f)).ready, false);
  for (const control of [f.ctl({ request: "stop" }), f.ctl({ request: "pause" }), f.ctl({ auto: false })]) {
    await f.write("control.json", control);
    await rejectReadOnly(f, undefined, /mechanical Auto boundary/);
  }
  await f.write("control.json", f.ctl());
  await f.write("run/state.json", f.state(CALL, [], { machine: { kind: "technical_pause", reason: "neutral pause" } }));
  await rejectReadOnly(f, undefined, /mechanical Auto boundary/);
  await f.write("run/state.json", f.state());
  const controller = new AbortController(); controller.abort();
  await rejectReadOnly(f, { signal: controller.signal }, { code: "AUTO_CODEX_INTERRUPTED" });
});

test("task/source, stage, and prefix drift stay fail closed during preparation", async t => {
  const f = await diskFixture(t), baseline = (await observeReadOnly(f)).source;
  await f.write("task.json", { taskId: TASK, createdReleaseFingerprint: SHA, changedIdentity: true });
  await rejectReadOnly(f, { expectedSource: baseline }, { code: "AUTO_CODEX_SOURCE_CHANGED" });
  await f.write("task.json", { taskId: TASK, createdReleaseFingerprint: SHA });
  for (const patch of [{ position: { stageId: STAGES[1], delivered: [], inherited: [] } },
    { position: { stageId: null, delivered: [STAGES[1], STAGES[0]], inherited: [] } },
    { openCall: { callId: CALL, stageId: STAGES[1] } }]) {
    await f.write("run/state.json", f.state(CALL, [], patch));
    await rejectReadOnly(f, { expectedSource: baseline }, /mechanical Auto boundary/);
  }
});

const snapshot = extra => ({ stop: false, controlRequest: "none", auto: true, stopped: false, historyFailure: false, lock: false, intents: false,
  machineKind: "executing", activity: "model_call", machineReason: null, requests: [], actions: [{ action: "intake" }],
  openCallId: CALL, stageId: STAGES[0], currentStatus: null, epoch: 1, dispatchedInEpoch: 0,
  deliveredPrefix: [], deliveredCount: 0, stageCount: STAGES.length, head: { records: 1, sha256: SHA, runSha256: SHA }, ...extra });
const POLICY_ROOT = path.join(os.tmpdir(), "auto-preparation-policy-not-created");

test("verified preparation DTOs decide only wait, with no intake or author admission", () => {
  for (const [kind, currentStatus] of [["metadata", null], ["dispatch", "prepared"], ["timer", "sent"]]) {
    const result = decideAuto(snapshot({ currentStatus, preparationPending: pending(POLICY_ROOT, CALL, STAGES[0], kind) }));
    assert.equal(result.action, "wait");
  }
  assert.equal(decideAuto(snapshot({ actions: [], preparationPending: pending(POLICY_ROOT) })).action, "wait");
});

test("forged/mismatched preparation DTOs, queued work, unsupported state/actions, or Stop cannot receive a wait permit", () => {
  const p = pending(POLICY_ROOT), valid = snapshot({ preparationPending: p });
  for (const patch of [{ preparationPending: {} }, { preparationPending: [] }, { preparationPending: true },
    { preparationPending: { ...p, callId: NEXT } }, { preparationPending: { ...p, stageId: STAGES[1] } },
    { preparationPending: { ...p, kind: "other" } }, { preparationPending: { ...p, path: "relative/meta.json" } },
    { preparationPending: { ...p, path: pendingPath(POLICY_ROOT, NEXT, "metadata") } },
    { preparationPending: { ...p, extra: true } }, { currentStatus: "sent" }, { currentStatus: "received" },
    { activity: "executing_program" }, { machineKind: "waiting_user", machineReason: "between_stages" },
    { machineKind: "technical_pause" }, { openCallId: null }, { stageId: STAGES[1] },
    { requests: [{ label: "req-0001", state: "queued" }] }, { actions: [{ action: "claim", req: "req-0001" }] },
    { actions: [{ action: "rotate" }] }, { historyFailure: true }, { auto: false },
    { stop: true }, { controlRequest: "stop" }, { controlRequest: "pause" }])
    assert.equal(decideAuto({ ...valid, ...patch }).action, "stop", JSON.stringify(patch));
  for (const [kind, currentStatus] of [["timer", "prepared"], ["dispatch", "sent"]])
    assert.equal(decideAuto(snapshot({ currentStatus, preparationPending: pending(POLICY_ROOT, CALL, STAGES[0], kind) })).action, "stop");
});

test("intake recheck admits only the same epoch's intake or a verified preparation deferral", () => {
  const ready = snapshot({ currentStatus: "sent" });
  assert.equal(decideAutoIntake(ready, 1).action, "intake");
  for (const [kind, currentStatus] of [["metadata", null], ["dispatch", "prepared"], ["timer", "sent"]]) {
    const before = snapshot({ currentStatus, preparationPending: pending(POLICY_ROOT, CALL, STAGES[0], kind) });
    assert.equal(decideAutoIntake(before, 1).action, "wait");
  }
  for (const epoch of [0, 2, "1", 1.5, null, undefined])
    assert.throws(() => decideAutoIntake(ready, epoch), { code: "AUTO_CODEX_INTAKE_NOT_ADMITTED" });
  for (const patch of [{ epoch: 2 }, { stop: true }, { controlRequest: "pause" }, { controlRequest: "stop" }, { auto: false },
    { lock: true }, { intents: true }, { stopped: true }, { historyFailure: true }, { machineKind: "technical_pause" },
    { requests: [{ label: "req-0001", state: "queued" }], actions: [{ action: "claim", req: "req-0001" }] },
    { requests: [{ label: "req-0001", state: "dispatched" }] }, { actions: [{ action: "rotate" }] },
    { actions: [{ action: "inspect_codex_launch" }] }, { preparationPending: {} },
    { preparationPending: { ...pending(POLICY_ROOT), callId: NEXT } },
    { preparationPending: pending(POLICY_ROOT, CALL, STAGES[1]) }])
    assert.throws(() => decideAutoIntake({ ...ready, ...patch }, 1), { code: "AUTO_CODEX_INTAKE_NOT_ADMITTED" }, JSON.stringify(patch));
});

const config = extra => ({ schemaVersion: AUTO_CODEX_SCHEMA, mode: "initial", run: path.join(POLICY_ROOT, "run"), instance: path.join(POLICY_ROOT, "instance"),
  task: TASK, epoch: 1, operationId: "preparation-neutral", adapterRoot: path.join(POLICY_ROOT, "adapter"), adapterFingerprint: SHA,
  driverSha256: SHA, nodeSha256: SHA, runSha256: SHA, prepare: { file: path.join(POLICY_ROOT, "prepare.json"), sha256: SHA },
  profile: { file: path.join(POLICY_ROOT, "profile.json"), sha256: SHA }, releaseFingerprint: SHA, commit: "c".repeat(40), ...extra });

// This mechanical fake checks coordinator ordering only. It cannot qualify
// Native/API execution, production acceptance, or scientific quality.
function loopFixture({ persistent = false, waitHook = null } = {}) {
  const events = [], external = new AbortController(), state = { epoch: 0, auto: false, index: 0, phase: 0, active: null,
    requests: [], prefix: [], claims: 0, ticks: 0, kind: "waiting_user", reason: "not_started",
    budget: Object.freeze({ schemaVersion: 1, modelId: MODEL, requestLimit: 23, roundCap: 8 }) };
  const event = (name, ...args) => events.push([name, ...args]);
  const id = () => persistent && state.index === 1 ? `call-${String(100 + state.ticks).padStart(8, "0")}-4444-4444-8444-444444444444` : state.index === 0 ? CALL : NEXT;
  const api = {
    async prepare() { event("prepare"); }, async acquire() { event("acquire"); },
    async snapshot() {
      event("snapshot"); const done = state.index === STAGES.length, open = state.auto && !done ? id() : null;
      const currentStatus = state.phase >= 2 ? "sent" : state.phase === 1 ? "prepared" : null;
      return snapshot({ epoch: state.epoch, auto: state.auto, fresh: !state.auto && state.epoch === 0,
        machineKind: done ? "flow_complete" : state.kind, machineReason: state.reason, openCallId: open,
        stageId: done ? null : STAGES[state.index], currentStatus: open ? currentStatus : null,
        requests: state.requests.map(item => ({ ...item })), dispatchedInEpoch: state.claims, budget: state.budget,
        actions: state.active?.state === "queued" ? [{ action: "claim", req: state.active.label }] : [{ action: "intake" }],
        deliveredPrefix: state.prefix.slice(), deliveredCount: state.prefix.length,
        head: { records: 1 + state.index * 5 + state.ticks, sha256: SHA, runSha256: SHA }, requestCount: state.ticks,
        ...(open && state.phase < 3 ? { preparationPending: pending(POLICY_ROOT, open, STAGES[state.index], state.phase === 0 ? "metadata" : state.phase === 1 ? "dispatch" : "timer") } : {}) });
    },
    async begin() { event("begin"); state.epoch += 1; },
    async markAutoIntent() { event("markAutoIntent"); },
    async autoOn() { event("autoOn"); state.auto = true; state.kind = "executing"; state.reason = null; return { accepted: true, seq: 3, action: "auto-on" }; },
    async markAutoResult() { event("markAutoResult"); },
    async firstCall() { event("firstCall"); assert.equal(state.phase, 3, "sent metadata alone cannot qualify first timer"); },
    async deployment() { event("deployment"); },
    async intake() {
      event("intake"); assert.equal(state.phase, 3, "preparation observation cannot admit intake");
      const item = { label: `req-${String(state.index + 1).padStart(4, "0")}`, state: "queued", claims: 0 };
      state.requests.push(item); state.active = item; return { queued: 1, skipped: 0 };
    },
    async admit(req, phase) { event("admit", req, phase); assert.equal(state.phase, 3); return { deadlineAt: new Date(Date.now() + 60_000).toISOString(), deadlineAtMs: Date.now() + 60_000, launchTimeoutMs: 60_000 }; },
    async claim(req) { event("claim", req); state.claims += 1; state.active.state = "dispatched"; state.active.claims = 1; return { claimed: true, dispatchedInEpoch: state.claims, spawn: { claimToken: "neutral", prompt: "neutral engineering only" } }; },
    async reserve(req) { event("reserve", req); return { startAllowed: true, alreadyReserved: false }; },
    async watch(req) { event("watch", req); return { signal: new AbortController().signal, close: async () => event("watchClose", req) }; },
    async launch(req) { event("launch", req); return { passed: true }; },
    async publish(req) { event("publish", req); state.active.state = "published"; return { published: true, answerSha256: SHA, answerBytes: 12 }; },
    async uptake(req) { event("uptake", req); return { status: "received", sha256: SHA, callId: id(), stageId: STAGES[state.index], planPurpose: "stage", afterToolRound: false, firstClaimAt: "2026-10-14T00:00:00.000Z" }; },
    async audit(req) {
      event("audit", req); state.active.state = "audited"; state.active = null; state.prefix.push(STAGES[state.index]); state.index += 1; state.phase = 0;
      return { verdict: { clean: true, contaminated: false, exactlyOneAuthor: true, delivered: true }, findingCodes: [],
        coverage: { wholeInitialInputObserved: true, evidenceOfWholeReading: null }, delivered: { engineStatus: "received", engineByteIdentical: true, answerSha256: SHA } };
    },
    async finalAudit() { event("finalAudit"); return { passed: true }; },
    async checkpoint(value) { event("checkpoint"); return value; },
    async stoppedCheckpoint() { event("stoppedCheckpoint"); return { auto: state.auto, remoteAutoStopped: false }; },
    async finish(report) { event("finish", report.kind); }, async release() { event("release"); },
    async wait(signal, bound) {
      event("wait", state.index, bound?.deadlineAtMs); assert.equal(signal?.aborted ?? false, false);
      assert.equal(Number.isSafeInteger(bound?.deadlineAtMs), true);
      state.ticks += 1;
      if (waitHook) await waitHook(state, external);
      if (persistent && state.index === 1) await new Promise(resolve => setTimeout(resolve, Math.max(1, Math.min(250, bound.deadlineAtMs - Date.now()))));
      else state.phase += 1;
    },
  };
  return { api, state, events, external, count: name => events.filter(item => item[0] === name).length };
}

test("initial and next-call preparation waits reach ready once, with one Auto-on and exactly one original author per request", async () => {
  const f = loopFixture(), result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "complete"); assert.equal(result.passedUnattended, true); assert.equal(result.scientificQualityEstablished, false);
  assert.equal(f.count("autoOn"), 1); assert.equal(f.count("begin"), 1); assert.equal(f.count("firstCall"), 1);
  for (const name of ["intake", "claim", "reserve", "launch", "publish", "uptake", "audit"]) assert.equal(f.count(name), 2, name);
  assert.equal(f.count("wait"), 6); assert.deepEqual(result.requests.map(item => item.callId), [CALL, NEXT]);
  assert.equal(f.events.some(([name]) => /retry|continue|resume|correction|takeover|autoOff/i.test(name)), false);
  for (const index of [0, 1]) assert.equal(new Set(f.events.filter(item => item[0] === "wait" && item[1] === index).map(item => item[2])).size, 1);
});

test("intake's own recheck sees new preparation and defers without queuing until ready, preserving the budget and original author count", async () => {
  const f = loopFixture(), originalIntake = f.api.intake, budgetBefore = JSON.stringify(f.state.budget);
  let deferred = false;
  f.api.intake = async () => {
    if (deferred) return originalIntake();
    f.events.push(["intakeRecheck"]); f.state.phase = 0;
    const before = await f.api.snapshot(), admission = decideAutoIntake(before, f.state.epoch);
    assert.equal(admission.action, "wait"); assert.equal(f.state.requests.length, 0); assert.equal(f.state.claims, 0);
    deferred = true;
    f.events.push(["intakeDeferred"]);
    return { queued: 0, skipped: 0, recovered: false, observationOnly: true, deferredForPreparation: true, preparationPending: before.preparationPending };
  };
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "complete"); assert.equal(deferred, true); assert.equal(f.count("intakeRecheck"), 1); assert.equal(f.count("intakeDeferred"), 1);
  assert.equal(f.count("autoOn"), 1); assert.equal(f.count("begin"), 1);
  for (const name of ["intake", "claim", "reserve", "launch", "publish", "audit"]) assert.equal(f.count(name), 2, name);
  assert.equal(f.count("wait"), 9); assert.deepEqual(result.requests.map(item => item.callId), [CALL, NEXT]);
  assert.equal(JSON.stringify(f.state.budget), budgetBefore); assert.deepEqual(result.finalBoundary.budget, f.state.budget);
  assert.equal(result.resetsBudgetsOrDeadlines, false); assert.equal(result.automaticRestart, false);
  const deferredAt = f.events.findIndex(item => item[0] === "intakeDeferred"), claimedAt = f.events.findIndex(item => item[0] === "claim");
  assert.ok(deferredAt < claimedAt); assert.equal(f.events.slice(deferredAt, claimedAt).filter(item => item[0] === "wait").length, 3);
  assert.equal(new Set(f.events.filter(item => item[0] === "wait" && item[1] === 0).map(item => item[2])).size, 1);
});

test("persistent next-call preparation stops at the cumulative idle cap even while open-call IDs and counters change", { timeout: 10_000 }, async () => {
  const f = loopFixture({ persistent: true }), started = Date.now();
  const result = await runAutoCodex(config({ idleTimeoutMs: 1000 }), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(result.errorCode, "AUTO_CODEX_IDLE_WAIT_EXHAUSTED");
  assert.equal(f.count("autoOn"), 1); assert.equal(f.count("begin"), 1); assert.equal(f.count("launch"), 1); assert.equal(f.count("intake"), 1);
  assert.equal(result.requests.length, 1); assert.equal(result.resetsBudgetsOrDeadlines, false); assert.equal(result.automaticRestart, false);
  const waits = f.events.filter(item => item[0] === "wait" && item[1] === 1);
  assert.ok(waits.length > 1); assert.equal(new Set(waits.map(item => item[2])).size, 1);
  assert.ok(Date.now() - started >= 1000); assert.ok(Date.now() - started < 5000);
});

test("Stop or abort in first-call preparation prevents first qualification and all author admissions", async () => {
  for (const action of ["stop", "abort"]) {
    const f = loopFixture({ waitHook: async (state, external) => {
      if (state.index !== 0) return;
      if (action === "abort") external.abort();
      else { const original = f.api.snapshot; f.api.snapshot = async () => ({ ...await original(), stop: true, controlRequest: "stop" }); }
    } });
    const result = await runAutoCodex(config(), { api: f.api, signal: f.external.signal });
    assert.equal(result.kind, "stopped");
    assert.equal(result.errorCode, action === "abort" ? "AUTO_CODEX_INTERRUPTED" : "AUTO_CODEX_FIRST_CALL_STOPPED");
    assert.equal(f.count("autoOn"), 1); assert.equal(f.count("begin"), 1); assert.equal(f.count("wait"), 1);
    for (const name of ["firstCall", "deployment", "intake", "claim", "launch"]) assert.equal(f.count(name), 0, name);
  }
});

for (const action of ["stop", "abort"]) test(`${action} during preparation stops promptly before a second intake, claim, or launch`, async () => {
  const f = loopFixture({ waitHook: async (state, external) => {
    if (state.index !== 1) return;
    if (action === "abort") external.abort();
    else { const original = f.api.snapshot; f.api.snapshot = async () => ({ ...await original(), stop: true, controlRequest: "stop" }); }
  } });
  const result = await runAutoCodex(config(), { api: f.api, signal: f.external.signal });
  assert.equal(result.kind, "stopped"); assert.equal(result.errorCode, action === "abort" ? "AUTO_CODEX_INTERRUPTED" : "AUTO_CODEX_STOP_OR_PAUSE");
  for (const name of ["autoOn", "begin", "intake", "claim", "launch", "publish"]) assert.equal(f.count(name), 1, name);
  assert.equal(f.events.filter(item => item[0] === "wait" && item[1] === 1).length, 1);
});
