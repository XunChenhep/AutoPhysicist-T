// Offline-only telemetry tests; no services, Native/API, real tasks or scientific programs.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { AUTO_CODEX_SCHEMA, runAutoCodex } from "../../lightweight/blind/auto-codex.mjs";
import {
  createEngineeringTiming, ENGINEERING_TIMING_SCHEMA, ENGINEERING_TIMING_UNAVAILABLE,
  ENGINEERING_TIMING_PHASES, ENGINEERING_TIMING_MAX_REQUESTS, ENGINEERING_TIMING_MAX_SAMPLES,
  measureEngineeringTiming,
} from "../../lightweight/blind/engineeringTiming.mjs";

const NS = 1_000_000n;
const at = (...values) => { let i = 0; return () => values[i++]; };
const phase = (value, name) => value.phases.find(item => item.phase === name);

test("neutral: awaited return identity, callback order and single execution are preserved", async () => {
  const events = [], result = { privatePrompt: "PRIVATE_RETURN_SENTINEL", path: "PRIVATE_PATH_SENTINEL" };
  const meter = createEngineeringTiming({ nowNs: at(0n, 3n * NS, 4n * NS, 5n * NS) });
  let calls = 0;
  const first = await meter.measure("claim", async () => { calls++; events.push("claim"); return result; }, { req: "req-0001" });
  const second = await meter.measure("reserve", () => { calls++; events.push("reserve"); return undefined; }, { req: "req-0001" });
  assert.equal(first, result); assert.equal(second, undefined); assert.equal(calls, 2);
  assert.deepEqual(events, ["claim", "reserve"]);
  const value = meter.snapshot();
  assert.equal(value.schemaVersion, ENGINEERING_TIMING_SCHEMA);
  assert.equal(value.usedForDecisions, false); assert.equal(value.instrumentationOnly, true);
  assert.equal(phase(value, "claim").sumInclusiveMs, 3);
  assert.equal(phase(value, "reserve").sumInclusiveMs, 1);
  assert.equal(JSON.stringify(value).includes("PRIVATE_"), false);
});

test("neutral: synchronous thrown callback error is never swallowed or retried", async () => {
  const failure = new Error("PRIVATE_ERROR_SENTINEL");
  failure.path = "PRIVATE_ERROR_PATH";
  const meter = createEngineeringTiming({ nowNs: at(0n, NS) });
  let calls = 0;
  await assert.rejects(meter.measure("admit.claim", () => { calls++; throw failure; }), value => value === failure);
  assert.equal(calls, 1);
  assert.equal(phase(meter.snapshot(), "admit.claim").rejectedSamples, 1);
  assert.equal(JSON.stringify(meter.snapshot()).includes("PRIVATE_"), false);
});

test("neutral: asynchronous rejected non-Error value retains exact identity", async () => {
  const failure = { body: "PRIVATE_REJECTION_SENTINEL" };
  const meter = createEngineeringTiming({ nowNs: at(0n, 2n * NS) });
  let calls = 0;
  try { await meter.measure("launch.total", () => { calls++; return Promise.reject(failure); }); assert.fail("expected rejection"); }
  catch (value) { assert.equal(value, failure); }
  assert.equal(calls, 1);
  assert.equal(phase(meter.snapshot(), "launch.total").sumInclusiveMs, 2);
  assert.equal(JSON.stringify(meter.snapshot()).includes("PRIVATE_"), false);
});

test("neutral: parent and child remain inclusive; no cross-phase wall total is invented", async () => {
  const meter = createEngineeringTiming({ nowNs: at(0n, NS, 4n * NS, 10n * NS) });
  await meter.measure("launch.total", () => meter.measure("launch.profile", () => "neutral", { req: "req-0001" }), { req: "req-0001" });
  const value = meter.snapshot();
  assert.equal(phase(value, "launch.total").sumInclusiveMs, 10);
  assert.equal(phase(value, "launch.profile").sumInclusiveMs, 3);
  assert.equal(Object.hasOwn(value, "totalMs"), false);
  assert.match(value.accounting, /inclusive.*no-cross-phase/);
});

test("neutral: same-phase samples aggregate count, sum and maximum", async () => {
  const meter = createEngineeringTiming({ nowNs: at(0n, 2n * NS, 3n * NS, 8n * NS) });
  await meter.measure("deployment", () => true);
  await meter.measure("deployment", () => true);
  assert.deepEqual(phase(meter.snapshot(), "deployment"), {
    phase: "deployment", samples: 2, resolvedSamples: 2, rejectedSamples: 0,
    pendingSamples: 0, measuredSamples: 2, unavailableSamples: 0,
    sumInclusiveMs: 7, maxInclusiveMs: 5,
  });
});

test("neutral: starting clock exception does not suppress callback and leaks only fixed code", async () => {
  const meter = createEngineeringTiming({ nowNs: () => { throw new Error("PRIVATE_CLOCK_SENTINEL"); } });
  let calls = 0;
  assert.equal(await meter.measure("intake", () => { calls++; return 42; }), 42);
  assert.equal(calls, 1);
  const value = meter.snapshot();
  assert.equal(value.available, false);
  assert.deepEqual(value.unavailableCodes, [ENGINEERING_TIMING_UNAVAILABLE]);
  assert.equal(phase(value, "intake").unavailableSamples, 1);
  assert.equal(phase(value, "intake").sumInclusiveMs, null);
  assert.equal(JSON.stringify(value).includes("PRIVATE_"), false);
});

test("neutral: ending clock exception cannot replace a callback rejection", async () => {
  let tick = 0;
  const meter = createEngineeringTiming({ nowNs: () => { if (tick++ === 0) return 0n; throw new Error("PRIVATE_END_CLOCK"); } });
  const failure = Symbol("PRIVATE_CALLBACK_FAILURE");
  try { await meter.measure("publish", () => Promise.reject(failure)); assert.fail("expected rejection"); }
  catch (value) { assert.equal(value, failure); }
  assert.equal(phase(meter.snapshot(), "publish").rejectedSamples, 1);
  assert.equal(JSON.stringify(meter.snapshot()).includes("PRIVATE_"), false);
});

test("neutral: invalid, backward and excessive clock values are unavailable, not zero durations", async () => {
  for (const clock of [at(1, 2), at(-1n, 0n), at(2n, 1n), at(0n, BigInt(Number.MAX_SAFE_INTEGER) + 1n)]) {
    const meter = createEngineeringTiming({ nowNs: clock });
    assert.equal(await meter.measure("audit", () => "same"), "same");
    const value = meter.snapshot();
    assert.equal(value.available, false);
    assert.equal(phase(value, "audit").sumInclusiveMs, null);
    assert.equal(phase(value, "audit").unavailableSamples, 1);
  }
});

test("neutral: unknown phase, hostile getters and invalid req are never serialized", async () => {
  let calls = 0, conversions = 0;
  const meter = createEngineeringTiming({ nowNs: () => 0n });
  const hostilePhase = { toString() { conversions++; throw new Error("PRIVATE_PHASE"); } };
  const hostileOptions = { get req() { throw new Error("PRIVATE_OPTIONS"); } };
  for (const [label, supplied] of [["PRIVATE_UNKNOWN_PHASE", {}], [hostilePhase, {}],
    ["claim", hostileOptions], ["claim", { req: "PRIVATE_REQ" }], ["claim", { req: "req-0000" }]]) {
    assert.equal(await meter.measure(label, () => { calls++; return "untouched"; }, supplied), "untouched");
  }
  assert.equal(calls, 5); assert.equal(conversions, 0);
  assert.deepEqual(meter.snapshot().phases, []);
  assert.equal(JSON.stringify(meter.snapshot()).includes("PRIVATE_"), false);
  assert.deepEqual(meter.snapshot().unavailableCodes, [ENGINEERING_TIMING_UNAVAILABLE]);
});

test("neutral: request slots are bounded without stopping the sixth callback", async () => {
  const meter = createEngineeringTiming({ nowNs: () => 0n });
  let calls = 0;
  for (let i = 1; i <= ENGINEERING_TIMING_MAX_REQUESTS + 1; i++) {
    assert.equal(await meter.measure("claim", () => ++calls, { req: `req-${String(i).padStart(4, "0")}` }), i);
  }
  const value = meter.snapshot();
  assert.equal(value.requests.length, 5); assert.equal(value.requestsTruncated, true);
  assert.equal(value.truncated, true); assert.equal(value.available, false);
  assert.equal(phase(value, "claim").samples, 6);
  assert.equal(value.requests.some(item => item.req === "req-0006"), false);
});

test("neutral: bucket samples and serialized size stay bounded while callbacks continue", async () => {
  let tick = 0n, calls = 0;
  const meter = createEngineeringTiming({ nowNs: () => tick++ });
  for (let i = 0; i < ENGINEERING_TIMING_MAX_SAMPLES + 3; i++) await meter.measure("wait", () => ++calls);
  const value = meter.snapshot(), row = phase(value, "wait");
  assert.equal(calls, ENGINEERING_TIMING_MAX_SAMPLES + 3);
  assert.equal(row.samples, ENGINEERING_TIMING_MAX_SAMPLES);
  assert.equal(row.resolvedSamples, ENGINEERING_TIMING_MAX_SAMPLES);
  assert.equal(row.pendingSamples, 0); assert.equal(value.truncated, true);
  assert.ok(JSON.stringify(value).length < 1500);
});

test("neutral: snapshots are detached and immutable API does not expose buckets", async () => {
  const meter = createEngineeringTiming({ nowNs: at(0n, NS) });
  await meter.measure("reserve", () => 1, { req: "req-0001" });
  const copy = meter.snapshot();
  copy.phases[0].samples = 99; copy.requests[0].req = "PRIVATE_MUTATION";
  copy.requests[0].phases[0].sumInclusiveMs = 99;
  assert.equal(phase(meter.snapshot(), "reserve").samples, 1);
  assert.equal(meter.snapshot().requests[0].req, "req-0001");
  assert.equal(meter.snapshot().requests[0].phases[0].sumInclusiveMs, 1);
  assert.deepEqual(Object.keys(meter), ["measure", "snapshot"]);
  assert.equal(Object.isFrozen(meter), true); assert.equal(Object.isFrozen(ENGINEERING_TIMING_PHASES), true);
});

test("neutral: full fixed vocabulary and all request slots have a bounded report shape", async () => {
  const meter = createEngineeringTiming({ nowNs: () => 0n });
  for (let i = 1; i <= ENGINEERING_TIMING_MAX_REQUESTS; i++) {
    for (const label of ENGINEERING_TIMING_PHASES) {
      await meter.measure(label, () => true, { req: `req-${String(i).padStart(4, "0")}` });
    }
  }
  const value = meter.snapshot();
  assert.equal(value.phases.length, ENGINEERING_TIMING_PHASES.length);
  assert.equal(value.requests.length, ENGINEERING_TIMING_MAX_REQUESTS);
  assert.ok(value.requests.every(item => item.phases.length === ENGINEERING_TIMING_PHASES.length));
  assert.ok(JSON.stringify(value).length < 100_000);
  assert.equal(value.truncated, false); assert.equal(value.available, true);
});

test("neutral: concurrent samples preserve order and do not pretend their sum is wall time", async () => {
  const meter = createEngineeringTiming({ nowNs: at(0n, NS, 2n * NS, 3n * NS) });
  const events = []; let firstDone, secondDone;
  const first = meter.measure("launch.total", () => { events.push("first"); return new Promise(resolve => { firstDone = resolve; }); }, { req: "req-0001" });
  const second = meter.measure("launch.total", () => { events.push("second"); return new Promise(resolve => { secondDone = resolve; }); }, { req: "req-0002" });
  assert.equal(phase(meter.snapshot(), "launch.total").pendingSamples, 2);
  secondDone("second-result"); assert.equal(await second, "second-result");
  firstDone("first-result"); assert.equal(await first, "first-result");
  assert.deepEqual(events, ["first", "second"]);
  assert.equal(phase(meter.snapshot(), "launch.total").sumInclusiveMs, 4);
  assert.equal(phase(meter.snapshot(), "launch.total").maxInclusiveMs, 3);
  assert.match(meter.snapshot().accounting, /concurrent-wall-total/);
  assert.equal(Object.hasOwn(meter.snapshot(), "wallMs"), false);
});

test("neutral: invalid constructor clock getter cannot establish authority or suppress callback", async () => {
  const meter = createEngineeringTiming({ get nowNs() { throw new Error("PRIVATE_CONSTRUCTOR"); } });
  assert.equal(await meter.measure("prepare", () => true), true);
  assert.equal(meter.snapshot().usedForDecisions, false);
  assert.deepEqual(meter.snapshot().unavailableCodes, [ENGINEERING_TIMING_UNAVAILABLE]);
  assert.equal(JSON.stringify(meter.snapshot()).includes("PRIVATE_"), false);
});

test("neutral: rejected Promise clocks stay unavailable without unhandled rejection or callback changes", () => {
  const helperUrl = new URL("../../lightweight/blind/engineeringTiming.mjs", import.meta.url).href;
  const source = `
    import assert from "node:assert/strict";
    import { runInNewContext } from "node:vm";
    import { createEngineeringTiming, ENGINEERING_TIMING_UNAVAILABLE } from ${JSON.stringify(helperUrl)};
    let thenReads = 0;
    const clocks = [
      () => Promise.reject(new Error("PRIVATE_NATIVE_CLOCK_REJECTION")),
      () => runInNewContext('Promise.reject(new Error("PRIVATE_CROSS_REALM_CLOCK_REJECTION"))'),
      () => {
        const promise = Promise.reject(new Error("PRIVATE_PROMISE_CLOCK_REJECTION"));
        Object.defineProperty(promise, "then", { get() { thenReads++; throw new Error("PRIVATE_PROMISE_THEN_GETTER"); } });
        return promise;
      },
      () => ({ get then() { thenReads++; throw new Error("PRIVATE_THENABLE_GETTER"); } }),
    ];
    for (const nowNs of clocks) {
      const meter = createEngineeringTiming({ nowNs });
      const result = { body: "PRIVATE_CALLBACK_RESULT" }, failure = { body: "PRIVATE_CALLBACK_FAILURE" };
      let fulfilledCalls = 0, rejectedCalls = 0;
      assert.equal(await meter.measure("prepare", () => { fulfilledCalls++; return result; }), result);
      await assert.rejects(meter.measure("publish", () => { rejectedCalls++; throw failure; }), value => value === failure);
      assert.equal(fulfilledCalls, 1); assert.equal(rejectedCalls, 1);
      const report = meter.snapshot();
      assert.equal(report.available, false);
      assert.deepEqual(report.unavailableCodes, [ENGINEERING_TIMING_UNAVAILABLE]);
      assert.equal(JSON.stringify(report).includes("PRIVATE_"), false);
    }
    assert.equal(thenReads, 0);
    // Let strict unhandled-rejection processing run; never await a clock Promise.
    await new Promise(resolve => setImmediate(resolve));
    process.stdout.write("neutral_async_clock_ok\\n");
  `;
  const child = spawnSync(process.execPath, ["--unhandled-rejections=strict", "--input-type=module", "--eval", source],
    { encoding: "utf8", timeout: 10_000, maxBuffer: 128_000 });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stderr, "");
  assert.equal(child.stdout, "neutral_async_clock_ok\n");
});

test("neutral: sum overflow retains prior measurements but marks later duration unavailable", async () => {
  const maximum = BigInt(Number.MAX_SAFE_INTEGER);
  const meter = createEngineeringTiming({ nowNs: at(0n, 0n, maximum, maximum) });
  await meter.measure("guards.profile", () => meter.measure("guards.profile", () => true));
  const row = phase(meter.snapshot(), "guards.profile");
  assert.equal(row.samples, 2); assert.equal(row.resolvedSamples, 2);
  assert.equal(row.measuredSamples, 1); assert.equal(row.unavailableSamples, 1);
  assert.equal(row.sumInclusiveMs, Number(maximum) / 1e6);
  assert.equal(meter.snapshot().available, false);
  assert.equal(meter.snapshot().truncated, true);
  assert.deepEqual(meter.snapshot().unavailableCodes, [ENGINEERING_TIMING_UNAVAILABLE]);
});

test("neutral: long-host absolute clock values remain exact without becoming payload fields", async () => {
  const absolute = BigInt(Number.MAX_SAFE_INTEGER) * 1000n;
  const meter = createEngineeringTiming({ nowNs: at(absolute, absolute + NS) });
  assert.equal(await meter.measure("intake", () => "same"), "same");
  assert.equal(phase(meter.snapshot(), "intake").sumInclusiveMs, 1);
  assert.equal(meter.snapshot().available, true);
  assert.equal(JSON.stringify(meter.snapshot()).includes(absolute.toString()), false);
});

test("neutral: default monotonic clock works without I/O, scientific execution or authorization", async () => {
  const meter = createEngineeringTiming();
  assert.equal(await meter.measure("snapshot", () => 7), 7);
  const value = meter.snapshot(), row = phase(value, "snapshot");
  assert.equal(value.available, true); assert.equal(row.measuredSamples, 1);
  assert.ok(Number.isFinite(row.sumInclusiveMs) && row.sumInclusiveMs >= 0);
  assert.equal(value.instrumentationOnly, true); assert.equal(value.usedForDecisions, false);
});

test("neutral: an unowned, cloned or spoofed collector cannot skip a protected callback", async () => {
  const real = createEngineeringTiming({ nowNs: () => 0n });
  let calls = 0, spoofCalls = 0;
  const spoof = { measure() { spoofCalls++; return "fake bypass"; } };
  for (const collector of [null, spoof, { ...real }, real.snapshot()]) {
    const result = { retained: true };
    assert.equal(await measureEngineeringTiming(collector, "admit.claim", () => { calls++; return result; }), result);
  }
  assert.equal(calls, 4); assert.equal(spoofCalls, 0);
  assert.equal(real.snapshot().phases.length, 0);
});

test("neutral: bounded multi-digit req labels do not become an operational limit", async () => {
  const meter = createEngineeringTiming({ nowNs: () => 0n });
  assert.equal(await meter.measure("claim", () => true, { req: "req-10000" }), true);
  assert.equal(meter.snapshot().requests[0].req, "req-10000");
  assert.equal(meter.snapshot().available, true);
});

const SHA = "a".repeat(64), TASK = "lw-11111111-1111-4111-8111-111111111111";
const CALL = "call-22222222-2222-4222-8222-222222222222";
const NEUTRAL_ROOT = path.join(os.tmpdir(), "engineering-timing-neutral-not-created");
const autoConfig = () => ({ schemaVersion: AUTO_CODEX_SCHEMA, mode: "initial", run: path.join(NEUTRAL_ROOT, "run"),
  instance: path.join(NEUTRAL_ROOT, "instance"), task: TASK, epoch: 1, operationId: "neutral-timing-01",
  adapterRoot: path.join(NEUTRAL_ROOT, "adapter"), adapterFingerprint: SHA, driverSha256: SHA, nodeSha256: SHA,
  runSha256: SHA, prepare: { file: path.join(NEUTRAL_ROOT, "prepare.json"), sha256: SHA },
  profile: { file: path.join(NEUTRAL_ROOT, "profile.json"), sha256: SHA }, releaseFingerprint: SHA, commit: "c".repeat(40) });
const coded = code => Object.assign(new Error("PRIVATE_NEUTRAL_ERROR_BODY"), { code });

// Only the already-supported injected API seam. These DTOs prove orchestration,
// not production deployment/qualification/admission or scientific correctness.
function autoFixture({ total = 3, hook = {} } = {}) {
  const events = [], external = new AbortController(), watch = new AbortController();
  const state = { auto: false, epoch: 0, index: 0, active: null, requests: [], claimed: 0,
    prefix: [], kind: "waiting_user", reason: "not_started", head: 1 };
  const event = (name, ...args) => { events.push([name, ...args]); };
  const api = {
    async prepare() { event("prepare"); },
    async acquire() { event("acquire"); },
    async snapshot() {
      event("snapshot");
      return { stop: false, controlRequest: "none", auto: state.auto, stopped: false, historyFailure: false,
        lock: false, intents: false, machineKind: state.kind, activity: "model_call", machineReason: state.reason,
        requests: state.requests.map(item => ({ ...item })),
        actions: state.active?.state === "queued" ? [{ action: "claim", req: state.active.label }] : [{ action: "intake" }],
        openCallId: state.kind === "flow_complete" || !state.auto ? null : CALL, currentStatus: state.auto ? "sent" : null,
        epoch: state.epoch, dispatchedInEpoch: state.claimed, deliveredPrefix: state.prefix.slice(),
        deliveredCount: state.prefix.length, stageCount: total,
        fresh: state.index === 0 && !state.auto && state.epoch === 0 && !state.requests.length,
        head: { records: state.head, sha256: SHA, runSha256: SHA } };
    },
    async begin() { event("begin"); state.epoch++; state.head++; },
    async markAutoIntent() { event("markAutoIntent"); },
    async autoOn() { event("autoOn"); state.auto = true; state.kind = "executing"; state.reason = null;
      return { accepted: true, seq: 3, action: "auto-on" }; },
    async markAutoResult() { event("markAutoResult"); },
    async firstCall() { event("firstCall"); },
    async deployment() { event("deployment"); },
    async intake() {
      event("intake");
      const item = { label: `req-${String(state.index + 1).padStart(4, "0")}`, state: "queued", claims: 0 };
      state.requests.push(item); state.active = item; state.head++;
      return { queued: 1, skipped: 0 };
    },
    async admit(req, phase) {
      event("admit", req, phase);
      if (hook.admit) await hook.admit(req, phase);
      if (external.signal.aborted || watch.signal.aborted) throw coded("NEUTRAL_ADMISSION_REFUSED");
      return { deadlineAt: "2099-01-01T01:30:00.000Z", deadlineAtMs: 4_071_062_200_000,
        launchTimeoutMs: hook.timeoutMs ?? 60_000 };
    },
    async claim(req) { event("claim", req); state.claimed++; state.active.state = "dispatched"; state.active.claims = 1;
      state.head++; return { claimed: true, label: req, dispatchedInEpoch: state.claimed,
        spawn: { claimToken: "neutral-token", prompt: "PRIVATE_NEUTRAL_PROMPT" } }; },
    async reserve(req) { event("reserve", req); return { startAllowed: true, alreadyReserved: false, recordDir: "PRIVATE_NEUTRAL_PATH" }; },
    async watch(req) { event("watch", req); return { signal: watch.signal, close: async () => event("watchClose", req) }; },
    async launch(req, claimed, reserved, deadline, signal) {
      event("launch", req);
      assert.equal(claimed.spawn.claimToken, "neutral-token"); assert.equal(reserved.startAllowed, true);
      assert.equal(deadline.launchTimeoutMs, hook.timeoutMs ?? 60_000);
      if (hook.launch) return hook.launch(signal, event);
      event("nativeStarted", req); return { passed: true, privateResult: "PRIVATE_NEUTRAL_LAUNCH" };
    },
    async retainFailure(req) { event("retainFailure", req); },
    async publish(req) { event("publish", req); state.active.state = "published"; state.head++;
      return { published: true, answerSha256: SHA, answerBytes: 12, body: "PRIVATE_NEUTRAL_ANSWER" }; },
    async uptake(req) { event("uptake", req); return { status: "received", sha256: SHA, callId: CALL,
      stageId: `neutral_stage_${state.index + 1}`, planPurpose: "stage", afterToolRound: state.index > 0,
      firstClaimAt: "2026-10-12T00:00:00.000Z" }; },
    async audit(req) { event("audit", req); state.active.state = "audited"; state.active = null;
      state.index++; state.head++; state.prefix.push(`neutral_stage_${state.index}`);
      if (state.index === total) state.kind = "flow_complete";
      return { verdict: { clean: true, contaminated: false, exactlyOneAuthor: true, delivered: true }, findingCodes: [],
        coverage: { wholeInitialInputObserved: true, evidenceOfWholeReading: null },
        delivered: { engineStatus: "received", engineByteIdentical: true, answerSha256: SHA } }; },
    async finalAudit() { event("finalAudit"); return { passed: true }; },
    async checkpoint(value) { event("checkpoint"); return value; },
    async stoppedCheckpoint() { event("stoppedCheckpoint"); return { auto: state.auto, remoteAutoStopped: false }; },
    async finish(report) { event("finish", report.kind); state.savedTiming = structuredClone(report.engineeringTiming); },
    async release() { event("release"); },
    async wait() { event("wait"); },
  };
  return { api, events, state, external, count: name => events.filter(item => item[0] === name).length };
}

test("neutral integration: serial Auto controls/admissions/launches remain unchanged and timing is report-only", async () => {
  const fixture = autoFixture(), cfg = autoConfig(), before = structuredClone(cfg); let tick = 0n;
  const report = await runAutoCodex(cfg, { api: fixture.api, timingClock: () => { tick += NS; return tick; } });
  assert.equal(report.kind, "complete"); assert.equal(report.passedUnattended, true);
  assert.equal(report.scientificQualityEstablished, false); assert.equal(report.resetsBudgetsOrDeadlines, false);
  assert.equal(report.automaticRestart, false); assert.deepEqual(cfg, before);
  assert.equal(fixture.count("autoOn"), 1); assert.equal(fixture.count("begin"), 1);
  for (const name of ["claim", "reserve", "launch", "nativeStarted", "publish", "uptake", "audit", "watchClose"]) assert.equal(fixture.count(name), 3);
  assert.deepEqual(fixture.events.slice(0, 10).map(item => item[0]), ["prepare", "acquire", "snapshot", "begin",
    "markAutoIntent", "autoOn", "markAutoResult", "snapshot", "firstCall", "deployment"]);
  for (const request of report.requests) {
    assert.deepEqual(fixture.events.filter(item => item[0] === "admit" && item[1] === request.req).map(item => item[2]), ["claim", "reserve", "launch", "publish"]);
    assert.equal(request.timeoutMs, 60_000); assert.equal(request.deadlineAt, "2099-01-01T01:30:00.000Z");
    assert.equal(Object.hasOwn(request, "engineeringTiming"), false);
  }
  assert.equal(report.engineeringTiming.schemaVersion, ENGINEERING_TIMING_SCHEMA);
  assert.equal(report.engineeringTiming.requests.length, 3);
  assert.equal(phase(report.engineeringTiming, "launch.total").samples, 3);
  assert.equal(JSON.stringify(report.engineeringTiming).includes("PRIVATE_"), false);
  assert.deepEqual(fixture.state.savedTiming, report.engineeringTiming);
  assert.equal(phase(report.engineeringTiming, "finish"), undefined);
  assert.equal(phase(report.engineeringTiming, "release"), undefined);
});

test("neutral integration: telemetry clock failure changes no operational report fields or API sequence", async () => {
  const normal = autoFixture(), unavailable = autoFixture();
  const first = await runAutoCodex(autoConfig(), { api: normal.api, timingClock: () => 0n });
  const second = await runAutoCodex(autoConfig(), { api: unavailable.api,
    timingClock: () => { throw new Error("PRIVATE_TIMING_CLOCK"); } });
  const operational = report => { const value = structuredClone(report); delete value.engineeringTiming;
    delete value.startedAt; delete value.endedAt; return value; };
  assert.deepEqual(operational(second), operational(first)); assert.deepEqual(unavailable.events, normal.events);
  assert.equal(second.engineeringTiming.available, false);
  assert.deepEqual(second.engineeringTiming.unavailableCodes, [ENGINEERING_TIMING_UNAVAILABLE]);
  assert.equal(JSON.stringify(second.engineeringTiming).includes("PRIVATE_"), false);
});

test("neutral integration: refused reserve admission remains terminal without reserve, launch or retry", async () => {
  const fixture = autoFixture({ hook: { admit: (req, phase) => { if (phase === "reserve") throw coded("NEUTRAL_RESERVE_REFUSED"); } } });
  const report = await runAutoCodex(autoConfig(), { api: fixture.api, timingClock: () => 0n });
  assert.equal(report.kind, "stopped"); assert.equal(report.errorCode, "NEUTRAL_RESERVE_REFUSED");
  assert.equal(report.passedUnattended, false); assert.equal(report.requests.length, 0);
  assert.equal(fixture.count("claim"), 1); assert.equal(fixture.count("reserve"), 0);
  assert.equal(fixture.count("launch"), 0); assert.equal(fixture.count("publish"), 0);
  assert.equal(fixture.count("autoOn"), 1); assert.equal(fixture.count("release"), 1);
  assert.equal(phase(report.engineeringTiming, "admit.reserve").rejectedSamples, 1);
  assert.equal(JSON.stringify(report.engineeringTiming).includes("PRIVATE_"), false);
});

test("neutral integration: explicit failed author retains failure once and never publishes", async () => {
  const fixture = autoFixture({ hook: { launch: async () => ({ passed: false }) } });
  const report = await runAutoCodex(autoConfig(), { api: fixture.api, timingClock: () => 0n });
  assert.equal(report.kind, "stopped"); assert.equal(report.errorCode, "AUTO_CODEX_AUTHOR_FAILED_OR_INTERRUPTED");
  assert.equal(report.passedUnattended, false); assert.equal(fixture.count("launch"), 1);
  assert.equal(fixture.count("retainFailure"), 1); assert.equal(fixture.count("publish"), 0);
  assert.equal(fixture.count("watchClose"), 1); assert.equal(fixture.count("autoOn"), 1);
  assert.equal(phase(report.engineeringTiming, "retainFailure").samples, 1);
});

test("neutral integration: thrown launch error retains original stop code and closes watch without retry", async () => {
  const fixture = autoFixture({ hook: { launch: async () => { throw coded("NEUTRAL_LAUNCH_ERROR"); } } });
  const report = await runAutoCodex(autoConfig(), { api: fixture.api, timingClock: () => 0n });
  assert.equal(report.errorCode, "NEUTRAL_LAUNCH_ERROR"); assert.equal(report.kind, "stopped");
  assert.equal(fixture.count("launch"), 1); assert.equal(fixture.count("watchClose"), 1);
  assert.equal(fixture.count("retainFailure"), 0); assert.equal(fixture.count("publish"), 0);
  assert.equal(phase(report.engineeringTiming, "launch.total").rejectedSamples, 1);
  assert.equal(JSON.stringify(report.engineeringTiming).includes("PRIVATE_"), false);
});

test("neutral integration: absolute timeout stays active during asynchronous launch preflight", async () => {
  const fixture = autoFixture({ hook: { timeoutMs: 1, launch: async (signal, event) => {
    await new Promise(resolve => setTimeout(resolve, 8));
    if (signal.aborted) throw coded("NEUTRAL_DEADLINE_EXPIRED");
    event("nativeStarted"); return { passed: true };
  } } });
  const report = await runAutoCodex(autoConfig(), { api: fixture.api, timingClock: () => 0n });
  assert.equal(report.kind, "stopped"); assert.equal(report.errorCode, "NEUTRAL_DEADLINE_EXPIRED");
  assert.equal(fixture.count("nativeStarted"), 0); assert.equal(fixture.count("publish"), 0);
  assert.equal(fixture.count("watchClose"), 1); assert.equal(fixture.count("launch"), 1);
  assert.equal(report.requests.length, 0); assert.equal(report.resetsBudgetsOrDeadlines, false);
});
