// M11b attempt 3 (owner decisions Q3 (a) and (b) of 2026-09-30; implementation-log "M11b 第 3 次尝试准备 part A"): the stops D7 and D8 as
// mechanical gates of the harness. In run-04 the coordinator's step script claimed req-0010 25 s after req-0009's contaminated audit was
// chained, because nothing stopped a claim; and req-0007 was closed after its engine call's deadline had passed (status unknown) and its author
// had been interrupted, a close that could never meet passedExceptClosed, noticed only at audit-final. A run whose run.json has stopGates (prepare
// gives every run STOP_GATES) now stops:
//   - D7: as soon as a chained per-request audit (or one an interrupted audit left) found its request contaminated;
//   - D8: as soon as a close can never meet passedExceptClosed, judged at the close (the call no longer in flight, an author interrupted or given
//     operator input, a close its author did not force) and again later on the call (a deadline passed, a late answer, another exit);
// claim and redispatch refuse before anything is written (CONTAMINATION_STOP, ACCEPTANCE_LOST), next names the stop and the pre-written steps
// first and closes what is queued, status reports it, close records the D8 judgement in closed.json. A run without stopGates behaves exactly as
// before. The D8 judgement at the close agrees with audit-final's (closedRequestConditions). Offline; the engine's calls are fixture call
// directories; authors are scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_CLI, BLIND_DIR, BLIND_MODEL, blindUrl, type BlindPrepareModule, cleanAuthor, constructedTaskInput, dropLastChainRecord, loadBlind, offlineRun, type OfflineRun, packetOf, PREPARE_CLI,
  readAllParts, relayService, startRelay, subagentsOf, waitForInbox, writeTranscript,
} from "./helpers/blindHarness.js";
import { cutHandbackAuthor } from "./helpers/blindHandback.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
interface StopGateModule {
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
  STOP_STEPS: readonly string[];
  CLOSE_ACCEPTABLE_CALL_STATUSES: readonly string[];
  validStopGates(value: unknown): boolean;
  closedCallLoss(call: Json): Json[];
  acceptanceAtClose(input: { call?: Json; authors?: Json[]; attempts?: Json[] }): { lost: boolean; reasons: Json[] };
  attemptLoss(attempts: Json[]): Json[];
  stopGateState(input: { stopGates?: Json; audits?: Json[]; closes?: Json[] }): Json;
  callFacts(taskId: string, callId: string, meta: Json, files: string[]): Json;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const gates = await import(blindUrl("run.mjs")) as unknown as StopGateModule;
const STAGE = "data_intake_validation";
const at = (seconds: number) => new Date(Date.UTC(2026, 8, 30, 14, 51, 0) + seconds * 1000).toISOString();
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;
const INTERRUPTED = "[Request interrupted by user]";
const codes = (reasons: Json[]) => reasons.map((item: Json) => item.code);

/** The outcome of a command that may be refused: its value, or { code, message, details }. */
async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/**
 * An offline run with one engine call per request under a fixture tasks root (request.md is the request's bytes, so intake binds each request
 * to its call), all three requests taken in; with stopGates unless plain.
 */
async function gatedRun(t: TestContext, { plain = false }: { plain?: boolean } = {}) {
  const requests = ["The stage's first request (fixture).\nSecond line.\n", "The stage asked again (fixture).\nSecond line.\n", "The next stage's request (fixture).\nSecond line.\n"];
  const tasks = await tempDirectory(t);
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  const setCall = async (index: number, status: string, extra: Record<string, unknown> = {}) => {
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status, model: { id: BLIND_MODEL }, preparedAt: at(index * 100),
      history: [{ status: "prepared", at: at(index * 100) }, { status: "sent", at: at(index * 100) }, ...(status === "sent" ? [] : [{ status, at: at(index * 100 + 50) }])], ...extra }));
  };
  for (const [index, text] of requests.entries()) {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await setCall(index, "sent");
  }
  const run = await offlineRun(t, requests, { tasksRoot: tasks, ...(plain ? {} : { stopGates: gates.STOP_GATES }) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 3);
  return { run, tasks, taskId, calls, callDir, setCall };
}
type Gated = Awaited<ReturnType<typeof gatedRun>>;
const claim = (e: Gated, req: string) => harness.claim(e.run.runDir, { epoch: 1, req });
const chainFiles = async (run: OfflineRun) => (await fs.readdir(path.join(run.runDir, "chain"))).filter(name => !name.startsWith(".")).sort();
/** Every file of the run directory and the packets root, by path and size (what "nothing written" is checked against). */
async function listing(run: OfflineRun): Promise<string[]> {
  const out: string[] = [];
  const walk = async (root: string, prefix: string) => {
    for (const entry of (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else out.push(`${prefix}${entry.name} ${(await fs.stat(full)).size}`);
    }
  };
  await walk(run.runDir, "run/");
  await walk(run.packetsRoot, "packets/");
  return out;
}
/** The run-04 req-0009 shape (synthetic): the author reads every part, then shows the parts' heads with a shell loop. */
async function loopAuthor(run: OfflineRun, req: string, prompt: string) {
  const packet = packetOf(run, req);
  const loop = `cd "${packet.split(path.sep).join("/")}/parts" && for f in part-0*.txt; do echo "== $f"; head -c 200 "$f"; echo; done`;
  return writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [...await readAllParts(packet), { name: "Bash", input: { command: loop }, result: "== part-001.txt\nThe stage" }],
    finalText: "An answer after a shell loop over the parts (fixture).\n" });
}
/** An author interrupted by the operator (the run-04 req-0007 shape): it read the packet, then the interruption, no answer. */
const interruptedAuthor = async (run: OfflineRun, req: string, prompt: string) =>
  writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: await readAllParts(packetOf(run, req)), finalText: "", noFinal: true, laterUser: [INTERRUPTED] });
/** M10b req-0011's author: a hand-back cut by the classifier, a forced close with a clean author. */
const cutAuthor = (run: OfflineRun, req: string, prompt: string) => cutHandbackAuthor({ subagents: subagentsOf(run), prompt, packet: packetOf(run, req) });

test("M11b attempt 3 (Q3 (a), (b)): the gate logic is pure — validStopGates, closedCallLoss by call status, answer, receipt and exit, acceptanceAtClose (the M10b req-0011 shape is kept, run-04's req-0007 shape is lost, each reason alone), stopGateState (only an enforced gate stops)", () => {
  assert.deepEqual(gates.STOP_GATES, { contamination: true, acceptanceLost: true });
  assert.deepEqual([...gates.CLOSE_ACCEPTABLE_CALL_STATUSES], ["prepared", "sent", "sent_after_stop"]);
  assert.equal(gates.STOP_STEPS.length, 6);
  assert.match(gates.STOP_STEPS[0], /close means close and stop only: no resume, no auto-on, no exit/);
  assert.match(gates.STOP_STEPS[1], /control --action stop/);
  assert.match(gates.STOP_STEPS[2], /with the services up and the relay idle: blind\.mjs audit-final/);
  assert.match(gates.STOP_STEPS[4], /Kernel-Power/);
  for (const good of [{ contamination: true, acceptanceLost: true }, { contamination: false, acceptanceLost: true }, { acceptanceLost: false, contamination: false }]) assert.equal(gates.validStopGates(good), true);
  for (const bad of [null, true, [], {}, { contamination: true }, { contamination: "yes", acceptanceLost: true }, { contamination: true, acceptanceLost: true, extra: true }]) assert.equal(gates.validStopGates(bad), false, JSON.stringify(bad));

  const call = (status: string, files = ["inputs.json", "meta.json", "request.md"], extra: Json = {}) => gates.callFacts("lw-x", "call-x", { stageId: STAGE, status, preparedAt: at(0), ...extra }, files);
  assert.deepEqual(codes(gates.closedCallLoss(null)), ["call_unreadable"]);
  for (const status of ["prepared", "sent", "sent_after_stop"]) assert.deepEqual(gates.closedCallLoss(call(status)), [], status);
  for (const status of ["unknown", "received", "no_response_confirmed"]) assert.deepEqual(codes(gates.closedCallLoss(call(status))), ["call_not_in_flight"], status);
  assert.deepEqual(codes(gates.closedCallLoss(call("received", ["answer.txt", "meta.json", "request.md"], { receipt: { finishReason: "stop" } }))), ["call_not_in_flight", "call_answer_saved"]);
  assert.deepEqual(codes(gates.closedCallLoss(call("sent_after_stop", ["meta.json", "partial-answer.txt", "request.md"]))), ["call_answer_saved"], "a partial answer saved after the stop");
  assert.deepEqual(gates.closedCallLoss(call("sent_after_stop", undefined, { resolution: { exit: "retry_after_check", at: at(90) } })), [], "the standard sequence done");
  assert.deepEqual(codes(gates.closedCallLoss(call("sent_after_stop", undefined, { resolution: { exit: "continue_with_limitation_new_call", at: at(90) } }))), ["call_resolution_other"]);

  const clean = { copy: "closed-author-1.jsonl", verdictAtClose: { kind: "handback_unclear", answered: false, forced: true }, operatorInputs: 0, interruptions: 0 };
  // M10b req-0011: its call was still in flight at the close, its author clean and forcing the close: not lost (owner decision Q3 (b)).
  assert.deepEqual(gates.acceptanceAtClose({ call: call("sent"), authors: [clean] }), { lost: false, reasons: [] });
  assert.deepEqual(gates.acceptanceAtClose({ call: call("sent") }), { lost: false, reasons: [] }, "a claimed request whose author was never dispatched");
  // run-04 req-0007: the deadline passed while the machine slept (unknown), and the owner's interruption reached the author.
  const interrupted = { copy: "closed-author-1.jsonl", verdictAtClose: { kind: "interrupted", answered: false, forced: true }, operatorInputs: 1, interruptions: 1 };
  const req0007 = gates.acceptanceAtClose({ call: call("unknown"), authors: [interrupted] });
  assert.deepEqual([req0007.lost, codes(req0007.reasons)], [true, ["call_not_in_flight", "author_interrupted"]]);
  // Each reason alone.
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("sent"), authors: [interrupted] }).reasons), ["author_interrupted"]);
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("unknown"), authors: [clean] }).reasons), ["call_not_in_flight"]);
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("sent"), authors: [{ ...clean, operatorInputs: 1 }] }).reasons), ["author_operator_input"]);
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("sent"), authors: [{ ...clean, verdictAtClose: { kind: "working", answered: false, forced: false } }] }).reasons), ["author_not_forced"]);
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("sent"), authors: [{ ...clean, verdictAtClose: null }] }).reasons), ["author_not_forced"], "no verdict at the close");
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("sent"), authors: [clean], attempts: [{ file: "a.jsonl", operatorInputs: 1, interruptions: 1 }] }).reasons), ["attempt_interrupted"]);
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: call("sent"), attempts: [{ file: "a.jsonl", unreadable: true }] }).reasons), ["attempt_unreadable"]);
  assert.deepEqual(codes(gates.acceptanceAtClose({ call: null }).reasons), ["call_unreadable"]);
  assert.deepEqual(codes(gates.attemptLoss([{ file: "a.jsonl", operatorInputs: 0, interruptions: 0 }, { file: "b.jsonl", operatorInputs: 2, interruptions: 0 }, { file: "c.jsonl", unreadable: true }])),
    ["attempt_operator_input", "attempt_unreadable"], "a clean attempt loses nothing");

  const audits = [{ label: "req-0001", chained: true, contaminated: false }, { label: "req-0002", chained: true, contaminated: true }];
  const closes = [{ label: "req-0003", lost: true, reasons: [{ code: "call_not_in_flight" }] }, { label: "req-0004", lost: false, reasons: [] }];
  const off = gates.stopGateState({ stopGates: null, audits, closes });
  assert.deepEqual([off.stopped, off.contamination.stopped, off.contamination.requests, off.acceptanceLost.requests.map((item: Json) => item.label)],
    [false, false, [{ label: "req-0002", chained: true }], ["req-0003"]], "a run without stopGates is never stopped (what the gates would find is reported)");
  const on = gates.stopGateState({ stopGates: gates.STOP_GATES, audits, closes });
  assert.deepEqual([on.stopped, on.contamination.stopped, on.acceptanceLost.stopped], [true, true, true]);
  const onlyD8 = gates.stopGateState({ stopGates: { contamination: false, acceptanceLost: true }, audits, closes });
  assert.deepEqual([onlyD8.stopped, onlyD8.contamination.stopped, onlyD8.acceptanceLost.stopped], [true, false, true]);
  assert.equal(gates.stopGateState({ stopGates: gates.STOP_GATES, audits: [audits[0]], closes: [closes[1]] }).stopped, false, "nothing contaminated, nothing lost");
});

test("M11b attempt 3 (Q3 (a), rule D7): after a chained audit finds a request contaminated (run-04 req-0009's shell loop), claim and redispatch refuse with CONTAMINATION_STOP, writing and chaining nothing; next gives contamination_stop with the pre-written steps first, closes what is queued and offers no claim or redispatch; status reports it; closing is allowed. A run without stopGates claims as before", async t => {
  for (const plain of [false, true]) {
    const e = await gatedRun(t, { plain });
    const one = await claim(e, "req-0001");
    assert.equal((await claim(e, "req-0002")).claimed, true);
    await loopAuthor(e.run, "req-0001", one.spawn.prompt);
    assert.equal((await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    const audited = await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.verdict.contaminated, true, "the shell loop is outside the read forms of audit rules v13");
    if (plain) {
      // Today's behaviour, unchanged: the claim goes through (what run-04's step script did), next offers it, nothing reports a stop.
      const next = await harness.next(e.run.runDir);
      assert.deepEqual([Object.hasOwn(next, "stopGates"), next.actions.some((item: Json) => item.action === "claim" && item.req === "req-0003")], [false, true]);
      assert.equal(Object.hasOwn(await harness.status(e.run.runDir), "stopGates"), false);
      assert.equal((await claim(e, "req-0003")).claimed, true);
      const closed = await harness.closeRequest(e.run.runDir, { epoch: 1, req: "req-0002", reason: "fixture: a plain run's close" });
      assert.equal(Object.hasOwn(closed, "acceptanceLost"), false);
      assert.equal(Object.hasOwn(await readJson(path.join(e.run.runDir, "state", "req-0002", "closed.json")), "acceptanceLost"), false, "closed.json as before");
      continue;
    }
    const before = { chain: await chainFiles(e.run), files: await listing(e.run) };
    const claimed = await outcome(() => claim(e, "req-0003"));
    assert.equal(claimed.code, "CONTAMINATION_STOP", JSON.stringify(claimed));
    assert.match(claimed.message, /^claim refused: this run is stopped by rule D7 .*: the chained audit of req-0001 found it contaminated\. Nothing was written or chained\. The pre-written steps: \(1\) /);
    assert.deepEqual([claimed.details.steps, claimed.details.contamination.requests], [[...gates.STOP_STEPS], [{ label: "req-0001", chained: true }]]);
    const redispatched = await outcome(() => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0002", reason: "its author never started (fixture)" }));
    assert.equal(redispatched.code, "CONTAMINATION_STOP");
    assert.match(redispatched.message, /^redispatch refused/);
    assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, before, "nothing written, nothing chained");

    const next = await harness.next(e.run.runDir);
    assert.deepEqual([next.actions[0].action, next.actions[0].requests, next.actions[0].steps, next.stopGates.stopped, next.stopGates.contamination.stopped, next.stopGates.acceptanceLost.stopped],
      ["contamination_stop", [{ label: "req-0001", chained: true }], [...gates.STOP_STEPS], true, true, false]);
    assert.deepEqual(next.actions.slice(1).map((item: Json) => [item.action, item.req]).sort(), [["close", "req-0003"], ["wait_or_close", "req-0002"]], JSON.stringify(next.actions));
    const status = await harness.status(e.run.runDir);
    assert.deepEqual([status.stopGates.stopped, status.stopGates.contamination.requests], [true, [{ label: "req-0001", chained: true }]]);
    // Step 1 of the pre-written steps: the queued request and the claimed one whose author was not dispatched are closed; the run stays stopped.
    for (const req of ["req-0003", "req-0002"]) {
      const closed = await harness.closeRequest(e.run.runDir, { epoch: 1, req, reason: "D7: contamination stop (fixture)" });
      assert.deepEqual([closed.closed, closed.acceptanceLost.lost, closed.acceptanceLost.call.status], [true, false, "sent"], `${req}: its call still in flight, no author`);
    }
    assert.equal((await harness.next(e.run.runDir)).actions[0].action, "contamination_stop");
    assert.equal((await outcome(() => claim(e, "req-0003"))).code, "CONTAMINATION_STOP", "a closed request is not claimed either");
  }
});

test("M11b attempt 3 (Q3 (a)): an audit.json left by an audit interrupted before its chain record (which the audit command chains unchanged) stops the run too", async t => {
  const e = await gatedRun(t);
  const one = await claim(e, "req-0001");
  await loopAuthor(e.run, "req-0001", one.spawn.prompt);
  await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
  await dropLastChainRecord(e.run.runDir);
  assert.equal((await harness.status(e.run.runDir)).requests[0].state, "published");
  const refused = await outcome(() => claim(e, "req-0002"));
  assert.deepEqual([refused.code, refused.details.contamination.requests], ["CONTAMINATION_STOP", [{ label: "req-0001", chained: false }]]);
  assert.match(refused.message, /req-0001 \(audit\.json not chained yet\)/);
  const next = await harness.next(e.run.runDir);
  assert.deepEqual(next.actions.slice(0, 2).map((item: Json) => [item.action, item.req ?? null]), [["contamination_stop", null], ["audit", "req-0001"]]);
  assert.equal((await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" })).completedInterruptedAudit, true);
  assert.deepEqual((await outcome(() => claim(e, "req-0002"))).details.contamination.requests, [{ label: "req-0001", chained: true }]);
});

test("M11b attempt 3 (Q3 (b), rule D8): a close judged at the close — run-04 req-0007's shape (its deadline passed: unknown; its author interrupted) is lost: closed.json records why, close says so, claim and redispatch refuse with ACCEPTANCE_LOST, next gives acceptance_lost_stop; M10b req-0011's shape (call in flight, clean author forcing the close) is not, and stays acceptable through the standard sequence; a later change of the call (a late answer) stops the run; audit-final agrees with each judgement; a run without stopGates closes as before", async t => {
  // M10b req-0011: not lost; the run claims on.
  const kept = await gatedRun(t);
  const first = await claim(kept, "req-0001");
  await cutAuthor(kept.run, "req-0001", first.spawn.prompt);
  const keptClose = await harness.closeRequest(kept.run.runDir, { epoch: 1, req: "req-0001", reason: "AUTHOR_HANDBACK_UNCLEAR (fixture of M10b req-0011)" });
  assert.deepEqual([keptClose.acceptanceLost.lost, keptClose.acceptanceLost.reasons, keptClose.acceptanceLost.call.status, keptClose.notices], [false, [], "sent", undefined]);
  const keptRecord = await readJson(path.join(kept.run.runDir, "state", "req-0001", "closed.json"));
  assert.deepEqual([keptRecord.acceptanceLost.lost, keptRecord.acceptanceLost.rule.startsWith("D8"), keptRecord.acceptanceLost.call.callId], [false, true, kept.calls[0]]);
  // The standard sequence (stop: sent_after_stop; exit retry_after_check) keeps it acceptable; the stage asked again is claimed and answered.
  await kept.setCall(0, "sent_after_stop", { resolution: { exit: "retry_after_check", at: at(90) } });
  await kept.setCall(1, "sent", { preparedAt: at(91) });
  const second = await claim(kept, "req-0002");
  assert.equal(second.claimed, true);
  assert.equal((await harness.next(kept.run.runDir)).stopGates.stopped, false);
  await cleanAuthor(kept.run, "req-0002", second.spawn.prompt, "The stage's answer, asked again (fixture).\n");
  await harness.publish(kept.run.runDir, { epoch: 1, req: "req-0002" });
  await kept.setCall(1, "received", { preparedAt: at(91), receipt: { finishReason: "stop" } });
  await fs.writeFile(path.join(kept.callDir(1), "answer.txt"), "The stage's answer, asked again (fixture).\n");
  await harness.audit(kept.run.runDir, { epoch: 1, req: "req-0002" });
  const keptFinal = await harness.auditFinal(kept.run.runDir, { write: false });
  assert.deepEqual([keptFinal.closedRequests[0].meets, keptFinal.closedRequests[0].conditions], [true, { sentAfterStopNoAnswer: true, retryAfterCheck: true, retriedByCleanRequest: true,
    closedAuthorsClean: true, closureForced: true }], "audit-final accepts the close D8 kept");
  // A late answer reaches the stopped call after the close: its acceptance is lost now, and the run stops (checked again at each claim).
  await kept.setCall(0, "received", { resolution: { exit: "retry_after_check", at: at(90) }, receipt: { finishReason: "stop" } });
  await fs.writeFile(path.join(kept.callDir(0), "answer.txt"), "A late answer (fixture).\n");
  const late = await outcome(() => claim(kept, "req-0003"));
  assert.equal(late.code, "ACCEPTANCE_LOST", JSON.stringify(late));
  assert.deepEqual(late.details.acceptanceLost.requests.map((item: Json) => [item.label, codes(item.reasons), item.reasons.every((reason: Json) => reason.sinceClose === true)]),
    [["req-0001", ["call_not_in_flight", "call_answer_saved"], true]]);
  assert.equal((await harness.auditFinal(kept.run.runDir, { write: false })).closedRequests[0].conditions.sentAfterStopNoAnswer, false, "audit-final agrees");
  await fs.rm(path.join(kept.callDir(0), "answer.txt"));
  await kept.setCall(0, "sent_after_stop", { resolution: { exit: "retry_after_check", at: at(90) } });
  assert.equal((await claim(kept, "req-0003")).claimed, true, "restored: acceptable again");

  // run-04 req-0007: lost at the close.
  const lost = await gatedRun(t);
  const one = await claim(lost, "req-0001");
  assert.equal((await claim(lost, "req-0002")).claimed, true);
  await interruptedAuthor(lost.run, "req-0001", one.spawn.prompt);
  await lost.setCall(0, "unknown");
  const lostClose = await harness.closeRequest(lost.run.runDir, { epoch: 1, req: "req-0001", reason: "fixture of run-04 req-0007: its author was interrupted, its deadline passed" });
  assert.deepEqual([lostClose.acceptanceLost.lost, codes(lostClose.acceptanceLost.reasons), lostClose.acceptanceLost.call.status, lostClose.authorCopies[0].verdictAtClose.kind],
    [true, ["call_not_in_flight", "author_interrupted"], "unknown", "interrupted"]);
  assert.equal(lostClose.notices.length, 1);
  assert.match(lostClose.notices[0], /^Rule D8 .*: this close can never meet passedExceptClosed \(call_not_in_flight, author_interrupted\)\. The run is stopped: claim and redispatch refuse \(ACCEPTANCE_LOST\)/);
  const lostRecord = await readJson(path.join(lost.run.runDir, "state", "req-0001", "closed.json"));
  assert.deepEqual(lostRecord.acceptanceLost, lostClose.acceptanceLost, "closed.json (chained with the close) records the judgement");
  const chained = (await harness.loadRun(lost.run.runDir)).chain.find((item: Json) => item.to === "closed");
  assert.ok(Object.hasOwn(chained.evidence, "state/req-0001/closed.json"));
  const before = { chain: await chainFiles(lost.run), files: await listing(lost.run) };
  for (const [command, run] of [["claim", () => claim(lost, "req-0003")], ["redispatch", () => harness.redispatch(lost.run.runDir, { epoch: 1, req: "req-0002", reason: "fixture" })]] as const) {
    const refused = await outcome(run);
    assert.equal(refused.code, "ACCEPTANCE_LOST", `${command}: ${JSON.stringify(refused)}`);
    assert.match(refused.message, new RegExp(`^${command} refused: this run is stopped by rule D8 .*: the close of req-0001 \\(call_not_in_flight, author_interrupted\\) can never meet passedExceptClosed\\. Nothing was written or chained\\.`));
  }
  assert.deepEqual({ chain: await chainFiles(lost.run), files: await listing(lost.run) }, before, "nothing written, nothing chained");
  const next = await harness.next(lost.run.runDir);
  assert.deepEqual([next.actions[0].action, next.actions[0].requests.map((item: Json) => [item.label, codes(item.reasons)]), next.actions[0].steps],
    ["acceptance_lost_stop", [["req-0001", ["call_not_in_flight", "author_interrupted"]]], [...gates.STOP_STEPS]]);
  assert.deepEqual(next.actions.slice(1).map((item: Json) => [item.action, item.req]).sort(), [["close", "req-0003"], ["wait_or_close", "req-0002"]]);
  assert.deepEqual((await harness.status(lost.run.runDir)).stopGates.acceptanceLost,
    { enforced: true, stopped: true, requests: [{ label: "req-0001", closed: true, reasons: ["call_not_in_flight", "author_interrupted"] }] });
  const lostFinal = await harness.auditFinal(lost.run.runDir, { write: false });
  assert.deepEqual([lostFinal.passedExceptClosed, lostFinal.closedRequests[0].conditions.sentAfterStopNoAnswer, lostFinal.closedRequests[0].conditions.closedAuthorsClean],
    [false, false, false], "audit-final agrees: neither condition can hold");

  // The same close in a run without stopGates: recorded as before (no judgement, no notice), and the run claims on.
  const plain = await gatedRun(t, { plain: true });
  const plainOne = await claim(plain, "req-0001");
  await interruptedAuthor(plain.run, "req-0001", plainOne.spawn.prompt);
  await plain.setCall(0, "unknown");
  const plainClose = await harness.closeRequest(plain.run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" });
  assert.deepEqual([Object.hasOwn(plainClose, "acceptanceLost"), plainClose.notices, Object.hasOwn(await readJson(path.join(plain.run.runDir, "state", "req-0001", "closed.json")), "acceptanceLost")],
    [false, undefined, false]);
  assert.equal((await claim(plain, "req-0002")).claimed, true);
});

test("M11b attempt 3 (Q3 (b)): each D8 reason alone at a real close — an interrupted author with the call still in flight, a deadline passed under a clean forced author, an author still working (the existing notice), an interrupted attempt abandoned (then the request closed) — and audit-final's judgement of the same close", async t => {
  const cases: [string, (e: Gated, prompt: string) => Promise<void>, string[], string][] = [
    ["an interrupted author, its call in flight", async (e, prompt) => { await interruptedAuthor(e.run, "req-0001", prompt); }, ["author_interrupted"], "closedAuthorsClean"],
    ["a clean author forcing the close, the deadline passed", async (e, prompt) => { await cutAuthor(e.run, "req-0001", prompt); await e.setCall(0, "unknown"); }, ["call_not_in_flight"], "sentAfterStopNoAnswer"],
    ["an author still working", async (e, prompt) => {
      await writeTranscript({ subagents: subagentsOf(e.run), firstUser: prompt, tools: await readAllParts(packetOf(e.run, "req-0001")), finalText: "", noFinal: true });
    }, ["author_not_forced"], "closureForced"],
    ["an interrupted attempt abandoned", async (e, prompt) => {
      const attempt = await interruptedAuthor(e.run, "req-0001", prompt);
      await harness.abandonAuthor(e.run.runDir, { epoch: 1, req: "req-0001", transcript: attempt, reason: "interrupted (fixture)" });
    }, ["attempt_interrupted"], "closedAuthorsClean"],
  ];
  for (const [what, make, expected, condition] of cases) {
    const e = await gatedRun(t);
    const claimed = await claim(e, "req-0001");
    await make(e, claimed.spawn.prompt);
    const closed = await harness.closeRequest(e.run.runDir, { epoch: 1, req: "req-0001", reason: `fixture: ${what}` });
    assert.deepEqual([closed.acceptanceLost.lost, codes(closed.acceptanceLost.reasons)], [true, expected], `${what}: ${JSON.stringify(closed.acceptanceLost.reasons)}`);
    if (expected[0] === "author_not_forced") assert.equal(closed.notices.length, 2, `${what}: the existing notice, then D8`);
    assert.equal((await outcome(() => claim(e, "req-0002"))).code, "ACCEPTANCE_LOST", what);
    const final = await harness.auditFinal(e.run.runDir, { write: false });
    assert.equal(final.closedRequests[0].conditions[condition], false, `${what}: audit-final finds ${condition} false`);
  }
});

test("M11b attempt 3 (Q3 (b), the coordinator's extension of D8): a request that is not closed but whose abandoned attempt was interrupted can never be accepted (its audit finds abandoned_attempt_operator_input), so the run stops at once: redispatch and claim refuse with ACCEPTANCE_LOST, next says why; closing it is allowed. A run without stopGates redispatches as before, and its audit-final shows the request can never pass", async t => {
  for (const plain of [false, true]) {
    const e = await gatedRun(t, { plain });
    const first = await claim(e, "req-0001");
    const attempt = await interruptedAuthor(e.run, "req-0001", first.spawn.prompt);
    await harness.abandonAuthor(e.run.runDir, { epoch: 1, req: "req-0001", transcript: attempt, reason: "interrupted by the operator (fixture)" });
    if (plain) {
      const again = await harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0001", reason: "the attempt was abandoned (fixture)" });
      await cleanAuthor(e.run, "req-0001", again.spawn.prompt, "The answer after the abandoned attempt (fixture).\n");
      assert.equal((await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
      const audited = await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
      assert.deepEqual([audited.verdict.contaminated, audited.verdict.clean, audited.findingCodes.includes("abandoned_attempt_operator_input")], [false, false, true]);
      const final = await harness.auditFinal(e.run.runDir, { write: false });
      assert.deepEqual([final.conditions.noFindings, final.passedExceptClosed], [false, false], "the request can never pass");
      continue;
    }
    const before = { chain: await chainFiles(e.run), files: await listing(e.run) };
    const refused = await outcome(() => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0001", reason: "the attempt was abandoned (fixture)" }));
    assert.equal(refused.code, "ACCEPTANCE_LOST", JSON.stringify(refused));
    assert.match(refused.message, /by rule D8 .*: req-0001 \(attempt_interrupted\) can never be accepted: an abandoned attempt of it received operator input/);
    assert.deepEqual(refused.details.acceptanceLost.requests.map((item: Json) => [item.label, item.closed, codes(item.reasons)]), [["req-0001", false, ["attempt_interrupted"]]]);
    assert.equal((await outcome(() => claim(e, "req-0002"))).code, "ACCEPTANCE_LOST");
    assert.deepEqual({ chain: await chainFiles(e.run), files: await listing(e.run) }, before, "nothing written, nothing chained");
    const next = await harness.next(e.run.runDir);
    assert.deepEqual([next.actions[0].action, next.stopGates.acceptanceLost.requests], ["acceptance_lost_stop", [{ label: "req-0001", closed: false, reasons: ["attempt_interrupted"] }]]);
    const closed = await harness.closeRequest(e.run.runDir, { epoch: 1, req: "req-0001", reason: "D8: acceptance lost (fixture)" });
    assert.deepEqual([closed.acceptanceLost.lost, codes(closed.acceptanceLost.reasons)], [true, ["attempt_interrupted"]]);
    assert.deepEqual((await harness.status(e.run.runDir)).stopGates.acceptanceLost.requests, [{ label: "req-0001", closed: true, reasons: ["attempt_interrupted"] }]);
  }
});

test("M11b attempt 3 (Q3 (b)) with the real engine and relay (port 0): a call whose deadline passes is unknown and stays so after a stop, so a live close of it is lost (D8) and the run stops; a call stopped while in flight is sent_after_stop, which closedCallLoss keeps acceptable", { timeout: 120_000 }, async t => {
  const root = await tempDirectory(t);
  const runtime = path.join(root, "relay-runtime");
  const relay = await startRelay(runtime);
  t.after(() => relay.stop());
  const services: ReturnType<typeof relayService>[] = [];
  t.after(async () => { for (const service of services) { await service.idle().catch(() => undefined); service.dispose(); } });
  const started = async (appData: string, callTimeoutMs: number) => { const service = relayService(appData, relay.origin, { callTimeoutMs }); services.push(service); await service.start(); return service; };
  const taskOf = async (service: ReturnType<typeof relayService>, title: string) => {
    const created = await service.create(constructedTaskInput(title));
    assert.ok(created.ok, JSON.stringify(created));
    return (created.value as { task: { taskId: string } }).task.taskId;
  };
  // A call whose deadline passes (as run-04's req-0007 did while the machine slept), in a live blind run with stopGates.
  const appData = path.join(root, "app-data");
  const deadlined = await started(appData, 2_000);
  const taskId = await taskOf(deadlined, "Deadline passes");
  const claude = path.join(root, "claude-projects");
  const runDir = path.join(root, "blind-run");
  await harness.initRun(runDir, { relayRuntime: runtime, relayOrigin: relay.origin, relayModel: BLIND_MODEL, tasksRoot: path.join(appData, "lightweight", "tasks"),
    transcriptRoots: [claude], rotation: 5, stopGates: gates.STOP_GATES, redispatchGraceMs: 0 });
  assert.ok((await deadlined.advance(taskId, {})).ok);
  await waitForInbox(runtime, 1);
  await harness.beginEpoch(runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(runDir, { epoch: 1 })).queued.length, 1);
  // M287 part A (owner decision H2): a 2-s call deadline is less than the 23 min a new author is given, so the claim is at deadline risk and
  // goes on only with a recorded reason (a function result, not a literal: BlindRunModule's options type stays as it is).
  const atRisk = () => ({ epoch: 1, req: "req-0001", acceptDeadlineRisk: "the 2-s call deadline (test setting) is meant to pass while the author works" });
  const claimed = await harness.claim(runDir, atRisk());
  const identity = await readJson(path.join(runDir, "state", "req-0001", "identity.json"));
  const metaFile = path.join(appData, "lightweight", "tasks", taskId, "calls", identity.engine.callId, "meta.json");
  await writeTranscript({ subagents: path.join(claude, "session-1", "subagents"), firstUser: claimed.spawn.prompt, tools: await readAllParts(path.join(runDir, "packets", "req-0001")),
    finalText: "", noFinal: true, laterUser: [INTERRUPTED] });
  for (const deadline = Date.now() + 30_000; (await readJson(metaFile)).status !== "unknown";) {
    assert.ok(Date.now() < deadline, "the call reaches its deadline");
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await deadlined.stop(taskId);
  await deadlined.idle(taskId);
  assert.equal((await readJson(metaFile)).status, "unknown", "a stop after the deadline does not make the call sent_after_stop");
  const closed = await harness.closeRequest(runDir, { epoch: 1, req: "req-0001", reason: "the call's deadline passed and its author was interrupted (fixture of run-04 req-0007)" });
  assert.deepEqual([closed.acceptanceLost.lost, codes(closed.acceptanceLost.reasons), closed.acceptanceLost.call.status], [true, ["call_not_in_flight", "author_interrupted"], "unknown"]);
  assert.equal((await harness.next(runDir)).actions[0].action, "acceptance_lost_stop");
  // A call stopped while it is in flight (the standard sequence's stop, M10b req-0011): sent_after_stop, no saved answer.
  const inFlight = await started(path.join(root, "app-data-2"), 90 * 60_000);
  const second = await taskOf(inFlight, "Stopped in flight");
  assert.ok((await inFlight.advance(second, {})).ok);
  const calls = path.join(root, "app-data-2", "lightweight", "tasks", second, "calls");
  const sentCall = async () => {
    for (const name of (await fs.readdir(calls).catch(() => [] as string[])).filter(entry => entry.startsWith("call-")))
      if ((await readJson(path.join(calls, name, "meta.json")).catch(() => null))?.status === "sent") return name;
    return null;
  };
  let callId: string | null;
  for (const deadline = Date.now() + 15_000; !(callId = await sentCall());) {
    assert.ok(Date.now() < deadline, "the call is sent");
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  await inFlight.stop(second);
  await inFlight.idle(second);
  const stopped = callId as string;
  const meta = await readJson(path.join(calls, stopped, "meta.json"));
  const facts = gates.callFacts(second, stopped, meta, await fs.readdir(path.join(calls, stopped)));
  assert.deepEqual([facts.status, gates.closedCallLoss(facts)], ["sent_after_stop", []]);
});

test("M11b attempt 3 (Q3 (a), (b)): run.json stopGates — blind.mjs init --stop-gates sets both (a switch, no value), initRun takes only { contamination, acceptanceLost } of booleans, a run made without it has no field, and reinit-blind-run keeps it", async t => {
  const root = await tempDirectory(t);
  const claude = path.join(root, "projects");
  await fs.mkdir(claude, { recursive: true });
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const cli = (...args: string[]) => spawnSync(process.execPath, [BLIND_CLI, ...args], { encoding: "utf8", env, windowsHide: true });
  const init = cli("init", "--run", path.join(root, "cli-run"), "--relay-runtime", path.join(root, "relay"), "--model", BLIND_MODEL, "--transcripts", claude, "--stop-gates");
  assert.equal(init.status, 0, init.stderr);
  assert.deepEqual(JSON.parse(init.stdout).stopGates, gates.STOP_GATES);
  assert.deepEqual((await readJson(path.join(root, "cli-run", "run.json"))).stopGates, gates.STOP_GATES);
  const valued = cli("init", "--run", path.join(root, "cli-run-2"), "--relay-runtime", path.join(root, "relay"), "--model", BLIND_MODEL, "--transcripts", claude, "--stop-gates=false");
  assert.deepEqual([valued.status, JSON.parse(valued.stderr).code], [1, "INVALID_OPTION"]);
  const options = (extra: Record<string, unknown>) => ({ relayRuntime: path.join(root, "relay"), relayOrigin: null, relayModel: BLIND_MODEL, transcriptRoots: [claude], ...extra });
  for (const bad of [true, { contamination: true }, { contamination: "yes", acceptanceLost: true }, { contamination: true, acceptanceLost: true, more: true }])
    await assert.rejects(harness.initRun(path.join(root, `bad-${randomUUID()}`), options({ stopGates: bad })), { code: "INVALID_OPTION" }, JSON.stringify(bad));
  assert.equal(Object.hasOwn(await harness.initRun(path.join(root, "plain"), options({})), "stopGates"), false, "a run made without it has no field");
  assert.deepEqual((await harness.initRun(path.join(root, "half"), options({ stopGates: { contamination: true, acceptanceLost: false } }))).stopGates, { contamination: true, acceptanceLost: false });

  const prepare = await import(pathToFileURL(PREPARE_CLI).href) as BlindPrepareModule;
  const target = path.join(root, "instance");
  const blindRun = path.join(root, "blind-run");
  const packetsRoot = path.join(root, "bp", randomUUID().slice(0, 8));
  await fs.mkdir(path.join(target, ".lightweight-instance"), { recursive: true });
  await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: "http://127.0.0.1:9806", relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [claude], rotation: 5, canaryRecord: null, packetsRoot, requireDeploymentChecks: true,
    programToolSelftest: true, stopGates: gates.STOP_GATES });
  await fs.writeFile(path.join(target, ".lightweight-instance", "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun, packetsRoot }));
  await prepare.reinitBlindRun({ target, reason: "M11b attempt 3 test: the stop gates are kept" });
  assert.deepEqual((await readJson(path.join(blindRun, "run.json"))).stopGates, gates.STOP_GATES);
});

/** A copy of the harness under test with each text of run.mjs replaced exactly once (a mutant, imported as the harness is). */
async function harnessCopy(t: TestContext, name: string, edits: [string, string][]) {
  const copy = path.join(await tempDirectory(t), "r", "x", name);
  await fs.mkdir(copy, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  let source = await fs.readFile(path.join(copy, "run.mjs"), "utf8");
  for (const [from, to] of edits) {
    assert.equal(source.split(from).length, 2, `run.mjs has ${from} once`);
    source = source.replace(from, to);
  }
  await fs.writeFile(path.join(copy, "run.mjs"), source);
  return await import(pathToFileURL(path.join(copy, "run.mjs")).href) as typeof harness;
}

test("M11b attempt 3 (Q3 (a), (b)), mutations: copies of the harness whose claim or redispatch skips the gate, that take unknown for a call still in flight, or that do not count an author's operator input, are caught by the checks above", async t => {
  const contaminated = await gatedRun(t);
  const one = await claim(contaminated, "req-0001");
  assert.equal((await claim(contaminated, "req-0002")).claimed, true);
  await loopAuthor(contaminated.run, "req-0001", one.spawn.prompt);
  await harness.publish(contaminated.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(contaminated.run.runDir, { epoch: 1, req: "req-0001" });
  const noClaimGate = await harnessCopy(t, "no-claim-gate", [["  await stopGate(run, \"claim\", req);\n", ""]]);
  assert.equal((await noClaimGate.claim(contaminated.run.runDir, { epoch: 1, req: "req-0003" })).claimed, true, "the mutant is caught: it claims past D7");
  const noRedispatchGate = await harnessCopy(t, "no-redispatch-gate", [["  await stopGate(run, \"redispatch\");\n", ""]]);
  assert.equal((await noRedispatchGate.redispatch(contaminated.run.runDir, { epoch: 1, req: "req-0002", reason: "fixture" })).redispatched, true, "the mutant is caught: it redispatches past D7");

  const lost = await gatedRun(t);
  const first = await claim(lost, "req-0001");
  await interruptedAuthor(lost.run, "req-0001", first.spawn.prompt);
  await lost.setCall(0, "unknown");
  const unknownInFlight = await harnessCopy(t, "unknown-in-flight", [["[\"prepared\", \"sent\", \"sent_after_stop\"]", "[\"prepared\", \"sent\", \"sent_after_stop\", \"unknown\"]"]]);
  const closed = await unknownInFlight.closeRequest(lost.run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" });
  assert.deepEqual(codes(closed.acceptanceLost.reasons), ["author_interrupted"], "the mutant is caught: it keeps an unknown call acceptable");
  // (Review fixes, chunk 1: a closed author's facts are read by closedAuthorFacts, at the close and for its growth after the close.)
  const uncounted = await harnessCopy(t, "operator-input-uncounted", [["return { copy: copy.copy, operatorInputs: operatorInputsOf(parsed, context.prompts), interruptions: parsed.interruptions.length,",
    "return { copy: copy.copy, operatorInputs: 0, interruptions: 0,"]]);
  const again = await gatedRun(t);
  const againFirst = await claim(again, "req-0001");
  await interruptedAuthor(again.run, "req-0001", againFirst.spawn.prompt);
  const uncountedClose = await uncounted.closeRequest(again.run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" });
  assert.deepEqual([uncountedClose.acceptanceLost.lost, uncountedClose.acceptanceLost.reasons], [false, []], "the mutant is caught: it misses the interrupted author");
});
