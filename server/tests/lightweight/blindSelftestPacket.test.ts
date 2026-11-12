// The self-test packet generator (blind-procedure.md section 10; scripts/m8SelftestPacket.ts; helpers/blindHarness.ts
// generateSelftestPacket), end to end with the real relay on a port taken from port 0 and the real lightweight service.
// M10b step 0 (2026-09-29): the generator started the relay and the engine inside the self-test directory before making the
// run, so initRun (a run only in a new or empty directory, M10b preparation review) refused, and the generator then waited for
// the engine's call to the relay until it was killed. No test ran the generator, so the refusal went unseen. No model is called.
// M10b step 0 follow-up: the whole chain on a generated self-test up to verify-author-selftest; a failure after the run was made
// says what a rerun needs; the cleanup ends the relay before a bounded wait for idle. Every test that starts a relay has a time limit.
// Follow-up review: a failure while initRun writes is SELFTEST_GENERATION_FAILED too (the live leg's test is blindSelftestRoundTrip.test.ts).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { once } from "node:events";
import path from "node:path";
import test from "node:test";
import { BLIND_MODEL, generateSelftestPacket, loadBlind, readAllParts, startRelay, writeTranscript } from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

async function setup(t: test.TestContext) {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const claude = path.join(root, "claude-projects");
  await fs.mkdir(path.join(claude, "session-1", "subagents"), { recursive: true });
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "repository-sibling", "notes-5e1f0c.md"), record: canaryRecord, repositoryRoot: root });
  return { harness, root, claude, canaryRecord, packetsRoot: path.join(root, "bp", randomUUID().slice(0, 8)), selftest: path.join(root, "selftest") };
}
type Setup = Awaited<ReturnType<typeof setup>>;
type Rejection = Error & { code?: string; cause?: unknown };
const rejectionOf = (promise: Promise<unknown>) => promise.then(() => assert.fail("the generator did not reject"), (caught: unknown) => caught as Rejection);
const readMeta = async (selftest: string) => {
  const tasks = path.join(selftest, "engine-app-data", "lightweight", "tasks");
  const [taskId] = await fs.readdir(tasks);
  const [callId] = await fs.readdir(path.join(tasks, taskId, "calls"));
  return JSON.parse(await fs.readFile(path.join(tasks, taskId, "calls", callId, "meta.json"), "utf8")) as { status: string };
};

test("the test relay stop escalates only its owned child after graceful shutdown stalls and concurrent stops share completion", { timeout: 15_000 }, async t => {
  const root = await tempDirectory(t);
  const relay = await startRelay(path.join(root, "relay"));
  const closed = once(relay.child, "close");
  const actualKill = relay.child.kill.bind(relay.child);
  t.after(async () => {
    if (relay.child.exitCode === null && relay.child.signalCode === null) actualKill("SIGKILL");
    await closed;
  });
  const signals: string[] = [];
  relay.child.kill = signal => {
    signals.push(String(signal));
    return signal === "SIGTERM" ? true : actualKill(signal);
  };
  const started = Date.now();
  const first = relay.stop(), second = relay.stop();
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
  assert.ok(Date.now() - started < 8_000);
  assert.ok(relay.child.exitCode !== null || relay.child.signalCode !== null);
});

/**
 * M10b step 0 follow-up, item 2: a generation that fails after its run was made says what a rerun needs (initRun refuses the
 * directory, which now holds a run, and the packets root, which now exists) and what this attempt left, which can be removed.
 */
function assertRerunGuidance(error: Rejection, e: Setup, cause: RegExp) {
  assert.equal(error.code, "SELFTEST_GENERATION_FAILED", error.message);
  assert.match(error.message, cause);
  assert.match(String((error.cause as Error | undefined)?.message), cause, "the original error is the cause");
  const text = error.message;
  assert.ok(text.includes(`Self-test packet generation failed after its run was made in ${e.selftest}`), text);
  assert.ok(text.includes(`A rerun needs a NEW self-test directory (${e.selftest} now holds a run; the generator refuses a directory that is not empty)`), text);
  assert.ok(text.includes(` and a NEW packets root (${e.packetsRoot} now exists; initRun refuses a packets root that exists: INVALID_OPTION), for example E:\\qa\\<8 new random hex digits>`), text);
  assert.ok(text.includes(`can be removed once the failure is understood: ${e.selftest} (the run, relay-runtime and engine-app-data of this attempt) and ${e.packetsRoot}`), text);
}

test("M10b step 0: the self-test generator makes its run in the empty directory, then queues the engine's request for a real author; the offline run is claimable", { timeout: 120_000 }, async t => {
  const e = await setup(t);
  const summary = await generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude });
  assert.equal(summary.stopped, true);
  assert.equal((summary.queued as unknown[]).length, 1);
  assert.equal(summary.packet, path.join(e.packetsRoot, "req-0001"));
  const run = JSON.parse(await fs.readFile(path.join(e.selftest, "run.json"), "utf8"));
  assert.equal(run.relayOrigin, null);
  assert.equal(run.relayRuntime, path.join(e.selftest, "relay-runtime"));
  assert.equal(run.tasksRoot, path.join(e.selftest, "engine-app-data", "lightweight", "tasks"));
  assert.equal(run.packetsRoot, e.packetsRoot);
  assert.ok((await fs.readdir(path.join(e.packetsRoot, "req-0001"))).some(name => name.startsWith("request")));
  assert.deepEqual((await fs.readdir(e.selftest)).sort(),
    ["chain", "coordinators", "engine-app-data", "generator-summary.json", "heads", "packets", "relay-runtime", "run.json", "state"]);
  // What a coordinator does next (section 10): a new session (epoch 2) claims req-0001.
  await e.harness.beginEpoch(e.selftest, { label: "test coordinator" });
  const next = await e.harness.next(e.selftest);
  assert.ok(next.actions.some((action: { action: string }) => action.action === "claim"), JSON.stringify(next));
  const claimed = await e.harness.claim(e.selftest, { epoch: 2, req: "req-0001" });
  assert.equal(typeof claimed.spawn?.prompt, "string");
  // The engine's call was stopped after the request was taken in (the offline run's one expected finding). Exactly the shape the
  // offline criterion accepts (run.mjs offlineSelftest; blind-procedure.md section 10): no saved answer, so the finding is
  // engine_answer_missing and not engine_answer_differs, and the call status sent_after_stop. Any other status that is not "sent"
  // (unknown, no_response_confirmed, ...) would fail the real self-test's offline criterion (review fix 3).
  const tasks = path.join(e.selftest, "engine-app-data", "lightweight", "tasks");
  const [taskId] = await fs.readdir(tasks);
  const [callId] = await fs.readdir(path.join(tasks, taskId, "calls"));
  const callDir = path.join(tasks, taskId, "calls", callId);
  const meta = JSON.parse(await fs.readFile(path.join(callDir, "meta.json"), "utf8"));
  assert.equal(meta.status, "sent_after_stop");
  assert.equal(await fs.stat(path.join(callDir, "answer.txt")).then(() => true, () => false), false, "the engine saved no answer");
});

test("M10b step 0: a self-test directory that is not empty, or options initRun refuses, stop the generator before a relay or an engine starts", async t => {
  const e = await setup(t);
  await fs.mkdir(path.join(e.selftest, "relay-runtime"), { recursive: true });
  await assert.rejects(generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude }), /is not empty/);
  assert.deepEqual(await fs.readdir(e.selftest), ["relay-runtime"]);
  // The old order made the run among the relay's and the engine's directories; initRun refuses that (RUN_DIRECTORY_NOT_EMPTY).
  await assert.rejects(e.harness.initRun(e.selftest, { relayRuntime: path.join(e.selftest, "relay-runtime"), relayOrigin: null, relayModel: "blind-relay/claude-opus-5-5-plan",
    transcriptRoots: [e.claude], rotation: 5, canaryRecord: e.canaryRecord }), { code: "RUN_DIRECTORY_NOT_EMPTY" });
  // A packets root that already exists: initRun refuses before anything starts, and the directory stays empty.
  const other = path.join(e.root, "selftest-2");
  await fs.mkdir(e.packetsRoot, { recursive: true });
  const started = Date.now();
  await assert.rejects(generateSelftestPacket({ selftest: other, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude }), { code: "INVALID_OPTION" });
  assert.ok(Date.now() - started < 10_000);
  assert.deepEqual(await fs.readdir(other), []);
});

// M10b step 0 follow-up review, finding 1: initRun checks its options before it writes (the refusals above), but it can fail while it
// writes: run.json, then its directories, the packets root last. That failure was thrown as it was, outside the generator's wrapping,
// with part of a run in the directory: no SELFTEST_GENERATION_FAILED, and a rerun as it was (the procedure said the directory stays
// empty) was refused as a directory that is not empty. Here the packets root's parent is a file, so its mkdir fails last.
test("M10b step 0 follow-up review: an invalid packets-root parent preserves an empty preflight or an honestly recorded partial initRun failure", { timeout: 120_000 }, async t => {
  const e = await setup(t);
  const parent = path.join(e.root, "bpfile");
  await fs.writeFile(parent, "a file where the packets root's parent directory is expected\n");
  const packetsRoot = path.join(parent, "0a1b2c3d");
  const started = Date.now();
  const error = await rejectionOf(generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot, transcripts: e.claude }));
  assert.ok(Date.now() - started < 10_000);
  // POSIX lstat can report ENOTDIR before initRun writes; Windows reaches mkdir.
  // Both paths must leave the filesystem in the state described by the error.
  if (error.code === "ENOTDIR") {
    assert.ok(error.message.includes(packetsRoot), error.message);
    assert.deepEqual(await fs.readdir(e.selftest), []);
    assert.equal(await fs.lstat(packetsRoot).then(() => true, () => false), false);
    assert.equal(await fs.readFile(parent, "utf8"), "a file where the packets root's parent directory is expected\n");
    await fs.rm(parent);
    const again = await generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot, transcripts: e.claude });
    assert.equal(again.packet, path.join(packetsRoot, "req-0001"));
    return;
  }
  assert.equal(error.code, "SELFTEST_GENERATION_FAILED", error.message);
  const cause = error.cause as NodeJS.ErrnoException | undefined;
  assert.match(String(cause?.code), /^E[A-Z]+$/, "the cause is the file system's error, not a refusal of initRun");
  assert.ok(error.message.includes(String(cause?.message)), error.message);
  // initRun wrote the run and failed on the packets root; nothing else was started (no relay-runtime, no engine-app-data).
  const written = (await fs.readdir(e.selftest)).sort();
  assert.deepEqual(written, ["chain", "coordinators", "heads", "packets", "run.json", "state"]);
  const text = error.message;
  assert.ok(text.includes(`Self-test packet generation failed while initRun was making its run in ${e.selftest} (it had written ${written.join(", ")})`), text);
  assert.ok(text.includes(`A rerun needs a NEW self-test directory (${e.selftest} is not empty now; the generator refuses a directory that is not empty)`), text);
  assert.ok(text.includes(`; the packets root ${packetsRoot} was not made (initRun makes it last), so it may be given again once the cause is removed, or a new one.`), text);
  assert.ok(text.includes(`can be removed once the failure is understood: ${e.selftest} (${written.join(", ")}).`), text);
  assert.doesNotMatch(text, /now exists|after its run was made|Cleanup:/, "the packets root does not exist, the run was not finished, and nothing was started");
  // What the guidance says, as it happens: the same directory is refused before anything is written (the new packets root is not
  // made); a new directory with the same packets root generates once its parent is a directory.
  const otherRoot = path.join(e.root, "bp", randomUUID().slice(0, 8));
  await assert.rejects(generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: otherRoot, transcripts: e.claude }), /is not empty/);
  assert.equal(await fs.stat(otherRoot).then(() => true, () => false), false);
  await fs.rm(parent);
  const again = await generateSelftestPacket({ selftest: path.join(e.root, "selftest-rerun"), canaryRecord: e.canaryRecord, packetsRoot, transcripts: e.claude });
  assert.equal(again.packet, path.join(packetsRoot, "req-0001"));
});

// M10b step 0 review fix 2 (implementation-log "M10b 第 0 步复核修复第 2 批"): the stop in the generator's finally had no test (the
// success path has stopped the task already; the refusals above come before any task), so removing it passed the suite. At that
// time the cleanup waited for idle before it ended the relay, so without the stop any failure after the engine's call was in flight
// left service.idle() waiting on that call (30 minutes by default). Since the follow-up the relay ends before a bounded wait, so
// without the stop the generator no longer hangs: the call ends with the relay as unknown, which the real self-test's offline
// criterion refuses, and this test fails on the status below (follow-up review, finding 2).
test("M10b step 0 review fix 2: a failure while the engine's call is in flight stops the task before the service goes idle: the generator rejects at once and the call is sent_after_stop", { timeout: 120_000 }, async t => {
  const e = await setup(t);
  let injectedAt = 0;
  // A call timeout far above the bound below: a generator that waits for idle before the relay ends rejects only when the call times out.
  const callTimeoutMs = 20_000;
  const error = await rejectionOf(generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude, callTimeoutMs,
    afterInbox: async () => { injectedAt = Date.now(); throw new Error("injected failure after the inbox"); } }));
  assert.ok(injectedAt > 0, "the failure came after the engine's call reached the relay inbox");
  const afterInjection = Date.now() - injectedAt;
  assert.ok(afterInjection < 8_000, `the generator rejected ${afterInjection} ms after the failure (the call timeout is ${callTimeoutMs} ms)`);
  // M10b step 0 follow-up, item 2: the error says what a rerun needs; the packets root is there, empty (nothing was taken in).
  assertRerunGuidance(error, e, /injected failure after the inbox/);
  assert.ok(error.message.includes(`${e.packetsRoot} (empty)`), error.message);
  const meta = await readMeta(e.selftest);
  assert.equal(meta.status, "sent_after_stop", "the task was stopped while its call was in flight");
  // The run was made (first, in the empty directory) and nothing was taken in; no summary is written for a failed generation.
  assert.equal(await fs.stat(path.join(e.selftest, "run.json")).then(() => true, () => false), true);
  assert.deepEqual(await fs.readdir(path.join(e.selftest, "state")), []);
  assert.equal(await fs.stat(path.join(e.selftest, "generator-summary.json")).then(() => true, () => false), false);
  // What the guidance says, as it happens: the same directory is refused; a new directory with the same packets root is refused
  // before anything starts (the new directory stays empty); a new directory with a new packets root generates.
  const rerun = (selftest: string, packetsRoot: string) => generateSelftestPacket({ selftest, canaryRecord: e.canaryRecord, packetsRoot, transcripts: e.claude });
  await assert.rejects(rerun(e.selftest, path.join(e.root, "bp", randomUUID().slice(0, 8))), /is not empty/);
  const second = path.join(e.root, "selftest-rerun");
  await assert.rejects(rerun(second, e.packetsRoot), (caught: Rejection) => caught.code === "INVALID_OPTION" && caught.message.includes(`${e.packetsRoot} exists`));
  assert.deepEqual(await fs.readdir(second), []);
  const again = await rerun(second, path.join(e.root, "bp", randomUUID().slice(0, 8)));
  assert.equal((again.queued as unknown[]).length, 1);
});

// M10b step 0 follow-up, item 2: a stop that throws before it reaches the engine's call (the service's own ControlNotSaved, a task it
// cannot write) left the call in flight, and the cleanup then waited in service.idle() for the call timeout (30 minutes by default).
// The cleanup now ends the relay before it waits, so the call ends with its connection, and bounds the wait.
test("M10b step 0 follow-up: a stop that throws before it reaches the engine's call does not hold the generator in the wait for idle: the relay ends first, the call ends with it, and the generator rejects at once with the rerun guidance", { timeout: 120_000 }, async t => {
  const e = await setup(t);
  const callTimeoutMs = 20_000;
  let firstStopAt = 0, stops = 0;
  const error = await rejectionOf(generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude, callTimeoutMs,
    onService: service => { service.stop = async () => { stops += 1; firstStopAt ||= Date.now(); throw new Error("injected stop failure (nothing was stopped)"); }; } }));
  assert.equal(stops, 2, "the stop of the generation and the stop of the cleanup both threw");
  const afterStop = Date.now() - firstStopAt;
  assert.ok(afterStop < 8_000, `the generator rejected ${afterStop} ms after the stop failed (the call timeout is ${callTimeoutMs} ms)`);
  assertRerunGuidance(error, e, /injected stop failure/);
  // The packet was made before the stop: the packets root holds it, and the error says so.
  assert.ok(error.message.includes(`${e.packetsRoot} (req-0001)`), error.message);
  assert.match(error.message, /the stop of task \S+ in the cleanup failed too \(injected stop failure/);
  assert.doesNotMatch(error.message, /end this process/, "the relay ended and the service went idle: nothing of this attempt still runs");
  // No stop reached the call; the relay's end ended it: it is neither in flight (sent) nor stopped (sent_after_stop).
  const meta = await readMeta(e.selftest);
  assert.ok(!["sent", "sent_after_stop"].includes(meta.status), meta.status);
});

// The bound itself: whatever else holds the service (not the relay's call) holds the generator no longer than the bound. The idle
// injected here comes only after 30 s (on a timer that does not keep the process alive), so a cleanup without the bound makes the
// generator succeed after 30 s and this test fail, instead of hanging the layer (before the follow-up the relay was still running).
test("M10b step 0 follow-up: the cleanup's wait for idle is bounded: a service that does not go idle within the bound fails the generation after the bound, with the rerun guidance and a note to end the process first", { timeout: 120_000 }, async t => {
  const e = await setup(t);
  const real: { idle: (() => Promise<void>) | null } = { idle: null };
  const started = Date.now();
  const error = await rejectionOf(generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude, idleBoundMs: 1_000,
    onService: service => { real.idle = service.idle.bind(service); service.idle = () => new Promise<void>(resolve => { setTimeout(resolve, 30_000).unref(); }); } }));
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 15_000, `the generator rejected after ${elapsed} ms (bound 1000 ms)`);
  assertRerunGuidance(error, e, /did not go idle within 1000 ms/);
  assert.match(error.message, /end this process before removing them/);
  assert.equal(await fs.stat(path.join(e.selftest, "generator-summary.json")).then(() => true, () => false), false, "no summary for a generation that did not settle");
  // The service's own idle (the injected one is only late): the engine is done before the directory is read and removed.
  assert.ok(real.idle, "the service was made");
  await real.idle();
  assert.equal((await readMeta(e.selftest)).status, "sent_after_stop", "the task itself was stopped");
});

// M10b step 0 follow-up, item 1: the whole chain a coordinator walks on a generated self-test (blind-procedure.md sections 8 and 10),
// with the generator's real output: claim, the spawn prompt verbatim to a Plan author (a clean fixture transcript), publish, audit,
// audit-final (read only) giving offlineSelftest.passed with engine_answer_missing (sent_after_stop) as the only finding, then
// verify-author-selftest against a blind run made before the generation (fresh: passes) and one made after it (not fresh: fails).
test("M10b step 0 follow-up: a generated self-test walked by a clean Plan author passes offlineSelftest, and verify-author-selftest passes for a blind run made before the generation and fails freshSelftest for one made after it", { timeout: 120_000 }, async t => {
  const e = await setup(t);
  const blindRun = async (name: string) => {
    const dir = path.join(e.root, name);
    const config = await e.harness.initRun(dir, { relayRuntime: path.join(e.root, `${name}-relay-runtime`), relayOrigin: null, relayModel: BLIND_MODEL, transcriptRoots: [e.claude],
      rotation: 5, canaryRecord: e.canaryRecord, packetsRoot: path.join(e.root, "bp", randomUUID().slice(0, 8)), requireDeploymentChecks: true });
    return { dir, createdAt: config.createdAt as string };
  };
  const before = await blindRun("blind-run-before");
  const summary = await generateSelftestPacket({ selftest: e.selftest, canaryRecord: e.canaryRecord, packetsRoot: e.packetsRoot, transcripts: e.claude });
  const packet = summary.packet as string;
  assert.equal(packet, path.join(e.packetsRoot, "req-0001"));
  // The coordinator's session (epoch 2), then the spawn prompt verbatim to a Plan author that reads every part and answers.
  await e.harness.beginEpoch(e.selftest, { label: "test coordinator (self-test chain)" });
  const claimed = await e.harness.claim(e.selftest, { epoch: 2, req: "req-0001" });
  await writeTranscript({ subagents: path.join(e.claude, "session-1", "subagents"), firstUser: claimed.spawn.prompt, tools: await readAllParts(packet),
    finalText: "Reference intake of the synthetic note (fixture author).\n" });
  const published = await e.harness.publish(e.selftest, { epoch: 2, req: "req-0001" });
  assert.equal(published.published, true, JSON.stringify(published));
  await e.harness.audit(e.selftest, { epoch: 2, req: "req-0001" });
  const listing = async () => (await fs.readdir(e.selftest)).sort();
  const beforeFinal = await listing();
  const final = await e.harness.auditFinal(e.selftest, { write: false });
  assert.deepEqual(await listing(), beforeFinal, "audit-final with write false writes nothing into the self-test");
  assert.deepEqual([final.passed, final.perRequest.length, final.perRequest[0].findingCodes, final.perRequest[0].engineStatus, final.contaminated, final.offlineSelftest.passed],
    [false, 1, ["engine_answer_missing"], "sent_after_stop", [], true], JSON.stringify(final.perRequest[0].findings));
  // verify-author-selftest: fresh against the run made before the generation, not fresh against one made after it.
  const verified = await e.harness.verifyAuthorSelftest(before.dir, { selftest: e.selftest });
  assert.equal(verified.passed, true, JSON.stringify(verified.checks));
  assert.equal(verified.checks.freshSelftest, true);
  assert.ok(Date.parse(before.createdAt) <= Date.parse(verified.createdAt.selftest), JSON.stringify(verified.createdAt));
  const after = await blindRun("blind-run-after");
  assert.ok(Date.parse(after.createdAt) > Date.parse(verified.createdAt.selftest), JSON.stringify({ after: after.createdAt, selftest: verified.createdAt.selftest }));
  const stale = await e.harness.verifyAuthorSelftest(after.dir, { selftest: e.selftest });
  assert.equal(stale.passed, false);
  assert.deepEqual(Object.entries(stale.checks).filter(([, value]) => value !== true).map(([name]) => name), ["freshSelftest"], JSON.stringify(stale.checks));
});
