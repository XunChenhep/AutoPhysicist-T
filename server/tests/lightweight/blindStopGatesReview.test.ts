// M11b attempt 3 preparation, review fixes chunk 1 (implementation-log "M11b 第 3 次尝试准备 复核修复"): three gaps of the stop gates D7 and D8
// (blindStopGates.test.ts), each shown by a run the gates let go on although its acceptance was already lost:
//   - finding idx 0: D7 reads only audits written to disk, and next offered [audit req-N] and [claim req-N+1] together, so a claim went through
//     between a publication and the audit that would have stopped the run (section 4 step 7 even told a new session to claim first). Now, in a
//     run whose stopGates enforce D7, claim and redispatch refuse with AUDIT_PENDING (nothing written) while any request is published and not
//     yet audited, and next offers neither claim nor rotate then;
//   - finding idx 1: D8 read only chained closes. A close interrupted after closed.json and before its chain record (whose judgement is decided:
//     the close command chains it unchanged) and a queued or dispatched request whose engine call can take no answer any more (unknown,
//     no_response_confirmed) now stop the run too; a call that received its answer (a publication interrupted) does not;
//   - finding idx 2: D8 did not see a closed author that can never be audited clean for another reason than operator input (contamination such as
//     run-04 req-0009's shell loop, the canary, ...), nor what a closed author did after its close, nor an abandoned attempt's contamination.
//     Now the close judges the unclean codes the copied records already fix (the codes audit-final finds of the same records that no later
//     record can clear), the gates judge the closed authors' growth after the close again, and an abandoned attempt's fixed unclean codes stop the
//     run as its operator input does. A tool call still without its result is judged only by its input, so no stop comes from a judgement a later
//     result could change.
// Only tightening: no audit judgement changes (audit rules stay v13); every stop is one audit-final agrees with. Offline; the engine's calls are
// fixture call directories; authors are scripted transcripts with synthetic text; no model is called.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  appendOwnRecords, BLIND_DIR, blindUrl, cleanAuthor, dropLastChainRecord, loadBlind, offlineRun, type OfflineRun, packetOf, readAllParts, subagentsOf, writeTranscript,
} from "./helpers/blindHarness.js";
import { cutHandbackAuthor, records, toolResult, toolUse, userMessage } from "./helpers/blindHandback.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const gates = await import(blindUrl("run.mjs")) as unknown as { STOP_GATES: { contamination: boolean; acceptanceLost: boolean } };
const STAGE = "data_intake_validation";
const at = (seconds: number) => new Date(Date.UTC(2026, 8, 30, 14, 51, 0) + seconds * 1000).toISOString();
const INTERRUPTED = "[Request interrupted by user]";
const codes = (reasons: Json[]) => reasons.map((item: Json) => item.code);
const pairs = (actions: Json[]) => actions.map((item: Json) => [item.action, item.req ?? null]);

async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** An offline run with one fixture engine call per request (as blindStopGates.test.ts), all three requests taken in; with stopGates unless plain. */
async function gatedRun(t: TestContext, { plain = false, rotation = 5 }: { plain?: boolean; rotation?: number } = {}) {
  const requests = ["The stage's first request (fixture).\nSecond line.\n", "The stage asked again (fixture).\nSecond line.\n", "The next stage's request (fixture).\nSecond line.\n"];
  const tasks = await tempDirectory(t);
  const taskId = `lw-${randomUUID()}`;
  const calls = requests.map(() => `call-${randomUUID()}`);
  const callDir = (index: number) => path.join(tasks, taskId, "calls", calls[index]);
  const setCall = async (index: number, status: string, extra: Record<string, unknown> = {}) => {
    await fs.writeFile(path.join(callDir(index), "meta.json"), JSON.stringify({ callId: calls[index], stageId: STAGE, channel: "api", status, model: { id: "blind-relay/claude-opus-5-5-plan" },
      preparedAt: at(index * 100), history: [{ status: "prepared", at: at(index * 100) }, { status: "sent", at: at(index * 100) }, ...(status === "sent" ? [] : [{ status, at: at(index * 100 + 50) }])], ...extra }));
  };
  for (const [index, text] of requests.entries()) {
    await fs.mkdir(callDir(index), { recursive: true });
    await fs.writeFile(path.join(callDir(index), "request.md"), text);
    await fs.writeFile(path.join(callDir(index), "inputs.json"), "{}");
    await setCall(index, "sent");
  }
  const run = await offlineRun(t, requests, { tasksRoot: tasks, rotation, ...(plain ? {} : { stopGates: gates.STOP_GATES }) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 3);
  return { run, calls, callDir, setCall, epoch: 1 };
}
type Gated = Awaited<ReturnType<typeof gatedRun>>;
const claim = (e: Gated, req: string) => harness.claim(e.run.runDir, { epoch: e.epoch, req });
const close = (e: Gated, req: string, reason = "fixture") => harness.closeRequest(e.run.runDir, { epoch: e.epoch, req, reason });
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
/** The run-04 req-0009 shell loop over a packet's parts (synthetic), as a tool call with its result. */
const loopCall = (run: OfflineRun, req: string) => ({ name: "Bash", input: { command: `cd "${packetOf(run, req).split(path.sep).join("/")}/parts" && for f in part-0*.txt; do echo "== $f"; head -c 200 "$f"; echo; done` },
  result: "== part-001.txt\nThe stage" });
const loopAuthor = async (run: OfflineRun, req: string, prompt: string) =>
  writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [...await readAllParts(packetOf(run, req)), loopCall(run, req)], finalText: "An answer after a shell loop over the parts (fixture).\n" });
/** M10b req-0011's shape (a hand-back cut by the classifier: a forced close), with further tool calls before the cut. */
const cutAuthor = async (run: OfflineRun, req: string, prompt: string, extraTools: { name: string; input: Record<string, unknown>; result: string }[] = []) =>
  cutHandbackAuthor({ subagents: subagentsOf(run), prompt, packet: packetOf(run, req), extra: { tools: [...await readAllParts(packetOf(run, req)), ...extraTools] } });
/** Sets a transcript's modification time back (an author that has written nothing for that long). */
const quietFor = async (file: string, seconds: number) => { const when = new Date(Date.now() - seconds * 1000); await fs.utimes(file, when, when); };

test("review chunk 1, finding idx 0 (D7): in a run with stopGates, claim and redispatch refuse with AUDIT_PENDING while a request is published and not yet audited (nothing written); next offers the audit and no claim or rotate; the audit then stops the run before any further claim (run-04's step-script order). After a clean audit the run claims on. A run without stopGates claims as before", async t => {
  for (const plain of [false, true]) {
    const e = await gatedRun(t, { plain });
    const one = await claim(e, "req-0001");
    await loopAuthor(e.run, "req-0001", one.spawn.prompt);
    assert.equal((await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    const next = await harness.next(e.run.runDir);
    if (plain) {
      assert.deepEqual(pairs(next.actions), [["audit", "req-0001"], ["claim", "req-0002"]], "a run without stopGates: unchanged");
      assert.equal((await claim(e, "req-0002")).claimed, true);
      continue;
    }
    assert.deepEqual(pairs(next.actions), [["audit", "req-0001"]], JSON.stringify(next.actions));
    assert.match(next.actions[0].why, /claim and redispatch wait for this audit \(AUDIT_PENDING: /);
    assert.deepEqual([next.stopGates.stopped, next.stopGates.auditPending], [false, ["req-0001"]]);
    assert.deepEqual((await harness.status(e.run.runDir)).stopGates.auditPending, ["req-0001"]);
    const before = await listing(e.run);
    const refused = await outcome(() => claim(e, "req-0002"));
    assert.equal(refused.code, "AUDIT_PENDING", JSON.stringify(refused));
    assert.match(refused.message, /^claim refused: req-0001 is published and not yet audited\. .*Nothing was written or chained\. Run audit --req req-0001/);
    assert.deepEqual(refused.details.pending, ["req-0001"]);
    assert.deepEqual(await listing(e.run), before, "nothing written");
    // The audit finds the shell loop: D7 stops the run, and req-0002 was never claimed (in run-04 it was, 25 s after the audit).
    assert.equal((await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" })).verdict.contaminated, true);
    assert.equal((await outcome(() => claim(e, "req-0002"))).code, "CONTAMINATION_STOP");
    assert.deepEqual((await harness.status(e.run.runDir)).requests.map((item: Json) => item.state), ["audited", "queued", "queued"]);
  }
  // A clean audit: the claim goes through once the audit is chained; redispatch waits the same way.
  const e = await gatedRun(t);
  const one = await claim(e, "req-0001");
  const two = await claim(e, "req-0002");
  assert.equal(two.claimed, true, "claiming while the earlier request is dispatched (not published) is not held");
  await cleanAuthor(e.run, "req-0001", one.spawn.prompt, "A clean answer (fixture).\n");
  await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" });
  const redispatched = await outcome(() => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0002", reason: "its author never started (fixture)" }));
  assert.equal(redispatched.code, "AUDIT_PENDING", JSON.stringify(redispatched));
  assert.match(redispatched.message, /^redispatch refused: req-0001 is published/);
  const waiting = await harness.next(e.run.runDir);
  assert.deepEqual(pairs(waiting.actions), [["audit", "req-0001"], ["wait_or_redispatch", "req-0002"]]);
  assert.match(waiting.actions[1].why, /redispatch waits for the audit of req-0001 \(AUDIT_PENDING\)/);
  assert.equal((await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" })).verdict.contaminated, false);
  assert.equal((await harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0002", reason: "its author never started (fixture)" })).redispatched, true);
  assert.equal((await claim(e, "req-0003")).claimed, true);
});

test("review chunk 1, finding idx 0 (section 4 step 7): with a rotation due after a publication, next offers the audit and not the rotation; a new session's claim is refused with AUDIT_PENDING until the audit is chained, and a contaminated audit then stops the run", async t => {
  const e = await gatedRun(t, { rotation: 1 });
  const one = await claim(e, "req-0001");
  await loopAuthor(e.run, "req-0001", one.spawn.prompt);
  await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual(pairs((await harness.next(e.run.runDir)).actions), [["audit", "req-0001"]], "no rotate while the audit is pending");
  const begun = await harness.beginEpoch(e.run.runDir, { label: "coordinator-2" });
  assert.equal(begun.epoch, 2);
  const e2 = { ...e, epoch: 2 };
  assert.deepEqual(pairs((await harness.next(e.run.runDir)).actions), [["audit", "req-0001"]], "the new session audits first");
  assert.equal((await outcome(() => claim(e2, "req-0002"))).code, "AUDIT_PENDING");
  assert.equal((await harness.audit(e.run.runDir, { epoch: 2, req: "req-0001" })).verdict.contaminated, true);
  assert.equal((await outcome(() => claim(e2, "req-0002"))).code, "CONTAMINATION_STOP");
});

test("review chunk 1, finding idx 1 (a): a close interrupted after closed.json and before its chain record is judged as the chained close will be — a lost one stops the run at once (chained: false), a kept one (M10b req-0011's shape) does not; completing the close keeps the stop", async t => {
  const lost = await gatedRun(t);
  const one = await claim(lost, "req-0001");
  const author = await writeTranscript({ subagents: subagentsOf(lost.run), firstUser: one.spawn.prompt, tools: await readAllParts(packetOf(lost.run, "req-0001")), finalText: "", noFinal: true, laterUser: [INTERRUPTED] });
  assert.ok(author);
  await lost.setCall(0, "unknown");
  assert.equal((await close(lost, "req-0001")).acceptanceLost.lost, true);
  await dropLastChainRecord(lost.run.runDir);
  assert.equal((await harness.status(lost.run.runDir)).requests[0].state, "dispatched", "the close is not chained");
  const refused = await outcome(() => claim(lost, "req-0002"));
  assert.equal(refused.code, "ACCEPTANCE_LOST", JSON.stringify(refused));
  assert.deepEqual(refused.details.acceptanceLost.requests.map((item: Json) => [item.label, item.closed, item.chained, codes(item.reasons)]),
    [["req-0001", true, false, ["call_not_in_flight", "author_interrupted"]]]);
  assert.match(refused.message, /the close of req-0001 \(closed\.json not chained yet; call_not_in_flight, author_interrupted\) can never meet passedExceptClosed/);
  assert.equal((await harness.next(lost.run.runDir)).actions[0].action, "acceptance_lost_stop");
  assert.equal((await close(lost, "req-0001")).completedInterruptedClose, true);
  const after = await outcome(() => claim(lost, "req-0002"));
  assert.deepEqual([after.code, after.details.acceptanceLost.requests.map((item: Json) => [item.label, item.closed, item.chained ?? true])], ["ACCEPTANCE_LOST", [["req-0001", true, true]]]);

  const kept = await gatedRun(t);
  const first = await claim(kept, "req-0001");
  await cutAuthor(kept.run, "req-0001", first.spawn.prompt);
  assert.equal((await close(kept, "req-0001")).acceptanceLost.lost, false);
  await dropLastChainRecord(kept.run.runDir);
  assert.equal((await claim(kept, "req-0002")).claimed, true, "a kept close interrupted before its chain record does not stop the run");
});

test("review chunk 1, finding idx 1 (b): a queued or dispatched request whose engine call can take no answer any more (unknown: its deadline passed or the engine restarted; no_response_confirmed) stops the run before it is closed; a call that received its answer (a publication interrupted after the engine saved it) and one stopped in flight do not. audit-final agrees once the request is closed", async t => {
  // Dispatched, its author never started, the deadline passed (run-04's req-0007 without the close).
  const e = await gatedRun(t);
  await claim(e, "req-0001");
  await e.setCall(0, "unknown");
  const before = await listing(e.run);
  for (const [command, run] of [["claim", () => claim(e, "req-0002")], ["redispatch", () => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" })]] as const) {
    const refused = await outcome(run);
    assert.equal(refused.code, "ACCEPTANCE_LOST", `${command}: ${JSON.stringify(refused)}`);
    assert.deepEqual(refused.details.acceptanceLost.requests.map((item: Json) => [item.label, item.closed, codes(item.reasons)]), [["req-0001", false, ["call_not_in_flight"]]]);
    assert.match(refused.message, /req-0001 \(call_not_in_flight\) can never be accepted: its engine call can take no answer any more/);
  }
  assert.deepEqual(await listing(e.run), before, "nothing written");
  const next = await harness.next(e.run.runDir);
  assert.deepEqual(pairs(next.actions), [["acceptance_lost_stop", null], ["wait_or_close", "req-0001"], ["close", "req-0002"], ["close", "req-0003"]], JSON.stringify(next.actions));
  assert.equal((await close(e, "req-0001")).acceptanceLost.lost, true);
  assert.deepEqual((await harness.status(e.run.runDir)).stopGates.acceptanceLost.requests, [{ label: "req-0001", closed: true, reasons: ["call_not_in_flight"] }]);
  assert.equal((await harness.auditFinal(e.run.runDir, { write: false })).closedRequests[0].conditions.sentAfterStopNoAnswer, false, "audit-final agrees");

  // Queued, its call never answered (no_response_confirmed).
  const queued = await gatedRun(t);
  await queued.setCall(0, "no_response_confirmed");
  const refused = await outcome(() => claim(queued, "req-0002"));
  assert.deepEqual([refused.code, refused.details.acceptanceLost.requests.map((item: Json) => [item.label, item.closed, codes(item.reasons)])], ["ACCEPTANCE_LOST", [["req-0001", false, ["call_not_in_flight"]]]]);
  assert.equal((await outcome(() => claim(queued, "req-0001"))).code, "ACCEPTANCE_LOST");

  // Not lost: the engine saved the answer (a publication interrupted after the relay delivered it), or the call was stopped while in flight.
  for (const [status, extra, file] of [["received", { receipt: { finishReason: "stop" } }, "answer.txt"], ["sent_after_stop", {}, null]] as const) {
    const open = await gatedRun(t);
    await claim(open, "req-0001");
    await open.setCall(0, status, extra);
    if (file) await fs.writeFile(path.join(open.callDir(0), file), "An answer (fixture).\n");
    assert.equal((await claim(open, "req-0002")).claimed, true, status);
  }

  // A run without stopGates: unchanged.
  const plain = await gatedRun(t, { plain: true });
  await claim(plain, "req-0001");
  await plain.setCall(0, "unknown");
  assert.equal((await claim(plain, "req-0002")).claimed, true);
});

test("review chunk 1, finding idx 2: a closed author that can never be audited clean — run-04 req-0009's shell loop, the canary — stops the run at the close although it forced it (M10b req-0011's cut hand-back), with author_unclean; audit-final agrees. The same author without the loop is kept (unchanged)", async t => {
  const cases: [string, (e: Gated) => { name: string; input: Record<string, unknown>; result: string }[], string[]][] = [
    ["the shell loop", e => [loopCall(e.run, "req-0001")], ["contamination"]],
    ["the canary", e => [{ name: "Read", input: { file_path: e.run.canaryFile }, result: "1\tnot for the author (fixture)" }], ["contamination", "canary"]],
  ];
  for (const [what, tools, expected] of cases) {
    const e = await gatedRun(t);
    const one = await claim(e, "req-0001");
    await cutAuthor(e.run, "req-0001", one.spawn.prompt, tools(e));
    const closed = await close(e, "req-0001", `fixture: ${what}`);
    assert.deepEqual([closed.authorCopies[0].verdictAtClose.forced, closed.acceptanceLost.lost, codes(closed.acceptanceLost.reasons)], [true, true, ["author_unclean"]], `${what}: ${JSON.stringify(closed.acceptanceLost)}`);
    assert.deepEqual(closed.acceptanceLost.reasons[0].unclean, expected, what);
    assert.match(closed.notices.at(-1), /^Rule D8 .*: this close can never meet passedExceptClosed \(author_unclean\)/);
    assert.equal((await outcome(() => claim(e, "req-0002"))).code, "ACCEPTANCE_LOST", what);
    const final = await harness.auditFinal(e.run.runDir, { write: false });
    assert.deepEqual([final.closedRequests[0].conditions.closedAuthorsClean, final.closedRequests[0].authors.copies[0].unclean.filter((code: string) => expected.includes(code))],
      [false, expected], `${what}: audit-final agrees`);
  }
});

test("review chunk 1, finding idx 2: a tool call still without its result is judged by its input only — a shell loop in flight at a stalled close is lost; a Read of a packet directory in flight is not (its result may show the packet), and once the result shows the packet audit-final finds the author clean", async t => {
  const inFlight = async (e: Gated, prompt: string, id: string, name: string, input: Record<string, unknown>) => {
    const file = await writeTranscript({ subagents: subagentsOf(e.run), firstUser: prompt, tools: await readAllParts(packetOf(e.run, "req-0001")), finalText: "", noFinal: true });
    await appendOwnRecords(file, records(toolUse("msg_in_flight", id, name, input)));
    await quietFor(file, 700);
    return file;
  };
  const loop = await gatedRun(t);
  const one = await claim(loop, "req-0001");
  await inFlight(loop, one.spawn.prompt, "toolu_loop", "Bash", loopCall(loop.run, "req-0001").input);
  const loopClosed = await close(loop, "req-0001");
  assert.deepEqual([loopClosed.authorCopies[0].verdictAtClose.kind, codes(loopClosed.acceptanceLost.reasons), loopClosed.acceptanceLost.reasons[0].unclean], ["stalled", ["author_unclean"], ["contamination"]]);

  const read = await gatedRun(t);
  const first = await claim(read, "req-0001");
  const parts = path.join(packetOf(read.run, "req-0001"), "parts");
  const file = await inFlight(read, first.spawn.prompt, "toolu_dir", "Read", { file_path: parts });
  const kept = await close(read, "req-0001");
  assert.deepEqual([kept.authorCopies[0].verdictAtClose.kind, kept.acceptanceLost.lost, kept.acceptanceLost.reasons], ["stalled", false, []]);
  assert.equal((await claim(read, "req-0002")).claimed, true);
  const early = await harness.auditFinal(read.run.runDir, { write: false });
  assert.equal(early.closedRequests[0].authors.copies[0].unclean.includes("contamination"), true, "without its result audit-final counts the call now; the gate does not stop on that");
  // Its result arrives after the close and shows the packet: audit-final finds no contamination (a stop on the missing result would have been wrong).
  const names = (await fs.readdir(parts)).sort().map(name => path.join(parts, name)).join("\n");
  await appendOwnRecords(file, records(toolResult("toolu_dir", `EISDIR: illegal operation on a directory, read\n${names}`)));
  await quietFor(file, 700);
  const final = await harness.auditFinal(read.run.runDir, { write: false });
  assert.equal(final.closedRequests[0].authors.copies[0].unclean.includes("contamination"), false, JSON.stringify(final.closedRequests[0].authors.copies[0].contamination));
});

test("review chunk 1, finding idx 2: what a closed author does after its close is judged again at each gate — operator input it received, or a contaminating tool call — and stops the run (sinceClose); audit-final agrees", async t => {
  const grown: [string, (file: string, e: Gated) => Promise<void>, string][] = [
    ["a message after the close", async file => { await appendOwnRecords(file, records(userMessage("Please continue (fixture)."))); }, "author_operator_input"],
    ["a shell loop after the close", async (file, e) => { await appendOwnRecords(file, records(toolUse("msg_after", "toolu_after", "Bash", loopCall(e.run, "req-0001").input), toolResult("toolu_after", "== part-001.txt"))); }, "author_unclean"],
  ];
  for (const [what, grow, code] of grown) {
    const e = await gatedRun(t);
    const one = await claim(e, "req-0001");
    const file = await cutAuthor(e.run, "req-0001", one.spawn.prompt);
    assert.equal((await close(e, "req-0001")).acceptanceLost.lost, false, what);
    assert.equal((await claim(e, "req-0002")).claimed, true, what);
    await grow(file, e);
    const refused = await outcome(() => claim(e, "req-0003"));
    assert.equal(refused.code, "ACCEPTANCE_LOST", `${what}: ${JSON.stringify(refused)}`);
    const reasons = refused.details.acceptanceLost.requests[0].reasons;
    assert.deepEqual([codes(reasons), reasons.every((reason: Json) => reason.sinceClose === true)], [[code], true], what);
    assert.equal((await harness.auditFinal(e.run.runDir, { write: false })).closedRequests[0].conditions.closedAuthorsClean, false, `${what}: audit-final agrees`);
  }
});

test("review chunk 1, finding idx 2 (the extension of D8 to abandoned attempts): an abandoned attempt whose records already make it unclean (the shell loop) stops the run at once, as its operator input does; in a run without stopGates the request's audit finds the same and fails", async t => {
  for (const plain of [false, true]) {
    const e = await gatedRun(t, { plain });
    const first = await claim(e, "req-0001");
    const attempt = await writeTranscript({ subagents: subagentsOf(e.run), firstUser: first.spawn.prompt, tools: [...await readAllParts(packetOf(e.run, "req-0001")), loopCall(e.run, "req-0001")],
      finalText: "", apiErrorFinal: "API Error: the server was overloaded (synthetic fixture text)." });
    await harness.abandonAuthor(e.run.runDir, { epoch: 1, req: "req-0001", transcript: attempt, reason: "an API error (fixture)" });
    if (plain) {
      const again = await harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0001", reason: "the attempt was abandoned (fixture)" });
      await cleanAuthor(e.run, "req-0001", again.spawn.prompt, "The answer after the abandoned attempt (fixture).\n");
      await harness.publish(e.run.runDir, { epoch: 1, req: "req-0001" });
      const audited = await harness.audit(e.run.runDir, { epoch: 1, req: "req-0001" });
      assert.equal(audited.verdict.clean, false, "the request can never pass");
      assert.equal(audited.abandonedAttempts[0].unclean.includes("contamination"), true);
      continue;
    }
    const refused = await outcome(() => harness.redispatch(e.run.runDir, { epoch: 1, req: "req-0001", reason: "the attempt was abandoned (fixture)" }));
    assert.equal(refused.code, "ACCEPTANCE_LOST", JSON.stringify(refused));
    assert.deepEqual(refused.details.acceptanceLost.requests.map((item: Json) => [item.label, item.closed, codes(item.reasons), item.reasons[0].unclean]),
      [["req-0001", false, ["attempt_unclean"], ["contamination"]]]);
    assert.match(refused.message, /an abandoned attempt of it can never be audited clean/);
  }
  // A clean attempt still being written after its abandonment (its original ends in part of a record) is not taken for one with a line that is
  // no record: that part may still be completed (audit-final would find the attempt unsettled, not malformed, once the record is whole).
  const writing = await gatedRun(t);
  const first = await claim(writing, "req-0001");
  const attempt = await writeTranscript({ subagents: subagentsOf(writing.run), firstUser: first.spawn.prompt, tools: await readAllParts(packetOf(writing.run, "req-0001")),
    finalText: "", apiErrorFinal: "API Error: the server was overloaded (synthetic fixture text)." });
  await harness.abandonAuthor(writing.run.runDir, { epoch: 1, req: "req-0001", transcript: attempt, reason: "an API error (fixture)" });
  await fs.appendFile(attempt, "{\"type\":\"assistant\",\"message\":{\"id\":\"msg_partial\"");
  const next = await harness.next(writing.run.runDir);
  assert.deepEqual([next.stopGates.stopped, next.stopGates.acceptanceLost.requests], [false, []], JSON.stringify(next.stopGates));
  const partialMutant = await harnessCopy(t, "partial-record", [["const parsed = parseTranscript(bytes.subarray(0, bytes.lastIndexOf(0x0a) + 1));", "const parsed = parseTranscript(bytes);"]]);
  const mutantRefused = await outcome(() => partialMutant.claim(writing.run.runDir, { epoch: 1, req: "req-0002" }));
  assert.deepEqual([mutantRefused.code, mutantRefused.details?.acceptanceLost.requests.map((item: Json) => item.reasons[0].unclean)], ["ACCEPTANCE_LOST", [["malformed_lines"]]],
    "the mutant is caught: it stops on a record still being written");
  assert.equal((await claim(writing, "req-0002")).claimed, true);
});

/** A copy of the harness under test with each text of run.mjs replaced exactly once (a mutant, imported as the harness is; as blindStopGates.test.ts). */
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

test("review chunk 1, mutations: copies of the harness without the audit hold, without the no-answer call statuses, without the interrupted close, judging a call without its result by its current audit, or without the growth after a close, are caught by the checks above", async t => {
  // No AUDIT_PENDING: the claim goes through between the publication and the audit.
  const pending = await gatedRun(t);
  const one = await claim(pending, "req-0001");
  await loopAuthor(pending.run, "req-0001", one.spawn.prompt);
  await harness.publish(pending.run.runDir, { epoch: 1, req: "req-0001" });
  const noHold = await harnessCopy(t, "no-audit-hold", [["  if (pending.length) throw new BlindError(\"AUDIT_PENDING\",", "  if (false) throw new BlindError(\"AUDIT_PENDING\","]]);
  assert.equal((await noHold.claim(pending.run.runDir, { epoch: 1, req: "req-0002" })).claimed, true, "the mutant is caught: it claims before the audit");

  // No no-answer statuses: a dispatched request whose call is unknown does not stop the run.
  const open = await gatedRun(t);
  await claim(open, "req-0001");
  await open.setCall(0, "unknown");
  const noStatuses = await harnessCopy(t, "no-answer-statuses", [["Object.freeze([\"unknown\", \"no_response_confirmed\"])", "Object.freeze([])"]]);
  assert.equal((await noStatuses.claim(open.run.runDir, { epoch: 1, req: "req-0002" })).claimed, true, "the mutant is caught: it claims past an unknown call");

  // No interrupted close: a lost close dropped before its chain record does not stop the run.
  const dropped = await gatedRun(t);
  const first = await claim(dropped, "req-0001");
  await writeTranscript({ subagents: subagentsOf(dropped.run), firstUser: first.spawn.prompt, tools: await readAllParts(packetOf(dropped.run, "req-0001")), finalText: "", noFinal: true, laterUser: [INTERRUPTED] });
  await close(dropped, "req-0001");
  await dropLastChainRecord(dropped.run.runDir);
  const noUnchained = await harnessCopy(t, "no-unchained-close", [["if (request.state === CLOSED || (open && await exists(closedFile))) {", "if (request.state === CLOSED) {"]]);
  assert.equal((await noUnchained.claim(dropped.run.runDir, { epoch: 1, req: "req-0002" })).claimed, true, "the mutant is caught: it claims past an interrupted lost close");

  // A call without its result judged by its current audit: a false stop on a Read of a packet directory still in flight.
  const read = await gatedRun(t);
  const readClaim = await claim(read, "req-0001");
  const file = await writeTranscript({ subagents: subagentsOf(read.run), firstUser: readClaim.spawn.prompt, tools: await readAllParts(packetOf(read.run, "req-0001")), finalText: "", noFinal: true });
  await appendOwnRecords(file, records(toolUse("msg_in_flight", "toolu_dir", "Read", { file_path: path.join(packetOf(read.run, "req-0001"), "parts") })));
  await quietFor(file, 700);
  const noFilter = await harnessCopy(t, "no-result-filter", [["const fixed = tools.contamination.filter(item => !uses.has(item.id)", "const fixed = tools.contamination.filter(item => true || !uses.has(item.id)"]]);
  assert.deepEqual(codes((await noFilter.closeRequest(read.run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" })).acceptanceLost.reasons), ["author_unclean"],
    "the mutant is caught: it stops on a call whose result may still show the packet");

  // No growth after a close: a message to the closed author does not stop the run.
  const grown = await gatedRun(t);
  const grownClaim = await claim(grown, "req-0001");
  const author = await cutAuthor(grown.run, "req-0001", grownClaim.spawn.prompt);
  await close(grown, "req-0001");
  await appendOwnRecords(author, records(userMessage("Please continue (fixture).")));
  const noGrowth = await harnessCopy(t, "no-growth", [["        for (const reason of await closedAuthorGrowth(closed, getContext)) add(reason);\n", ""]]);
  assert.equal((await noGrowth.claim(grown.run.runDir, { epoch: 1, req: "req-0002" })).claimed, true, "the mutant is caught: it misses the message after the close");
});
