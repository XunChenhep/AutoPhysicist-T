// No services, sockets, native model processes, scientific bodies, builds or deploys.
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import test from "node:test";
import { AUTO_CODEX_SCHEMA, decideAuto, authorDeadline, validateAutoConfig, readAutoTaskSample, readAutoUptakeSample, waitForAutoUptake, runAutoCodex, createAutoCodexApi, main } from "../../lightweight/blind/auto-codex.mjs";

const SHA = "a".repeat(64), OTHER = "b".repeat(64), TASK = "lw-11111111-1111-4111-8111-111111111111", CALL = "call-22222222-2222-4222-8222-222222222222";
const ROOT = path.join(os.tmpdir(), "auto-codex-neutral-not-created");
const config = extra => ({ schemaVersion: AUTO_CODEX_SCHEMA, mode: "initial", run: path.join(ROOT, "run"), instance: path.join(ROOT, "instance"),
  task: TASK, epoch: 1, operationId: "neutral-01", adapterRoot: path.join(ROOT, "adapter"), adapterFingerprint: SHA,
  driverSha256: SHA, nodeSha256: SHA, runSha256: SHA, prepare: { file: path.join(ROOT, "prepare.json"), sha256: SHA },
  profile: { file: path.join(ROOT, "profile.json"), sha256: SHA }, releaseFingerprint: SHA, commit: "c".repeat(40), ...extra });
const base = extra => ({ stop: false, controlRequest: "none", auto: true, stopped: false, historyFailure: false, lock: false, intents: false,
  machineKind: "executing", activity: "model_call", machineReason: null, requests: [], actions: [{ action: "intake" }],
  openCallId: CALL, currentStatus: "sent", epoch: 1, dispatchedInEpoch: 0, deliveredPrefix: [], deliveredCount: 0, stageCount: 3,
  head: { records: 1, sha256: SHA, runSha256: SHA }, ...extra });
const auditValue = () => ({ verdict: { clean: true, contaminated: false, exactlyOneAuthor: true, delivered: true }, findingCodes: [],
  coverage: { wholeInitialInputObserved: true, evidenceOfWholeReading: null }, delivered: { engineStatus: "received", engineByteIdentical: true, answerSha256: SHA } });
const coded = code => Object.assign(new Error("neutral diagnostic"), { code });

// A stateful mechanical fake, never a substitute for production qualification.
function fixture({ total = 3, afterTool = [false, true, false], rotation = false, hook = {} } = {}) {
  const events = [], state = { index: 0, epoch: rotation ? 1 : 0, auto: rotation, active: null, requests: [], claimed: 0,
    prefix: [], kind: rotation ? "executing" : "waiting_user", reason: rotation ? null : "not_started", head: 1 };
  const external = new AbortController(), watch = new AbortController();
  const event = (name, ...args) => { events.push([name, ...args]); return name === "launch" ? undefined : hook[name]?.(state, ...args); };
  const api = {
    async prepare() { event("prepare"); },
    async acquire() { event("acquire"); },
    async snapshot() {
      event("snapshot");
      return base({ epoch: state.epoch, dispatchedInEpoch: state.claimed, auto: state.auto, machineKind: state.kind, machineReason: state.reason,
        fresh: state.index === 0 && !state.auto && state.epoch === 0 && !state.active && !state.requests.length,
        openCallId: state.kind === "flow_complete" || !state.auto ? null : CALL, currentStatus: state.auto ? "sent" : null,
        requests: state.requests.map(item => ({ ...item })),
        actions: state.active?.state === "queued" ? [{ action: "claim", req: state.active.label }] : [{ action: "intake" }],
        deliveredPrefix: state.prefix.slice(), deliveredCount: state.prefix.length,
        head: { records: state.head, sha256: SHA, runSha256: SHA }, ...hook.snapshotValue?.(state) });
    },
    async begin() { event("begin"); state.epoch += 1; state.claimed = 0; state.head += 1; },
    async markAutoIntent() { event("markAutoIntent"); },
    async autoOn() { event("autoOn"); state.auto = true; state.kind = "executing"; state.reason = null; return { accepted: true, seq: 3, action: "auto-on" }; },
    async markAutoResult() { event("markAutoResult"); },
    async firstCall() { event("firstCall"); },
    async deployment() { event("deployment"); },
    async predecessor() { event("predecessor"); return { autoControl: { accepted: true, seq: 3, action: "auto-on" } }; },
    async intake() {
      event("intake");
      if (state.index >= total) return { queued: 0, skipped: 0 };
      const item = { label: `req-${String(state.index + 1).padStart(4, "0")}`, state: "queued", claims: 0 };
      state.requests.push(item); state.active = item; state.head += 1;
      return { queued: 1, skipped: 0, ...hook.intakeValue?.(state) };
    },
    async admit(req, phase) {
      event("admit", req, phase);
      if (external.signal.aborted || watch.signal.aborted || !state.auto || state.kind === "technical_pause") throw coded("NEUTRAL_ADMISSION_REFUSED");
      return { deadlineAt: new Date(Date.now() + 60_000).toISOString(), deadlineAtMs: Date.now() + 60_000,
        launchTimeoutMs: hook.timeoutMs ?? 60_000 };
    },
    async claim(req) {
      event("claim", req); state.claimed += 1; state.active.state = "dispatched"; state.active.claims = 1; state.head += 1;
      return { claimed: true, label: req, dispatchedInEpoch: state.claimed, spawn: { claimToken: "neutral-claim", prompt: "neutral exact input" }, ...hook.claimValue?.(state) };
    },
    async reserve(req) { event("reserve", req); return { startAllowed: true, alreadyReserved: false, recordDir: "neutral record", ...hook.reserveValue?.(state) }; },
    async watch(req) { event("watch", req); return { signal: watch.signal, close: async () => event("watchClose", req) }; },
    async launch(req, claimed, reserved, bound, signal) {
      event("launch", req);
      if (hook.launch) return hook.launch(state, signal);
      assert.equal(claimed.spawn.claimToken, "neutral-claim"); assert.equal(bound.launchTimeoutMs, 60_000); assert.equal(signal.aborted, false);
      event("nativeStarted", req); return { passed: true };
    },
    async retainFailure(req) { event("retainFailure", req); },
    async notifyFailure(req) { event("notifyFailure", req); return { notified: true, code: "BLIND_AUTHOR_TERMINAL_FAILED" }; },
    async publish(req) { event("publish", req); state.active.state = "published"; state.head += 1; return { published: true, answerSha256: SHA, answerBytes: 12 }; },
    async uptake(req) {
      event("uptake", req);
      return { status: "received", sha256: SHA, callId: CALL, stageId: `neutral_stage_${Math.floor(state.index / 2) + 1}`,
        planPurpose: "stage", afterToolRound: Boolean(afterTool[state.index]), firstClaimAt: "2026-10-11T00:00:00Z", ...hook.uptakeValue?.(state) };
    },
    async audit(req) {
      event("audit", req); state.active.state = "audited"; state.active = null; state.index += 1; state.head += 1;
      const stage = `neutral_stage_${Math.ceil(state.index / 2)}`;
      if (!state.prefix.includes(stage)) state.prefix.push(stage);
      if (state.index === total) { state.kind = "flow_complete"; state.prefix = ["neutral_stage_1", "neutral_stage_2", "neutral_stage_3"]; }
      return { ...auditValue(), ...hook.auditValue?.(state) };
    },
    async finalAudit() { event("finalAudit"); return { passed: true }; },
    async checkpoint(value) { event("checkpoint"); return value; },
    async stoppedCheckpoint() { event("stoppedCheckpoint"); return { auto: state.auto, remoteAutoStopped: false }; },
    async finish(report) { event("finish", report.kind); },
    async release() { event("release"); },
    async wait() { event("wait"); },
  };
  return { api, state, events, external, watch, count: name => events.filter(item => item[0] === name).length };
}

test("neutral complete loop: single public Auto-on, serial tool followups, exact uptake SHA, no other workflow controls", async () => {
  const f = fixture(), result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "complete"); assert.equal(result.passedUnattended, true); assert.equal(result.scientificQualityEstablished, false);
  assert.equal(f.count("autoOn"), 1); assert.equal(f.count("launch"), 3); assert.equal(f.count("publish"), 3); assert.equal(f.count("audit"), 3);
  assert.deepEqual(result.requests.map(item => item.afterToolRound), [false, true, false]);
  assert.ok(result.requests.every(item => item.wholeInitialInputObserved && item.semanticReadingEstablished === null && item.answerSha256 === SHA));
  assert.ok(f.events.findIndex(item => item[0] === "firstCall") < f.events.findIndex(item => item[0] === "claim"));
  for (const req of result.requests.map(item => item.req)) assert.deepEqual(f.events.filter(item => item[0] === "admit" && item[1] === req).map(item => item[2]), ["claim", "reserve", "launch", "publish"]);
  assert.equal(f.events.some(item => /continue|resume|retry|takeover|break.?lock/i.test(item[0])), false);
});

test("exactly five clean requests return rotation, not completion/restart or a sixth launch", async () => {
  const f = fixture({ total: 9 }), result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "rotation"); assert.equal(result.passedUnattended, false); assert.equal(result.automaticRestart, false);
  assert.equal(result.requests.length, 5); assert.equal(f.count("launch"), 5); assert.equal(f.count("begin"), 1); assert.equal(f.count("autoOn"), 1);
});

test("explicit new-process rotation starts next epoch without another Auto-on", async () => {
  const f = fixture({ total: 6, rotation: true });
  const result = await runAutoCodex(config({ mode: "rotation", epoch: 2, predecessor: { file: path.join(ROOT, "prior.json"), sha256: SHA } }), { api: f.api });
  assert.equal(result.kind, "rotation"); assert.equal(f.count("predecessor"), 1); assert.equal(f.count("begin"), 1); assert.equal(f.count("autoOn"), 0);
});

for (const patch of [
  { controlRequest: "stop" }, { controlRequest: "pause" }, { auto: false }, { machineKind: "technical_pause" },
  { machineKind: "waiting_user", machineReason: "stop_boundary" }, { machineKind: "waiting_user", machineReason: "user_paused" },
  { lock: true }, { intents: true }, { historyFailure: true }, { stopped: true }, { activity: "awaiting_manual" },
  { requests: [{ label: "req-0001", state: "dispatched" }] }, { requests: [{ label: "req-0001", state: "published" }] },
  { actions: [{ action: "inspect_codex_launch" }] }, { actions: [{ action: "wait_or_redispatch" }] },
]) test(`pure decider refuses ${JSON.stringify(patch)}`, () => assert.equal(decideAuto(base(patch)).action, "stop"));

test("initial pre-existing claim/reservation is refused before Auto-on or any launch", async () => {
  const f = fixture({ hook: { snapshotValue: () => ({ fresh: false, historyFailure: true, requests: [{ label: "req-0001", state: "dispatched" }] }) } });
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("autoOn"), 0); assert.equal(f.count("claim"), 0); assert.equal(f.count("launch"), 0);
});

test("already aborted coordinator cannot begin or send Auto-on", async () => {
  const f = fixture(); f.external.abort();
  const result = await runAutoCodex(config(), { api: f.api, signal: f.external.signal });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("prepare"), 0); assert.equal(f.count("begin"), 0); assert.equal(f.count("autoOn"), 0);
});

test("interrupt during profile prepare or initial begin prevents the sole Auto-on", async () => {
  for (const where of ["prepare", "begin", "markAutoIntent"]) {
    const f = fixture(); f.api[where] = async () => { f.events.push([where]); f.external.abort(); };
    const result = await runAutoCodex(config(), { api: f.api, signal: f.external.signal });
    assert.equal(result.kind, "stopped"); assert.equal(f.count("autoOn"), 0); assert.equal(f.count("launch"), 0);
  }
});

for (const where of ["claim", "reserve", "launch", "publish", "uptake", "audit"]) test(`one immutable attempt: ${where} exception stops without retry`, async () => {
  const f = fixture({ hook: { [where]: () => { throw coded(`NEUTRAL_${where.toUpperCase()}_FAILURE`); } } });
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(result.passedUnattended, false); assert.ok(f.count("launch") <= 1);
  assert.equal(f.count(where), 1); assert.equal(f.count("begin"), 1); assert.equal(f.count("autoOn"), 1);
  if (where === "launch") assert.equal(f.count("publish"), 0);
});

test("known failed native completion retains failure once, never publishes/relaunches", async () => {
  const f = fixture({ hook: { launch: async () => ({ passed: false }) } }), result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("launch"), 1); assert.equal(f.count("retainFailure"), 1); assert.equal(f.count("publish"), 0);
  assert.equal(f.count("notifyFailure"), 1); assert.equal(result.failureNotification.notified, true);
  assert.equal(result.errorCode, "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED");
});

test("technical notification errors stay secondary to the failed author and never repeat the launch", async () => {
  const f = fixture({ hook: { launch: async () => ({ passed: false }), notifyFailure: () => { throw coded("NEUTRAL_NOTIFY_REFUSED"); } } });
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.errorCode, "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED");
  assert.deepEqual(result.failureNotification, { notified: false, code: "NEUTRAL_NOTIFY_REFUSED" });
  assert.equal(f.count("launch"), 1); assert.equal(f.count("notifyFailure"), 1); assert.equal(f.count("publish"), 0);
});

test("failed author with Stop or unretained evidence does not notify the relay", async () => {
  for (const stopped of [true, false]) {
    const f = fixture({ hook: { launch: async () => ({ passed: false }) } });
    if (stopped) f.api.launch = async () => { f.external.abort(); return { passed: false }; };
    else f.api.retainFailure = async () => { throw coded("NEUTRAL_REJECTION_UNPROVEN"); };
    const result = await runAutoCodex(config(), { api: f.api, signal: f.external.signal });
    assert.equal(result.errorCode, "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED");
    assert.equal(f.count("notifyFailure"), 0); assert.equal(f.count("publish"), 0);
  }
});

test("Stop after native completion closes local watcher but does not relay clean answer", async () => {
  const f = fixture(); f.api.launch = async () => { f.events.push(["launch"]); f.external.abort(); return { passed: true }; };
  const result = await runAutoCodex(config(), { api: f.api, signal: f.external.signal });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("publish"), 0); assert.equal(f.count("retainFailure"), 0); assert.equal(f.count("watchClose"), 1);
});

test("watch Stop during preflight prohibits actual author entry", async () => {
  const f = fixture(); f.api.watch = async () => { f.watch.abort(); return { signal: f.watch.signal, close: async () => f.events.push(["watchClose"]) }; };
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("launch"), 0); assert.equal(f.count("publish"), 0);
});

test("absolute Abort cap includes async native launch preflight; expired preflight cannot spawn", async () => {
  const f = fixture({ hook: { timeoutMs: 1, launch: async (state, signal) => {
    await new Promise(resolve => setTimeout(resolve, 12));
    assert.equal(signal.aborted, true); return { passed: false };
  } } });
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("nativeStarted"), 0); assert.equal(f.count("publish"), 0);
});

test("received uptake different SHA is a strict stop before audit/next author", async () => {
  const f = fixture({ hook: { uptakeValue: () => ({ sha256: OTHER }) } }), result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.errorCode, "AUTO_CODEX_UPTAKE_DIFFERS"); assert.equal(f.count("audit"), 0); assert.equal(f.count("launch"), 1);
});

test("formal native coverage failure stops even if engine received the bytes", async () => {
  const f = fixture({ hook: { auditValue: () => ({ coverage: { wholeInitialInputObserved: false } }) } }), result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(f.count("launch"), 1); assert.equal(result.requests.length, 0);
});

for (const total of [3, 9]) test(`checkpoint drift after ${total === 3 ? "final" : "rotation"} cannot claim completion/rotation`, async () => {
  const f = fixture({ total, hook: { checkpoint: () => { throw coded("NEUTRAL_CHECKPOINT_DRIFT"); } } });
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "stopped"); assert.equal(result.passedUnattended, false); assert.equal(result.errorCode, "NEUTRAL_CHECKPOINT_DRIFT");
});

test("claim/reservation orphan completion never permits a second author", async () => {
  for (const hook of [{ claimValue: () => ({ claimed: false, alreadyClaimed: true }) }, { claimValue: () => ({ completedInterruptedClaim: true }) },
    { reserveValue: () => ({ startAllowed: false, alreadyReserved: true }) }]) {
    const f = fixture({ hook }), result = await runAutoCodex(config(), { api: f.api });
    assert.equal(result.kind, "stopped"); assert.equal(f.count("launch"), 0);
  }
});

test("actual timer uses earlier sent-time cap, remains unextended and unended", () => {
  const now = Date.parse("2026-10-11T00:10:00Z"), sent = "2026-10-11T00:00:00Z", start = "2026-10-11T00:00:01Z";
  const meta = { callId: CALL, status: "sent", channel: "api", releaseFingerprint: SHA, sentWith: { at: sent, releaseFingerprint: SHA } };
  const timer = { schemaVersion: 1, callId: CALL, startedAt: start, deadlineAt: "2026-10-11T01:30:01Z", timeoutMs: 5_400_000, extensions: [], endedAt: null, ended: null };
  const result = authorDeadline(meta, timer, { now, release: SHA });
  assert.equal(result.deadlineAt, "2026-10-11T01:30:00.000Z"); assert.equal(result.launchTimeoutMs, 4_680_000);
  for (const patch of [{ endedAt: sent }, { ended: "answered" }, { ended: undefined }, { endedAt: undefined }, { extensions: [{ additionalSeconds: 1800 }] },
    { deadlineAt: "2026-10-11T02:00:00Z" }, { timeoutMs: 1_800_000 }, { callId: "call-33333333-3333-4333-8333-333333333333" }, { schemaVersion: 2 }])
    assert.throws(() => authorDeadline(meta, { ...timer, ...patch }, { now, release: SHA }), /mechanical Auto boundary/);
  assert.throws(() => authorDeadline(meta, timer, { now: Date.parse("2026-10-11T01:28:00Z"), release: SHA }), { code: "AUTO_CODEX_DEADLINE_EXHAUSTED" });
  assert.throws(() => authorDeadline({ ...meta, status: "unknown" }, timer, { now, release: SHA }), { code: "AUTO_CODEX_CALL_NOT_SENT" });
});

test("fixed CLI/config has no route for API injection, retry, model or implicit execution", async () => {
  validateAutoConfig(config());
  for (const patch of [{ model: "other" }, { api: {} }, { retry: true }, { takeover: true }, { mode: "resume" }, { driverSha256: "bad" },
    { epoch: 0 }, { operationId: "../overwrite" }, { run: path.join(ROOT, "instance", "nested") }]) assert.throws(() => validateAutoConfig(config(patch)));
  for (const argv of [[], ["--config", path.join(ROOT, "none")], ["--execute", "--config", "relative.json"], ["--execute", "--config", path.join(ROOT, "none"), "--api", "fake"]])
    await assert.rejects(main(argv), { code: "AUTO_CODEX_EXPLICIT_EXECUTION_REQUIRED" });
});

test("production API constructor exposes the existing mechanical gates without I/O, controls or recovery mode", () => {
  const api = createAutoCodexApi(config());
  assert.deepEqual(Object.keys(api), ["prepare", "acquire", "snapshot", "begin", "markAutoIntent", "autoOn", "markAutoResult", "predecessor",
    "firstCall", "deployment", "intake", "admit", "claim", "reserve", "watch", "launch", "publish", "retainFailure", "notifyFailure", "uptake", "audit",
    "finalAudit", "supervisionSchema", "checkpointControl", "reconnectControl", "checkpoint", "stoppedCheckpoint", "finish", "release", "wait"]);
  assert.ok(Object.values(api).every(value => typeof value === "function"));
  assert.equal(Object.hasOwn(api, "resume"), false); assert.equal(Object.hasOwn(api, "redispatch"), false);
});

// Real, temporary file trees exercise the exact production read API. Race tests
// coordinate real closes and writes, never substitute read bytes or sample results.
// No copied task, HTTP request, author body or native launcher is used here.
const NEXT_CALL = "call-33333333-3333-4333-8333-333333333333";
async function diskFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "auto-codex-disk-"));
  t.after(async () => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^auto-codex-disk-/);
    await fs.rm(root, { recursive: true, force: true });
  });
  const stages = ["neutral_stage_1", "neutral_stage_2"], modelId = "blind-relay/neutral-codex";
  const write = async (relative, value) => {
    const target = path.join(root, relative); await fs.mkdir(path.dirname(target), { recursive: true });
    // Engine metadata publication is whole-file replacement, not partial JSON.
    const temporary = `${target}.neutral-partial`;
    await fs.writeFile(temporary, JSON.stringify(value));
    // Match FileRunStore's bounded Windows sharing-violation publication policy.
    // Never unlink the destination or repeat a workflow/model operation.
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
    position: { stageId: stages[delivered.length] ?? null, delivered, inherited: [] }, openCall: open ? { callId: open, stageId: stages[delivered.length] } : null, ...patch });
  const ctl = patch => ({ schemaVersion: 1, auto: true, request: "none", modelId, ...patch });
  const meta = (id = CALL, stage = stages[0], status = "sent") => ({ schemaVersion: 1, callId: id, stageId: stage, status, channel: "api",
    model: { id: modelId }, releaseFingerprint: SHA, sentWith: { at: new Date().toISOString(), releaseFingerprint: SHA } });
  const timer = value => ({ schemaVersion: 1, callId: value.callId, startedAt: value.sentWith.at,
    deadlineAt: new Date(Date.parse(value.sentWith.at) + 5_400_000).toISOString(), timeoutMs: 5_400_000, extensions: [], endedAt: null, ended: null });
  await write("task.json", { taskId: TASK, createdReleaseFingerprint: SHA });
  await write("run/state.json", state()); await write("control.json", ctl());
  const sample = extra => readAutoTaskSample({ taskRoot: root, task: TASK, releaseFingerprint: SHA, modelId, stages, pendingWaitMs: 500, pollMs: 5, ...extra });
  return { root, write, state, ctl, meta, timer, stages, sample };
}

const ORIGIN_TASK = "lw-55555555-5555-4555-8555-555555555555";
const LINK_ID = "66666666-6666-4666-8666-666666666666";
async function linkedDiskFixture(t) {
  const f = await diskFixture(t), at = "2026-10-11T00:00:00.000Z";
  const stages = Array.from({ length: 25 }, (_, index) => `neutral_stage_${index + 1}`), inherited = stages.slice(0, 16);
  const identity = { taskId: TASK, flowId: "autophysicist-lightweight", createdReleaseFingerprint: SHA, createdAt: at,
    linkedFrom: { taskId: ORIGIN_TASK, boundaryStageId: inherited.at(-1) } };
  const intent = { schemaVersion: 1, linkId: LINK_ID, status: "completed", taskId: TASK, originTaskId: ORIGIN_TASK,
    boundaryStageId: inherited.at(-1), requestedAt: at, completedAt: at };
  const inheritance = { schemaVersion: 1, kind: "autophysicist-lightweight-inheritance", taskId: TASK, createdAt: at,
    origin: { taskId: ORIGIN_TASK }, boundary: { stageId: inherited.at(-1), stageNumber: inherited.length },
    inheritedStages: inherited.map((stageId, index) => ({ stageId, stageNumber: index + 1, status: "historical judgement, awaiting review" })) };
  const state = (open = null, delivered = [], patch = {}) => ({ schemaVersion: 1, identityUnverifiedAccepted: false, requestShape: "full",
    machine: open ? { kind: "executing", activity: "model_call" } : { kind: "waiting_user", reason: delivered.length ? "between_stages" : "linked_run_created" },
    position: { stageId: stages[inherited.length + delivered.length] ?? null, delivered, inherited: inherited.slice() },
    openCall: open ? { callId: open, stageId: stages[inherited.length + delivered.length] } : null, ...patch });
  await f.write("task.json", identity); await f.write("run/link-intent.json", intent); await f.write("inherited/inheritance.json", inheritance);
  await f.write("run/state.json", state()); await f.write("control.json", f.ctl({ auto: false }));
  const sample = extra => readAutoTaskSample({ taskRoot: f.root, task: TASK, releaseFingerprint: SHA, modelId: f.ctl().modelId,
    stages, pendingWaitMs: 500, pollMs: 5, ...extra });
  return { ...f, stages, inherited, identity, intent, inheritance, state, sample };
}

test("production linked sampler: completed boundary16 starts at total offset17, with zero own calls/stages and no scientific-pass gate", async t => {
  const f = await linkedDiskFixture(t), result = await f.sample();
  assert.equal(result.source.kind, "linked"); assert.deepEqual(result.source.inheritedPrefix, f.inherited);
  assert.equal(result.state.position.stageId, f.stages[16]); assert.deepEqual(result.state.position.delivered, []);
  assert.deepEqual(result.calls, []); assert.equal(result.ctl.auto, false); assert.equal(result.state.machine.reason, "linked_run_created");
  assert.equal(result.observationOnly, true);
});

test("production linked sampler: actual first open call and next own delivery preserve inherited offset and own call history", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source, first = f.meta(CALL, f.stages[16]);
  await f.write("control.json", f.ctl()); await f.write("run/state.json", f.state(CALL));
  const writer = (async () => { await new Promise(resolve => setTimeout(resolve, 15));
    await f.write(`calls/${CALL}/meta.json`, first); await f.write(`service/timers/${CALL}.json`, f.timer(first)); })();
  const current = await f.sample({ expectedSource: baseline }); await writer;
  assert.equal(current.current.stageId, f.stages[16]); assert.equal(current.currentTimer.callId, CALL);
  await f.write(`calls/${CALL}/meta.json`, { ...first, status: "received" });
  const next = f.meta(NEXT_CALL, f.stages[17]); await f.write(`calls/${NEXT_CALL}/meta.json`, next);
  await f.write(`service/timers/${NEXT_CALL}.json`, f.timer(next)); await f.write("run/state.json", f.state(NEXT_CALL, [f.stages[16]]));
  const advanced = await f.sample({ expectedSource: baseline, expectedCallIds: [CALL] });
  assert.equal(advanced.state.position.stageId, f.stages[17]); assert.deepEqual(advanced.state.position.delivered, [f.stages[16]]);
  assert.deepEqual(advanced.source.inheritedPrefix, f.inherited); assert.equal(advanced.calls.find(item => item.callId === CALL).status, "received");
  await f.write("run/state.json", f.state(null, f.stages.slice(16), { machine: { kind: "flow_complete" } }));
  const complete = await f.sample({ expectedSource: baseline, scope: "current" });
  assert.equal(complete.state.position.stageId, null); assert.equal(complete.state.position.inherited.length + complete.state.position.delivered.length, 25);
});

test("linked initial pure policy permits exactly one initial Auto-on, but never a later linked wait or unqualified receipt DTO", async () => {
  const initial = base({ auto: false, openCallId: null, machineKind: "waiting_user", machineReason: "linked_run_created", fresh: true,
    sourceKind: "linked", inheritedPrefix: Array.from({ length: 16 }, (_, index) => `neutral_stage_${index + 1}`) });
  assert.equal(decideAuto(initial, { starting: true }).action, "auto-on");
  assert.equal(decideAuto(initial).action, "stop");
  for (const patch of [{ sourceKind: "fresh" }, { fresh: false }, { auto: true }, { controlRequest: "pause" }])
    assert.equal(decideAuto({ ...initial, ...patch }, { starting: true }).action, "stop");
  const f = fixture({ hook: { snapshotValue: state => state.index === 0 && !state.auto ? { sourceKind: "linked", machineReason: "linked_run_created" } : {} } });
  const result = await runAutoCodex(config(), { api: f.api });
  assert.equal(result.kind, "complete"); assert.equal(f.count("autoOn"), 1); assert.equal(f.count("launch"), 3);
  assert.equal(result.scientificQualityEstablished, false);
});

test("production linked sampler: invalid, reordered or drifted inherited/own prefix and stage offsets refuse", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source;
  for (const position of [
    { stageId: f.stages[0], inherited: f.inherited, delivered: [] },
    { stageId: f.stages[16], inherited: [...f.inherited.slice(0, 15), f.stages[0]], delivered: [] },
    { stageId: f.stages[17], inherited: f.inherited, delivered: [f.stages[0]] },
    { stageId: f.stages[18], inherited: f.inherited, delivered: [f.stages[17], f.stages[16]] },
    { stageId: f.stages[15], inherited: f.inherited.slice(0, 15), delivered: [] },
  ]) {
    await f.write("run/state.json", f.state(null, [], { position }));
    await assert.rejects(f.sample({ expectedSource: baseline }), /mechanical Auto boundary/);
  }
});

test("production linked sampler: pending, malformed, mismatched or future creation receipts are never initial qualification", async t => {
  const f = await linkedDiskFixture(t);
  for (const patch of [{ status: "pending" }, { linkId: "not-a-uuid" }, { originTaskId: TASK }, { boundaryStageId: f.stages[0] },
    { completedAt: "2026-10-12T00:00:00.000Z" }, { extra: true }]) {
    await f.write("run/link-intent.json", { ...f.intent, ...patch }); await assert.rejects(f.sample(), /mechanical Auto boundary/);
  }
  await f.write("run/link-intent.json", f.intent);
  for (const patch of [{ taskId: ORIGIN_TASK }, { origin: { taskId: TASK } }, { inheritedStages: f.inheritance.inheritedStages.slice(1) },
    { boundary: { stageId: f.inherited.at(-1), stageNumber: 15 } }, { createdAt: "not-a-time" }]) {
    await f.write("inherited/inheritance.json", { ...f.inheritance, ...patch }); await assert.rejects(f.sample(), /mechanical Auto boundary/);
  }
  await f.write("inherited/inheritance.json", f.inheritance);
  const future = new Date(Date.now() + 60_000).toISOString();
  await f.write("task.json", { ...f.identity, createdAt: future });
  await f.write("run/link-intent.json", { ...f.intent, requestedAt: future, completedAt: future });
  await f.write("inherited/inheritance.json", { ...f.inheritance, createdAt: future });
  await assert.rejects(f.sample(), { code: "AUTO_CODEX_LINK_CREATION_INVALID" });
  await f.write("task.json", f.identity); await f.write("run/link-intent.json", f.intent); await f.write("inherited/inheritance.json", f.inheritance);
  await fs.unlink(path.join(f.root, "run/link-intent.json")); await assert.rejects(f.sample(), { code: "ENOENT" });
});

test("production linked sampler: source receipt/identity drift remains a hard refusal in current-only polling", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source;
  await f.write("task.json", { ...f.identity, unrelatedCreationField: "changed" });
  await assert.rejects(f.sample({ expectedSource: baseline, scope: "current" }), { code: "AUTO_CODEX_SOURCE_CHANGED" });
  await f.write("task.json", f.identity);
  await f.write("inherited/inheritance.json", { ...f.inheritance, laterClaim: "changed" });
  await assert.rejects(f.sample({ expectedSource: baseline, scope: "current" }), { code: "AUTO_CODEX_SOURCE_CHANGED" });
  await f.write("inherited/inheritance.json", f.inheritance);
  await f.write("run/link-intent.json", { ...f.intent, linkId: "77777777-7777-4777-8777-777777777777" });
  await assert.rejects(f.sample({ expectedSource: baseline, scope: "current" }), { code: "AUTO_CODEX_SOURCE_CHANGED" });
});

test("production linked sampler: existing own unknown/resend call cannot hide in inherited history", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source;
  await f.write("control.json", f.ctl()); await f.write("run/state.json", f.state(CALL));
  for (const patch of [{ status: "unknown" }, { plan: { resendOf: { callId: NEXT_CALL } } }, { channel: "manual" }]) {
    await f.write(`calls/${CALL}/meta.json`, { ...f.meta(CALL, f.stages[16]), ...patch });
    await assert.rejects(f.sample({ expectedSource: baseline }), { code: "AUTO_CODEX_CALL_FAILURE_OR_RETRY" });
  }
});

test("production linked sampler: initial admission is zero-own only; historical inherited calls/executions remain read-only material", async t => {
  const f = await linkedDiskFixture(t);
  await f.write(`inherited/calls/${NEXT_CALL}/meta.json`, { historical: true, status: "unknown" });
  await f.write("inherited/run/executions/historical/record.json", { historical: true, failed: true });
  assert.equal((await f.sample({ initialAdmission: true })).source.kind, "linked");
  await f.write(`calls/${CALL}/meta.json`, f.meta(CALL, f.stages[16], "received"));
  await assert.rejects(f.sample({ initialAdmission: true }), { code: "AUTO_CODEX_INITIAL_HAS_HISTORY" });
  await fs.unlink(path.join(f.root, "calls", CALL, "meta.json")); await fs.rmdir(path.join(f.root, "calls", CALL));
  await f.write("run/executions/own/record.json", { own: true });
  await assert.rejects(f.sample({ initialAdmission: true }), { code: "AUTO_CODEX_INITIAL_HAS_HISTORY" });
  await fs.unlink(path.join(f.root, "run/executions/own/record.json")); await fs.rmdir(path.join(f.root, "run/executions/own"));
  await f.write("run/state.json", f.state(null, [f.stages[16]]));
  await assert.rejects(f.sample({ initialAdmission: true }), { code: "AUTO_CODEX_INITIAL_NOT_FRESH" });
  await f.write("run/state.json", f.state()); await f.write("control.json", f.ctl({ auto: false, request: "pause" }));
  await assert.rejects(f.sample({ initialAdmission: true }), { code: "AUTO_CODEX_INITIAL_NOT_FRESH" });
});

test("production linked sampler: immutable receipt drift during a pending first-meta wait is never a composition retry", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source;
  await f.write("control.json", f.ctl()); await f.write("run/state.json", f.state(CALL));
  const writer = (async () => { await new Promise(resolve => setTimeout(resolve, 20));
    await f.write("inherited/inheritance.json", { ...f.inheritance, creationChanged: true }); })();
  await assert.rejects(f.sample({ expectedSource: baseline }), { code: "AUTO_CODEX_SOURCE_CHANGED" }); await writer;
  assert.equal(await fs.readdir(f.root).then(names => names.includes("calls")), false);
});

test("production linked sampler: real crossing old-state/new-next-meta observes a stable own-stage offset, not an early upper-bound refusal", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source, next = f.meta(NEXT_CALL, f.stages[17]);
  await f.write("control.json", f.ctl()); await f.write("run/state.json", f.state(CALL));
  await f.write(`calls/${CALL}/meta.json`, f.meta(CALL, f.stages[16], "received"));
  for (let index = 0; index < 60; index += 1) {
    const id = `call-${String(index + 100).padStart(8, "0")}-4444-4444-8444-444444444444`;
    await f.write(`calls/${id}/meta.json`, f.meta(id, f.stages[16], "received"));
  }
  // Directory publication precedes its metadata; state changes before that
  // next metadata, as the real engine does. All fixtures are neutral records.
  await fs.mkdir(path.join(f.root, "calls", NEXT_CALL));
  const writer = (async () => { await new Promise(resolve => setTimeout(resolve, 5));
    await f.write("run/state.json", f.state(NEXT_CALL, [f.stages[16]]));
    await f.write(`calls/${NEXT_CALL}/meta.json`, next); await f.write(`service/timers/${NEXT_CALL}.json`, f.timer(next)); })();
  let result;
  try { result = await f.sample({ expectedSource: baseline, expectedCallIds: [CALL] }); }
  finally { await writer; }
  assert.equal(result.current.callId, NEXT_CALL); assert.equal(result.current.stageId, f.stages[17]);
  assert.deepEqual(result.source.inheritedPrefix, f.inherited); assert.deepEqual(result.state.position.delivered, [f.stages[16]]);
});

test("production linked sampler: a stable future-stage meta or wrong current-stage meta remains forbidden", async t => {
  const f = await linkedDiskFixture(t), baseline = (await f.sample()).source;
  await f.write("control.json", f.ctl()); await f.write("run/state.json", f.state(CALL));
  await f.write(`calls/${CALL}/meta.json`, f.meta(CALL, f.stages[17], "received"));
  await assert.rejects(f.sample({ expectedSource: baseline }), { code: "AUTO_CODEX_CALL_FAILURE_OR_RETRY" });
  await f.write("run/state.json", f.state(CALL, [f.stages[16]]));
  await f.write(`calls/${CALL}/meta.json`, f.meta(CALL, f.stages[16], "received"));
  await assert.rejects(f.sample({ expectedSource: baseline }), { code: "AUTO_CODEX_CALL_STAGE_CHANGED" });
});

test("production fresh sampler: original zero-prefix initial remains valid; invented inheritance or unreceipted linkedFrom never admits", async t => {
  const f = await diskFixture(t);
  await f.write("run/state.json", f.state(null)); await f.write("control.json", f.ctl({ auto: false }));
  const fresh = await f.sample({ initialAdmission: true });
  assert.equal(fresh.source.kind, "fresh"); assert.deepEqual(fresh.source.inheritedPrefix, []);
  await f.write("run/state.json", f.state(null, [], { position: { inherited: [f.stages[0]], delivered: [], stageId: f.stages[1] } }));
  await assert.rejects(f.sample({ initialAdmission: true }), { code: "AUTO_CODEX_TASK_IDENTITY_OR_PREFIX_CHANGED" });
  await f.write("run/state.json", f.state(null));
  await f.write("task.json", { taskId: TASK, createdReleaseFingerprint: SHA, linkedFrom: { taskId: ORIGIN_TASK, boundaryStageId: f.stages[0] } });
  await assert.rejects(f.sample({ initialAdmission: true }), { code: "AUTO_CODEX_LINK_CREATION_INVALID" });
});

test("production disk sampler: first openCall exists before calls directory/meta/timer; bounded wait returns a full stable sent sample", async t => {
  const f = await diskFixture(t), m = f.meta();
  const writer = (async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    await fs.mkdir(path.join(f.root, "calls", CALL), { recursive: true });
    await new Promise(resolve => setTimeout(resolve, 15));
    await f.write(`calls/${CALL}/meta.json`, m);
    await new Promise(resolve => setTimeout(resolve, 15));
    await f.write(`service/timers/${CALL}.json`, f.timer(m));
  })();
  const result = await f.sample(); await writer;
  assert.equal(result.current.callId, CALL); assert.equal(result.current.status, "sent"); assert.equal(result.currentTimer.callId, CALL);
  assert.ok(result.attempts > 1); assert.equal(result.observationOnly, true);
});

test("production disk sampler: stage handoff waits only for next current metadata, preserving received historical call", async t => {
  const f = await diskFixture(t), old = f.meta(CALL, f.stages[0], "received"), next = f.meta(NEXT_CALL, f.stages[1]);
  await f.write(`calls/${CALL}/meta.json`, old);
  await f.write("run/state.json", f.state(NEXT_CALL, [f.stages[0]]));
  await fs.mkdir(path.join(f.root, "calls", NEXT_CALL));
  const writer = (async () => {
    await new Promise(resolve => setTimeout(resolve, 25));
    await f.write(`calls/${NEXT_CALL}/meta.json`, next);
    await f.write(`service/timers/${NEXT_CALL}.json`, f.timer(next));
  })();
  const result = await f.sample({ expectedCallIds: [CALL] }); await writer;
  assert.deepEqual(result.state.position.delivered, [f.stages[0]]); assert.equal(result.current.callId, NEXT_CALL);
  assert.equal(result.calls.find(item => item.callId === CALL).status, "received");
});

test("production disk sampler: current metadata never arrives => bounded refusal with exact engineering path", async t => {
  const f = await diskFixture(t);
  await fs.mkdir(path.join(f.root, "calls", CALL), { recursive: true });
  await assert.rejects(f.sample({ pendingWaitMs: 20 }), error => error.code === "AUTO_CODEX_CURRENT_METADATA_WAIT_EXHAUSTED"
    && error.readOnlyPath === path.join(f.root, "calls", CALL, "meta.json"));
});

test("production disk sampler: sent metadata before timer creation also waits, not a failed first-call deadline qualification", async t => {
  const f = await diskFixture(t), m = f.meta(); await f.write(`calls/${CALL}/meta.json`, m);
  const writer = (async () => { await new Promise(resolve => setTimeout(resolve, 20)); await f.write(`service/timers/${CALL}.json`, f.timer(m)); })();
  const result = await f.sample(); await writer;
  assert.equal(result.currentTimer.timeoutMs, 5_400_000); assert.ok(result.attempts > 1);
});

test("production disk sampler: missing historical meta / directory is never allowed by current pending exception", async t => {
  const f = await diskFixture(t), m = f.meta();
  await f.write(`calls/${CALL}/meta.json`, m); await f.write(`service/timers/${CALL}.json`, f.timer(m));
  await fs.mkdir(path.join(f.root, "calls", NEXT_CALL));
  await assert.rejects(f.sample(), { code: "AUTO_CODEX_HISTORICAL_META_MISSING" });
  await assert.rejects(f.sample({ expectedCallIds: ["call-44444444-4444-4444-8444-444444444444"] }), { code: "AUTO_CODEX_HISTORICAL_CALL_MISSING" });
});

test("production disk sampler: known current meta disappearance is historical loss, not a new launch window", async t => {
  const f = await diskFixture(t); await fs.mkdir(path.join(f.root, "calls", CALL), { recursive: true });
  await assert.rejects(f.sample({ expectedCallIds: [CALL] }), { code: "AUTO_CODEX_HISTORICAL_META_MISSING" });
});

test("production disk sampler: Pause during pending write interrupts promptly and author/controls remain untouched", async t => {
  const f = await diskFixture(t);
  const writer = (async () => { await new Promise(resolve => setTimeout(resolve, 20)); await f.write("control.json", f.ctl({ request: "pause" })); })();
  await assert.rejects(f.sample(), error => ["AUTO_CODEX_CURRENT_META_MISSING", "AUTO_CODEX_SAMPLE_INTERRUPTED"].includes(error.code));
  await writer;
  assert.equal(await fs.readdir(f.root).then(names => names.includes("auto-codex")), false);
});

test("production disk sampler: unknown existing call is refused while another current meta is pending", async t => {
  const f = await diskFixture(t); await f.write(`calls/${NEXT_CALL}/meta.json`, f.meta(NEXT_CALL, f.stages[0], "unknown"));
  await assert.rejects(f.sample(), { code: "AUTO_CODEX_CALL_FAILURE_OR_RETRY" });
});

test("production disk sampler: non-current sent/prepared call refuses immediately, even while current meta is pending", async t => {
  const f = await diskFixture(t);
  for (const status of ["sent", "prepared"]) {
    await f.write(`calls/${NEXT_CALL}/meta.json`, f.meta(NEXT_CALL, f.stages[0], status));
    await assert.rejects(f.sample(), { code: "AUTO_CODEX_UNBOUND_ACTIVE_CALL" });
  }
});

test("production disk sampler: state/control never stable => one cumulative bounded budget, no fabricated sample", async t => {
  const f = await diskFixture(t), m = f.meta();
  await f.write(`calls/${CALL}/meta.json`, m); await f.write(`service/timers/${CALL}.json`, f.timer(m));
  const stateFile = path.join(f.root, "run/state.json"), taskFile = path.join(f.root, "task.json"), controlFile = path.join(f.root, "control.json");
  const [taskBefore, controlBefore] = await Promise.all([fs.readFile(taskFile), fs.readFile(controlFile)]);
  let revision = 0, writerError = null;
  const open = fs.open.bind(fs);
  // Publish real state bytes after every real read of this fixture's state,
  // so a descheduled background writer cannot accidentally create a stable pair.
  const hook = t.mock.method(fs, "open", async (file, ...options) => {
    const handle = await open(file, ...options);
    if (file === stateFile) {
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        try { await f.write("run/state.json", f.state(CALL, [], { updatedAt: `neutral-${revision++}` })); }
        catch (error) { writerError = error; throw error; }
      };
    }
    return handle;
  });
  const controller = new AbortController();
  const interrupt = setTimeout(() => controller.abort(), 2_000);
  try {
    await assert.rejects(f.sample({ pendingWaitMs: 40, signal: controller.signal }), error => error.code === "AUTO_CODEX_CURRENT_METADATA_WAIT_EXHAUSTED"
      && error.readOnlyPath === path.join(f.root, "run/state.json"));
  } finally { clearTimeout(interrupt); hook.mock.restore(); }
  assert.equal(writerError, null);
  assert.ok(revision > 1);
  assert.ok(revision < 100, "one cumulative 40 ms budget bounds the state reads");
  assert.deepEqual(await fs.readFile(taskFile), taskBefore);
  assert.deepEqual(await fs.readFile(controlFile), controlBefore);
  assert.equal((await fs.readdir(f.root)).includes("auto-codex"), false);
});

test("production disk sampler: ended/extended timer is an immediate strict refusal, never waited back into eligibility", async t => {
  const f = await diskFixture(t), m = f.meta(); await f.write(`calls/${CALL}/meta.json`, m);
  for (const patch of [{ ended: "deadline", endedAt: new Date().toISOString() }, { extensions: [{ at: new Date().toISOString(), additionalSeconds: 1800 }] }]) {
    await f.write(`service/timers/${CALL}.json`, { ...f.timer(m), ...patch });
    await assert.rejects(f.sample(), { code: "AUTO_CODEX_TIMER_UNKNOWN_ENDED_OR_EXTENDED" });
  }
});

test("production disk sampler: absent task/state/control files are never optional transaction metadata", async t => {
  const f = await diskFixture(t);
  for (const relative of ["task.json", "run/state.json", "control.json"]) {
    const target = path.join(f.root, relative), saved = await fs.readFile(target); await fs.unlink(target);
    await assert.rejects(f.sample(), error => error.code === "ENOENT" && error.readOnlyPath === target);
    await fs.writeFile(target, saved);
  }
});

test("production disk sampler: aborted read-only wait cannot wait for or create a model entry", async t => {
  const f = await diskFixture(t), controller = new AbortController();
  const interrupted = setTimeout(() => controller.abort(), 15);
  try { await assert.rejects(f.sample({ signal: controller.signal }), { code: "AUTO_CODEX_INTERRUPTED" }); }
  finally { clearTimeout(interrupted); }
  assert.equal(await fs.readdir(f.root).then(names => names.includes("calls")), false);
});

test("production disk sampler: known sent timer deletion refuses; merely observed prepared meta still permits first timer publication", async t => {
  const f = await diskFixture(t), m = f.meta(); await f.write(`calls/${CALL}/meta.json`, m);
  await assert.rejects(f.sample({ expectedCallIds: [CALL] }), { code: "AUTO_CODEX_CURRENT_TIMER_MISSING" });
  const writer = (async () => { await new Promise(resolve => setTimeout(resolve, 20)); await f.write(`service/timers/${CALL}.json`, f.timer(m)); })();
  const result = await f.sample({ expectedCallIds: [CALL], expectedTimerCallIds: [] }); await writer;
  assert.equal(result.currentTimer.callId, CALL);
});

test("production disk sampler: received current call never qualifies or rejects its already answered timer as a new author", async t => {
  const f = await diskFixture(t), m = f.meta(CALL, f.stages[0], "received");
  await f.write(`calls/${CALL}/meta.json`, m);
  await f.write(`service/timers/${CALL}.json`, { ...f.timer(m), ended: "answered", endedAt: new Date().toISOString() });
  const result = await f.sample({ expectedCallIds: [CALL] });
  assert.equal(result.current.status, "received"); assert.equal(result.currentTimer, null);
});

test("production disk sampler: real crossing reads across commit and next open-call publication return only stable next metadata", async t => {
  const f = await diskFixture(t), next = f.meta(NEXT_CALL, f.stages[1]);
  await f.write(`calls/${CALL}/meta.json`, f.meta(CALL, f.stages[0], "received"));
  for (let index = 0; index < 60; index += 1) {
    const id = `call-${String(index + 100).padStart(8, "0")}-4444-4444-8444-444444444444`;
    await f.write(`calls/${id}/meta.json`, f.meta(id, f.stages[0], "received"));
  }
  const writer = (async () => {
    await new Promise(resolve => setTimeout(resolve, 3));
    await f.write("run/state.json", f.state(null, [f.stages[0]], { machine: { kind: "waiting_user", reason: "between_stages" } }));
    await new Promise(resolve => setTimeout(resolve, 3));
    await f.write("run/state.json", f.state(NEXT_CALL, [f.stages[0]]));
    await fs.mkdir(path.join(f.root, "calls", NEXT_CALL));
    await new Promise(resolve => setTimeout(resolve, 15));
    await f.write(`calls/${NEXT_CALL}/meta.json`, next); await f.write(`service/timers/${NEXT_CALL}.json`, f.timer(next));
  })();
  const result = await f.sample({ expectedCallIds: [CALL] }); await writer;
  assert.equal(result.current.callId, NEXT_CALL); assert.deepEqual(result.state.position.delivered, [f.stages[0]]);
});

async function uptakeFixture(t) {
  const f = await diskFixture(t), m = f.meta(), answer = Buffer.from("neutral receipt bytes only\n", "utf8"), timer = f.timer(m);
  const answerSha256 = createHash("sha256").update(answer).digest("hex");
  await f.write(`calls/${CALL}/meta.json`, m); await f.write(`service/timers/${CALL}.json`, timer);
  const options = { taskRoot: f.root, boundCallId: CALL, stageId: f.stages[0], releaseFingerprint: SHA, modelId: f.ctl().modelId,
    answerSha256, answerBytes: answer.length, deadlineAtMs: Date.parse(timer.deadlineAt), expectedBudget: { modelId: f.ctl().modelId, schemaVersion: 1 } };
  const saveAnswer = () => fs.writeFile(path.join(f.root, "calls", CALL, "answer.txt"), answer);
  const received = () => ({ ...m, status: "received", receipt: { finishReason: "stop" } });
  return { ...f, m, answer, timer, options, saveAnswer, received,
    observe: extra => readAutoUptakeSample({ ...options, ...extra }), wait: extra => waitForAutoUptake({ ...options, pendingWaitMs: 500, ...extra }) };
}

// Neutral receipt data with the exact timestamp relations from the M295
// diagnostic. This does not replay its request, answer or scientific content.
async function completedSampleClockFixture(t, { startNow = 1793372108565, afterReadNow = startNow + 10,
  endedAtMs = startNow - 1, timerPatch = {}, duringAnswerRead = null, wrongAnswer = false, sentMeta = false,
  admittedDeadlineAtMs = 1793377420084, sentAtMs = 1793372020084, startedAtMs = 1793372020087,
  timerDeadlineAtMs = 1793377420087 } = {}, check) {
  const f = await uptakeFixture(t), at = value => new Date(value).toISOString(),
    meta = { ...(sentMeta ? f.m : f.received()), sentWith: { ...f.m.sentWith, at: at(sentAtMs) } },
    timer = { ...f.timer, startedAt: at(startedAtMs), deadlineAt: at(timerDeadlineAtMs),
      ended: "answered", endedAt: at(endedAtMs), ...timerPatch };
  await f.write(`calls/${CALL}/meta.json`, meta); await f.write(`service/timers/${CALL}.json`, timer); await f.saveAnswer();
  if (wrongAnswer) await fs.writeFile(path.join(f.root, "calls", CALL, "answer.txt"), "different neutral receipt bytes\n");
  const metaBefore = await fs.readFile(path.join(f.root, "calls", CALL, "meta.json")),
    timerBefore = await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`)), realNow = Date.now, realLstat = fs.lstat,
    answerFile = path.join(f.root, "calls", CALL, "answer.txt"), clocks = [];
  let now = startNow, answerReads = 0;
  const delayedRead = t.mock.method(fs, "lstat", async (file, ...args) => {
    if (path.resolve(file) === answerFile) {
      answerReads += 1;
      await new Promise(resolve => setImmediate(resolve));
      now = typeof afterReadNow === "function" ? afterReadNow(answerReads) : afterReadNow;
      if (duringAnswerRead) await duringAnswerRead(f);
    }
    return realLstat(file, ...args);
  });
  Date.now = () => { clocks.push(now); return now; };
  try { await check({ f, observe: extra => f.observe({ deadlineAtMs: admittedDeadlineAtMs, ...extra }),
    wait: extra => f.wait({ deadlineAtMs: admittedDeadlineAtMs, ...extra }),
    clocks, answerReads: () => answerReads, admittedDeadlineAtMs, setNow: value => { now = value; } }); }
  finally { Date.now = realNow; delayedRead.mock.restore(); }
  assert.deepEqual(await fs.readFile(path.join(f.root, "calls", CALL, "meta.json")), metaBefore);
  assert.deepEqual(await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`)), timerBefore);
}

test("production receipt observer: M298 actual 2ms cross-process clock case defers then accepts only after same-receipt clock agreement", async t => {
  await completedSampleClockFixture(t, { startNow: 1793388065300, afterReadNow: reads => 1793388065300 + (reads > 1 ? 2 : 0),
    endedAtMs: 1793388065302, sentAtMs: 1793388016719, startedAtMs: 1793388016722,
    timerDeadlineAtMs: 1793393416722, admittedDeadlineAtMs: 1793393416719 }, async ({ f, observe, answerReads }) => {
    const pending = await observe();
    assert.equal(pending.ready, false); assert.equal(pending.clockPending, true); assert.equal(pending.observationOnly, true);
    const ready = await observe();
    assert.equal(ready.ready, true); assert.equal(ready.status, "received"); assert.equal(ready.sha256, f.options.answerSha256);
    assert.equal(answerReads(), 2);
  });
});

test("production receipt observer: completed async sample uses its final clock for the original 5ms near-time case", async t => {
  await completedSampleClockFixture(t, { endedAtMs: 1793372108570 }, async ({ observe, clocks, answerReads }) => {
    const result = await observe();
    assert.equal(result.ready, true); assert.equal(result.status, "received"); assert.equal(result.observationOnly, true);
    assert.equal(answerReads(), 1);
    assert.deepEqual(clocks, [1793372108565, 1793372108575], "entry and complete-sample clocks only, with no tolerance");
  });
});

test("production receipt observer: completed async sample keeps the 5ms sent-to-answered window pending", async t => {
  await completedSampleClockFixture(t, { endedAtMs: 1793372108570, sentMeta: true }, async ({ observe, clocks }) => {
    const result = await observe();
    assert.equal(result.ready, false); assert.equal(result.status, "sent"); assert.equal(result.observationOnly, true);
    assert.deepEqual(clocks, [1793372108565, 1793372108575]);
  });
});

for (const aheadMs of [1, 5, 1000]) test(`production receipt observer: fixed future end +${aheadMs}ms is never ready and unchanged clock exhausts the existing wait`, async t => {
  await completedSampleClockFixture(t, { endedAtMs: 1793372108565 + aheadMs, afterReadNow: 1793372108565 }, async ({ observe, wait }) => {
    const pending = await observe();
    assert.equal(pending.ready, false); assert.equal(pending.clockPending, true); assert.equal(pending.observationOnly, true);
    await assert.rejects(wait({ pendingWaitMs: 25 }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
  });
});

test("production receipt observer: the actual M298 clock crossing completes through the existing wait without another author", async t => {
  await completedSampleClockFixture(t, { startNow: 1793388065300, afterReadNow: reads => 1793388065300 + (reads > 1 ? 2 : 0),
    endedAtMs: 1793388065302, sentAtMs: 1793388016719, startedAtMs: 1793388016722,
    timerDeadlineAtMs: 1793393416722, admittedDeadlineAtMs: 1793393416719 }, async ({ f, wait, answerReads }) => {
    const ready = await wait();
    assert.equal(ready.ready, true); assert.equal(ready.status, "received");
    assert.equal(ready.callId, CALL); assert.equal(ready.sha256, f.options.answerSha256);
    assert.equal(ready.observationOnly, true); assert.equal(answerReads(), 2);
    assert.deepEqual(await fs.readdir(path.join(f.root, "calls")), [CALL]);
  });
});

test("production receipt observer: monotonic bound preserves the initial 3ms deadline after reader clock rollback", async t => {
  await completedSampleClockFixture(t, { startNow: 1793377420081, afterReadNow: 1793377420000, endedAtMs: 1793377420083 },
    async ({ wait, answerReads }) => {
      let calls = 0;
      const clock = t.mock.method(performance, "now", () => [1000, 1001, 1004][calls++] ?? 1004);
      const controller = new AbortController(), fallback = setTimeout(() => controller.abort(), 100);
      try { await assert.rejects(wait({ pendingWaitMs: 500, signal: controller.signal }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" }); }
      finally { clearTimeout(fallback); clock.mock.restore(); }
      assert.equal(controller.signal.aborted, false, "the initial remaining deadline, not fallback cancellation, stops the wait");
      assert.equal(calls, 3); assert.equal(answerReads(), 1);
    });
});

test("production receipt observer: monotonic short-wait cap stops a frozen reader clock without accepting a permanently future receipt", async t => {
  await completedSampleClockFixture(t, { afterReadNow: 1793372108565, endedAtMs: 1793372109565 }, async ({ wait, answerReads }) => {
    let calls = 0;
    const clock = t.mock.method(performance, "now", () => [1000, 1001, 1041][calls++] ?? 1041);
    const controller = new AbortController(), fallback = setTimeout(() => controller.abort(), 100);
    try { await assert.rejects(wait({ pendingWaitMs: 40, signal: controller.signal }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" }); }
    finally { clearTimeout(fallback); clock.mock.restore(); }
    assert.equal(controller.signal.aborted, false); assert.equal(calls, 3); assert.equal(answerReads(), 1);
  });
});

test("production receipt observer: preemption between initial clocks consumes the original remaining deadline before receipt reads", async t => {
  await completedSampleClockFixture(t, { startNow: 1793377420081, afterReadNow: 1793377420081, endedAtMs: 1793377420080 },
    async ({ wait, answerReads }) => {
      let mono = 1000;
      const clock = t.mock.method(performance, "now", () => mono), previousWall = Date.now;
      Date.now = () => { mono = 1004; return 1793377420081; };
      try { await assert.rejects(wait({ pendingWaitMs: 500 }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" }); }
      finally { Date.now = previousWall; clock.mock.restore(); }
      assert.equal(answerReads(), 0, "preemption is charged before reading a receipt");
    });
});

test("production receipt observer: pending future clock cannot hide changed bytes, pause, unknown outcome or timer extension", async t => {
  await completedSampleClockFixture(t, { afterReadNow: 1793372108565, endedAtMs: 1793372108567, wrongAnswer: true }, async ({ observe }) => {
    await assert.rejects(observe(), { code: "AUTO_CODEX_UPTAKE_BYTES_DIFFER" });
  });
  for (const mutation of [f => f.write("control.json", f.ctl({ request: "pause" })),
    f => f.write(`calls/${CALL}/meta.json`, { ...f.m, status: "unknown" }),
    f => f.write(`service/timers/${CALL}.json`, { ...f.timer, extensions: [{ additionalSeconds: 1800 }] })]) {
    await completedSampleClockFixture(t, { afterReadNow: 1793372108565, endedAtMs: 1793372108567 }, async ({ f, observe }) => {
      const files = [path.join(f.root, "calls", CALL, "meta.json"), path.join(f.root, "service/timers", `${CALL}.json`)];
      const before = await Promise.all(files.map(file => fs.readFile(file)));
      assert.equal((await observe()).ready, false);
      try {
        await mutation(f);
        await assert.rejects(observe(), error => ["AUTO_CODEX_UPTAKE_STOPPED", "AUTO_CODEX_UPTAKE_FAILED_OR_UNKNOWN", "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN"].includes(error.code));
      } finally { await Promise.all(files.map((file, index) => fs.writeFile(file, before[index]))); }
    });
  }
});

test("production receipt observer: a future timer start can only be observed pending and never author-admitted", async t => {
  const f = await uptakeFixture(t), realNow = Date.now, now = Date.parse(f.timer.startedAt) - 2;
  const before = await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`));
  Date.now = () => now;
  try {
    const pending = await f.observe();
    assert.equal(pending.ready, false); assert.equal(pending.clockPending, true);
    assert.throws(() => authorDeadline(f.m, f.timer, { now, release: SHA }), { code: "AUTO_CODEX_TIMER_UNKNOWN_ENDED_OR_EXTENDED" });
    await assert.rejects(f.wait({ pendingWaitMs: 25 }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
  } finally { Date.now = realNow; }
  assert.deepEqual(await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`)), before);
});

test("production receipt observer: unresolved clock wait stops the existing Auto operation without publishing or launching another answer", async t => {
  let refused;
  await completedSampleClockFixture(t, { afterReadNow: 1793372108565, endedAtMs: 1793372108567 }, async ({ wait }) => {
    await assert.rejects(wait({ pendingWaitMs: 25 }), error => { refused = error; return error.code === "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED"; });
  });
  const loop = fixture({ hook: { uptake: () => { throw refused; } } }), report = await runAutoCodex(config(), { api: loop.api });
  assert.equal(report.kind, "stopped"); assert.equal(report.passedUnattended, false);
  assert.equal(report.errorCode, "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED"); assert.equal(report.automaticRestart, false);
  assert.equal(loop.count("launch"), 1); assert.equal(loop.count("publish"), 1); assert.equal(loop.count("uptake"), 1);
  assert.equal(loop.count("audit"), 0); assert.equal(loop.count("finish"), 1); assert.equal(loop.count("release"), 1);
});

test("production receipt observer: completed async sample cannot overrun the original admitted deadline", async t => {
  await completedSampleClockFixture(t, { startNow: 1793377420079, afterReadNow: 1793377420085, endedAtMs: 1793377420083 }, async ({ observe }) => {
    await assert.rejects(observe(), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
  });
});

test("production receipt observer: completed async sample includes synchronous state validation in its final deadline clock", async t => {
  await completedSampleClockFixture(t, { startNow: 1793377420074, afterReadNow: 1793377420079, endedAtMs: 1793377420064 },
    async ({ f, observe, setNow, admittedDeadlineAtMs }) => {
      const stateText = await fs.readFile(path.join(f.root, "run/state.json"), "utf8"), realParse = JSON.parse;
      let stateParses = 0;
      const parser = t.mock.method(JSON, "parse", (text, ...args) => {
        const value = realParse(text, ...args);
        if (text === stateText && ++stateParses === 2) setNow(admittedDeadlineAtMs + 1);
        return value;
      });
      try { await assert.rejects(observe(), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" }); }
      finally { parser.mock.restore(); }
      assert.equal(stateParses, 2);
    });
});

for (const [name, timerPatch] of [["wrong timer identity", { callId: NEXT_CALL }],
  ["extended timer", { extensions: [{ additionalSeconds: 1800 }] }],
  ["answered beyond timer deadline", { endedAt: new Date(1793377420088).toISOString() }]])
  test(`production receipt observer: completed async sample keeps static ${name} refusal before receipt reads`, async t => {
    await completedSampleClockFixture(t, { timerPatch }, async ({ observe, answerReads }) => {
      await assert.rejects(observe(), { code: "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN" });
      assert.equal(answerReads(), 0, "static timer validation remains an early guard");
    });
  });

test("production receipt observer: completed async sample retains answer bytes, pause and abort guards", async t => {
  await completedSampleClockFixture(t, { wrongAnswer: true }, async ({ observe }) => {
    await assert.rejects(observe(), { code: "AUTO_CODEX_UPTAKE_BYTES_DIFFER" });
  });
  await completedSampleClockFixture(t, { duringAnswerRead: f => f.write("control.json", f.ctl({ request: "pause" })) }, async ({ observe }) => {
    await assert.rejects(observe(), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
  });
  const controller = new AbortController();
  await completedSampleClockFixture(t, { duringAnswerRead: async () => controller.abort() }, async ({ observe }) => {
    await assert.rejects(observe({ signal: controller.signal }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
  });
});

test("production receipt observer: completed async sample does not accept a changed state snapshot", async t => {
  await completedSampleClockFixture(t, { duringAnswerRead: f => f.write("run/state.json", f.state(CALL, [], { neutralMutation: true })) }, async ({ observe }) => {
    const result = await observe();
    assert.equal(result.ready, false); assert.equal(result.changed, true); assert.equal(result.observationOnly, true);
  });
});

test("production budget guard: linked creator and Auto-on key orders are equivalent without changing values or original records", async t => {
  const f = await uptakeFixture(t), budget = { schemaVersion: 1, modelId: f.ctl().modelId, requestLimit: 23, roundCap: 8,
    stopAfterStageId: "neutral_stage_2", costLimit: null, timeLimitMs: null, writingReserveRequests: 0, costCurrency: null };
  const expectedBudget = Object.fromEntries(Object.entries(budget).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const timerBefore = await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`));
  for (const entries of [Object.entries(budget), Object.entries(budget).reverse()]) {
    const control = { auto: true, request: "none", updatedAt: "neutral update", ...Object.fromEntries(entries) };
    await f.write("control.json", control); const controlBefore = await fs.readFile(path.join(f.root, "control.json"));
    assert.equal((await f.observe({ expectedBudget })).ready, false);
    assert.deepEqual(await fs.readFile(path.join(f.root, "control.json")), controlBefore);
  }
  await f.saveAnswer(); await f.write(`calls/${CALL}/meta.json`, f.received());
  assert.equal((await f.observe({ expectedBudget })).ready, true);
  assert.deepEqual(await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`)), timerBefore);
});

test("production budget guard: real limit, reserve, stage or schema changes remain strict refusals after sorting", async t => {
  const f = await uptakeFixture(t), budget = { modelId: f.ctl().modelId, requestLimit: 23, roundCap: 8, schemaVersion: 1,
    stopAfterStageId: "neutral_stage_2", writingReserveRequests: 0 };
  for (const patch of [{ requestLimit: 24 }, { roundCap: 9 }, { writingReserveRequests: 1 }, { stopAfterStageId: null }, { schemaVersion: 2 }]) {
    await f.write("control.json", { ...f.ctl(), ...budget, ...patch });
    await assert.rejects(f.observe({ expectedBudget: budget }), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
  }
});

test("production budget guard: unknown fields are retained, so additions, removals and value drift cannot disappear", async t => {
  const f = await uptakeFixture(t), baseBudget = { modelId: f.ctl().modelId, schemaVersion: 1 },
    extendedBudget = { modelId: f.ctl().modelId, neutralFutureBudget: 7, schemaVersion: 1 };
  await f.write("control.json", f.ctl({ neutralFutureBudget: 7 }));
  await assert.rejects(f.observe({ expectedBudget: baseBudget }), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
  assert.equal((await f.observe({ expectedBudget: extendedBudget })).ready, false);
  await f.write("control.json", f.ctl({ neutralFutureBudget: 8 }));
  await assert.rejects(f.observe({ expectedBudget: extendedBudget }), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
  await f.write("control.json", f.ctl());
  await assert.rejects(f.observe({ expectedBudget: extendedBudget }), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
});

test("production receipt observer: caller budget key order is neutral for both pending and received observations", async t => {
  const f = await uptakeFixture(t), budget = { schemaVersion: 1, modelId: f.ctl().modelId, requestLimit: 23,
    roundCap: 8, stopAfterStageId: "neutral_stage_2", writingReserveRequests: 0, costLimit: null };
  await f.write("control.json", { ...f.ctl(), ...budget });
  const expectedBudget = Object.fromEntries(Object.entries(budget).reverse()), before = JSON.stringify(expectedBudget),
    controlBefore = await fs.readFile(path.join(f.root, "control.json"));
  assert.equal((await f.observe({ expectedBudget })).ready, false);
  await f.saveAnswer(); await f.write(`calls/${CALL}/meta.json`, f.received());
  assert.equal((await f.observe({ expectedBudget })).ready, true);
  assert.equal(JSON.stringify(expectedBudget), before);
  assert.deepEqual(await fs.readFile(path.join(f.root, "control.json")), controlBefore);
});

test("production receipt observer: caller budget extras are not stripped and invalid containers are refused", async t => {
  const f = await uptakeFixture(t), budget = f.options.expectedBudget;
  for (const extra of [{ auto: true }, { request: "none" }, { updatedAt: "neutral update" }, { neutralFutureBudget: 7 },
    { auto: undefined }, { neutralFutureBudget: undefined }])
    await assert.rejects(f.observe({ expectedBudget: { ...budget, ...extra } }), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
  for (const expectedBudget of [null, [], "budget", 1, true, undefined])
    await assert.rejects(f.observe({ expectedBudget }), { code: "AUTO_CODEX_UPTAKE_SAMPLE_OPTIONS" });
});

test("production receipt observer: budget values stay type-strict, including nested arrays and null", async t => {
  const f = await uptakeFixture(t), budget = { ...f.options.expectedBudget, costLimit: null,
    neutralFutureBudget: { labels: ["one", "two"], limit: 7 } };
  await f.write("control.json", { ...f.ctl(), ...budget });
  assert.equal((await f.observe({ expectedBudget: { ...budget, neutralFutureBudget: { limit: 7, labels: ["one", "two"] } } })).ready, false);
  for (const patch of [{ costLimit: NaN }, { costLimit: undefined }, { neutralFutureBudget: { limit: "7", labels: ["one", "two"] } },
    { neutralFutureBudget: { limit: 7, labels: ["two", "one"] } }, { neutralFutureBudget: { limit: 7, labels: ["one", "two"], extra: undefined } }])
    await assert.rejects(f.observe({ expectedBudget: { ...budget, ...patch } }), { code: "AUTO_CODEX_UPTAKE_STOPPED" });
});

test("production receipt observer: actual sent -> answered timer -> receipt -> raw answer -> received metadata window succeeds byte-identically", async t => {
  const f = await uptakeFixture(t);
  await f.write(`service/timers/${CALL}.json`, { ...f.timer, ended: "answered", endedAt: new Date().toISOString() });
  const pending = await f.observe(); assert.equal(pending.ready, false);
  // The author admission stays strict; this separate observer does not loosen it.
  assert.throws(() => authorDeadline(f.m, { ...f.timer, ended: "answered", endedAt: new Date().toISOString() }, { release: SHA }),
    { code: "AUTO_CODEX_TIMER_UNKNOWN_ENDED_OR_EXTENDED" });
  const writer = (async () => {
    await new Promise(resolve => setTimeout(resolve, 15));
    await f.write(`calls/${CALL}/meta.json`, { ...f.m, receipt: { finishReason: "stop" } });
    await new Promise(resolve => setTimeout(resolve, 15)); await f.saveAnswer();
    await new Promise(resolve => setTimeout(resolve, 15)); await f.write(`calls/${CALL}/meta.json`, f.received());
  })();
  const result = await f.wait(); await writer;
  assert.equal(result.status, "received"); assert.equal(result.sha256, f.options.answerSha256); assert.equal(result.observationOnly, true);
});

test("production receipt observer: cumulative short wait expires without resetting budget or extending original timer", async t => {
  const f = await uptakeFixture(t), before = await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`));
  await assert.rejects(f.wait({ pendingWaitMs: 40 }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
  assert.deepEqual(await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`)), before);
  await assert.rejects(f.wait({ deadlineAtMs: Date.now() + 15 }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
});

for (const request of ["pause", "stop"]) test(`production receipt observer: ${request} during pending receipt stops without relaying or authoring again`, async t => {
  const f = await uptakeFixture(t), writer = (async () => {
    await new Promise(resolve => setTimeout(resolve, 15)); await f.write("control.json", f.ctl({ request }));
  })();
  await assert.rejects(f.wait(), { code: "AUTO_CODEX_UPTAKE_STOPPED" }); await writer;
  assert.equal(await fs.readdir(path.join(f.root, "calls", CALL)).then(names => names.includes("answer.txt")), false);
});

test("production receipt observer: unknown/after-stop receipt and ended failure/extended timers are immediate refusals", async t => {
  const f = await uptakeFixture(t);
  for (const patch of [{ status: "unknown" }, { status: "sent_after_stop" }, { receipt: { finishReason: "stop", stoppedWhileInFlight: true } }, { receipt: { finishReason: "length" } }]) {
    await f.write(`calls/${CALL}/meta.json`, { ...f.m, ...patch });
    await assert.rejects(f.observe(), { code: "AUTO_CODEX_UPTAKE_FAILED_OR_UNKNOWN" });
  }
  await f.write(`calls/${CALL}/meta.json`, f.m);
  for (const patch of [{ ended: "deadline", endedAt: new Date().toISOString() }, { ended: "failed", endedAt: new Date().toISOString() },
    { ended: "process_stopped", endedAt: new Date().toISOString() }, { ended: "canceled", endedAt: new Date().toISOString() },
    { extensions: [{ additionalSeconds: 1800 }] },
    { ended: "answered", endedAt: new Date(Date.parse(f.timer.startedAt) - 1).toISOString() },
    { ended: "answered", endedAt: new Date(Date.parse(f.timer.deadlineAt) + 1).toISOString() }]) {
    await f.write(`service/timers/${CALL}.json`, { ...f.timer, ...patch });
    await assert.rejects(f.observe(), { code: "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN" });
  }
});

test("timer refusal diagnostics leave normal pending/received observations and successful report unchanged", async t => {
  const f = await uptakeFixture(t);
  assert.equal((await f.observe()).ready, false);
  await f.saveAnswer(); await f.write(`calls/${CALL}/meta.json`, f.received());
  assert.equal((await f.observe()).ready, true);
  const loop = fixture(), report = await runAutoCodex(config(), { api: loop.api });
  assert.equal(report.kind, "complete"); assert.equal(report.passedUnattended, true);
  assert.equal(Object.hasOwn(report, "uptakeTimerDiagnostic"), false);
  assert.equal(loop.count("finish"), 1); assert.equal(loop.count("release"), 1);
});

test("timer refusal diagnostics use the same raw samples and clock, retain strict failures and stop without another author", async t => {
  const sentinel = "NEUTRAL_PRIVATE_BODY_PROMPT_ERROR_SENTINEL";
  for (const variant of ["future_end", "extended", "invalid_start"]) {
    const f = await uptakeFixture(t), sent = Date.parse(f.m.sentWith.at), now = sent + 1000;
    const meta = { ...f.m, untrustedText: sentinel };
    const timer = { ...f.timer, untrustedText: sentinel, ...(variant === "future_end"
      ? { ended: "answered", endedAt: new Date(Date.parse(f.timer.deadlineAt) + 1).toISOString() }
      : variant === "extended" ? { extensions: [{ additionalSeconds: 1800, untrustedText: sentinel }] }
        : { startedAt: sentinel }) };
    await f.write(`calls/${CALL}/meta.json`, meta); await f.write(`service/timers/${CALL}.json`, timer);
    const metaRaw = Buffer.from(JSON.stringify(meta)), timerRaw = Buffer.from(JSON.stringify(timer));
    const realNow = Date.now; let clocks = 0, originalError;
    Date.now = () => { clocks++; return now; };
    try {
      await assert.rejects(f.observe(), error => {
        originalError = error;
        return error.code === "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN";
      });
    } finally { Date.now = realNow; }
    // The original entry check and original timer sample only; diagnostics do not sample again.
    assert.equal(clocks, 2);
    originalError.message = sentinel;
    originalError.uptakeTimerDiagnostic = { forged: sentinel };
    const loop = fixture({ hook: { uptake: () => { throw originalError; } } });
    const report = await runAutoCodex(config(), { api: loop.api }), d = report.uptakeTimerDiagnostic;
    assert.equal(report.kind, "stopped"); assert.equal(report.passedUnattended, false);
    assert.equal(report.errorCode, "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN");
    assert.equal(report.scientificQualityEstablished, false); assert.equal(report.automaticRestart, false);
    assert.equal(report.requests.length, 0); assert.equal(loop.count("launch"), 1); assert.equal(loop.count("publish"), 1);
    assert.equal(loop.count("uptake"), 1); assert.equal(loop.count("audit"), 0);
    assert.equal(loop.count("finish"), 1); assert.equal(loop.count("release"), 1);
    assert.equal(d.schemaVersion, "lightweight-auto-codex-uptake-timer-diagnostic-v1");
    assert.deepEqual(d.raw, { meta: { bytes: metaRaw.length, sha256: createHash("sha256").update(metaRaw).digest("hex") },
      timer: { bytes: timerRaw.length, sha256: createHash("sha256").update(timerRaw).digest("hex") } });
    assert.deepEqual(d.times, { nowMs: now, admittedDeadlineAtMs: f.options.deadlineAtMs, sentAtMs: sent,
      startMs: variant === "invalid_start" ? null : sent, endMs: Date.parse(f.timer.deadlineAt),
      endedAtMs: variant === "future_end" ? Date.parse(f.timer.deadlineAt) + 1 : null, timeoutMs: 5400000 });
    assert.deepEqual(d.validity, { nowSafeInteger: true, admittedDeadlineSafeInteger: true });
    assert.equal(d.extensionCount, variant === "extended" ? 1 : 0);
    assert.deepEqual(d.predicates, {
      schemaVersionOne: true, callIdMatches: true, timeoutMatchesCap: true, extensionsArray: true,
      extensionsEmpty: variant !== "extended", sentAtSafeInteger: true, startSafeInteger: variant !== "invalid_start", endSafeInteger: true,
      sentNotAfterStart: variant !== "invalid_start", startNotAfterNow: variant !== "invalid_start",
      exactTimerDeadline: variant !== "invalid_start", admittedDeadlineWithinBound: true,
      unendedKind: variant !== "future_end", unendedAtNull: variant !== "future_end", answeredKind: variant === "future_end",
      endedAtSafeInteger: variant === "future_end", startNotAfterEndedAt: variant === "future_end", endedAtWithinNowAndDeadline: false,
    });
    assert.deepEqual(d.branches, { unended: variant !== "future_end", answered: false });
    assert.deepEqual(Object.keys(d).sort(), ["schemaVersion", "times", "validity", "extensionCount", "raw", "predicates", "branches"].sort());
    assert.equal(JSON.stringify(report).includes(sentinel), false);
    assert.deepEqual(await fs.readFile(path.join(f.root, "calls", CALL, "meta.json")), metaRaw);
    assert.deepEqual(await fs.readFile(path.join(f.root, "service/timers", `${CALL}.json`)), timerRaw);
  }
});

test("timer refusal report ignores diagnostics forged on an arbitrary exception", async () => {
  const sentinel = "NEUTRAL_FORGED_DIAGNOSTIC_SENTINEL";
  const error = Object.assign(new Error(sentinel), { code: "AUTO_CODEX_UPTAKE_TIMER_FAILED_OR_UNKNOWN",
    uptakeTimerDiagnostic: { schemaVersion: sentinel, raw: { meta: sentinel } } });
  const loop = fixture({ hook: { uptake: () => { throw error; } } }), report = await runAutoCodex(config(), { api: loop.api });
  assert.equal(report.kind, "stopped"); assert.equal(report.passedUnattended, false);
  assert.equal(report.errorCode, error.code); assert.equal(Object.hasOwn(report, "uptakeTimerDiagnostic"), false);
  assert.equal(JSON.stringify(report).includes(sentinel), false);
  assert.equal(loop.count("launch"), 1); assert.equal(loop.count("uptake"), 1);
  assert.equal(loop.count("finish"), 1); assert.equal(loop.count("release"), 1);
});

test("production receipt observer: absent established timer/meta and received answer are never transient exceptions", async t => {
  const f = await uptakeFixture(t);
  for (const relative of [`service/timers/${CALL}.json`, `calls/${CALL}/meta.json`]) {
    const target = path.join(f.root, relative), saved = await fs.readFile(target); await fs.unlink(target);
    await assert.rejects(f.observe(), error => error.code === "ENOENT" && error.readOnlyPath === target); await fs.writeFile(target, saved);
  }
  await f.write(`calls/${CALL}/meta.json`, f.received());
  await assert.rejects(f.observe(), error => error.code === "ENOENT" && error.readOnlyPath === path.join(f.root, "calls", CALL, "answer.txt"));
});

test("production receipt observer: substituted bytes or unknown machine state cannot become a received proof", async t => {
  const f = await uptakeFixture(t); await f.saveAnswer(); await f.write(`calls/${CALL}/meta.json`, f.received());
  await assert.rejects(f.observe({ answerSha256: OTHER }), { code: "AUTO_CODEX_UPTAKE_BYTES_DIFFER" });
  for (const machine of [{ kind: "other" }, { kind: "executing", activity: "other" }, { kind: "waiting_user", reason: "other" }]) {
    await f.write("run/state.json", f.state(CALL, [], { machine })); await assert.rejects(f.observe(), { code: "AUTO_CODEX_UPTAKE_STATE_UNKNOWN" });
  }
});

test("production receipt observer: external interruption and expired original deadline stop even with received matching bytes", async t => {
  const f = await uptakeFixture(t); await f.saveAnswer(); await f.write(`calls/${CALL}/meta.json`, f.received());
  await assert.rejects(f.observe({ deadlineAtMs: Date.now() - 1 }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(f.observe({ signal: controller.signal }), { code: "AUTO_CODEX_UPTAKE_WAIT_EXHAUSTED" });
});
