// M11a part B, audit rules v12 (blind-procedure.md section 6; owner decision H1 (b) and the M10b defects H4, H6, H7), offline:
// passedExceptClosed (passed unchanged; a closed request whose engine call was stopped with no saved answer, resolved by
// retry_after_check and retried in its stage by a request audited clean is accepted, each condition shown to matter by a mutation),
// the author transcripts a close chains (closed-author-N.jsonl), the shell-read ranges of the reading coverage (read via shell or not
// read), and the Claude Code build of the authors (the coordinator session's build, the self-tested one, audit-final's finding). No
// model is called; authors are scripted transcripts, the engine's calls are fixture call directories.
// M11a review fix batch 10 (findings idx 18, 19): a closed request's authors are audited (closedAuthorsClean) and must have forced the
// close (closureForced); the closed author of run-02's shape is now req-0011's (a hand-back cut by the classifier: AUTHOR_HANDBACK_UNCLEAR),
// not one with a plain final message, which the harness itself would have published (before, the fixture closed an answered author).
// M11a review fix batch 11 (findings idx 20, 25): redispatch passes the dispatch gate claim passes (the deployment checks and the Claude
// Code build); passedExceptClosed with two closed requests, one meeting its conditions and one not (every closed request, not some).
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import {
  BLIND_MODEL, blindUrl, cleanAuthor, dropLastChainRecord, loadBlind, offlineRun, type OfflineRun, oneClaimed, ownRecords, packetOf, readToolResult, subagentsOf, writeTranscript,
  type FixtureToolCall,
} from "./helpers/blindHarness.js";
import { cutHandbackAuthor, delivered, handbackAuthor, note, NOTE, records, REPORT } from "./helpers/blindHandback.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results (and the records read in the tests below) are JSON of many shapes */
interface V12Module {
  auditFinalConditions(report: unknown): Record<string, boolean>;
  passedExceptClosedOf(conditions: Record<string, boolean>, closed: { meets: boolean }[]): boolean;
  closedRequestConditions(input: { call: any; laterCalls: any[]; authors?: any }): any;
  currentClaudeCode(run: unknown, options?: { env?: Record<string, string | undefined> }): Promise<any>;
  SAVED_ANSWER_FILES: readonly string[];
}
const { run: harness } = await loadBlind();
const v12 = await import(blindUrl("run.mjs")) as unknown as V12Module;
const STAGE = "source_resolution_digest";
const at = (seconds: number) => new Date(Date.UTC(2026, 8, 29, 7, 0, 0) + seconds * 1000).toISOString();
const exists = (file: string) => fs.lstat(file).then(() => true, () => false);

/**
 * An offline run of run-02's shape: req-0001's engine call was stopped with no answer (sent_after_stop; only request.md, inputs.json and
 * meta.json) and resolved by retry_after_check; its author's hand-back could not be taken, so the request was closed; req-0002 is the
 * same stage asked again, answered and audited clean.
 */
/** req-0011's author (a hand-back cut by the classifier, then a short note): the close it forces (closureForced). */
const cutAuthor = (run: OfflineRun, prompt: string) => cutHandbackAuthor({ subagents: subagentsOf(run), prompt, packet: packetOf(run, "req-0001") });

type ClosedAuthorWriter = (run: OfflineRun, prompt: string, context: { tasks: string; taskId: string }) => Promise<string>;
async function closedRun(t: TestContext, { closedAuthor: writeClosedAuthor = cutAuthor }: { closedAuthor?: ClosedAuthorWriter | null } = {}) {
  const requests = ["The stage's request (its call was stopped while it was in flight).\nSecond line.\n", "The same stage asked again after retry_after_check.\nSecond line.\n"];
  const tasks = await tempDirectory(t);
  const taskId = `lw-${randomUUID()}`, stopped = `call-${randomUUID()}`, retried = `call-${randomUUID()}`;
  const callDir = (id: string) => path.join(tasks, taskId, "calls", id);
  const answer = "The answer to the stage asked again (fixture).\n";
  await fs.mkdir(callDir(stopped), { recursive: true });
  await fs.writeFile(path.join(callDir(stopped), "request.md"), requests[0]);
  await fs.writeFile(path.join(callDir(stopped), "inputs.json"), "{}");
  const stoppedMeta = { callId: stopped, stageId: STAGE, channel: "api", status: "sent_after_stop", model: { id: BLIND_MODEL }, preparedAt: at(0),
    history: [{ status: "prepared", at: at(0) }, { status: "sent", at: at(0) }, { status: "sent_after_stop", at: at(60) }], resolution: { exit: "retry_after_check", at: at(90) } };
  await fs.writeFile(path.join(callDir(stopped), "meta.json"), JSON.stringify(stoppedMeta));
  await fs.mkdir(callDir(retried), { recursive: true });
  await fs.writeFile(path.join(callDir(retried), "request.md"), requests[1]);
  await fs.writeFile(path.join(callDir(retried), "inputs.json"), "{}");
  await fs.writeFile(path.join(callDir(retried), "answer.txt"), answer);
  const retriedMeta = { callId: retried, stageId: STAGE, channel: "api", status: "received", model: { id: BLIND_MODEL }, preparedAt: at(91),
    history: [{ status: "prepared", at: at(91) }, { status: "sent", at: at(91) }, { status: "received", at: at(200) }], receipt: { finishReason: "stop" } };
  await fs.writeFile(path.join(callDir(retried), "meta.json"), JSON.stringify(retriedMeta));
  const run = await offlineRun(t, requests, { tasksRoot: tasks });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 2);
  const first = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  const closedAuthor = writeClosedAuthor ? await writeClosedAuthor(run, first.spawn.prompt, { tasks, taskId }) : "";
  return { run, tasks, taskId, stopped, retried, callDir, stoppedMeta, retriedMeta, answer, closedAuthor, prompt: first.spawn.prompt };
}

test("v12 passedExceptClosed: passed is unchanged (false with a closed request); passedExceptClosed is true for run-02's shape, with each closed request's evidence; the close chains the author's transcript (H4); every condition is needed (a saved answer, another exit, no later call of the stage, a later call prepared before the stop, a retry not audited clean, another failing condition)", async t => {
  const e = await closedRun(t);
  // H4: a partial record at the end of the author's transcript (Claude Code writing) is left out of the copy. (Review fix batch 10: a
  // record of its own, whose rest is written after the close; audit-final audits what the author wrote after the close too.)
  const whole = await fs.readFile(e.closedAuthor);
  const trailing = ownRecords(e.closedAuthor, records({ type: "attachment", attachment: { type: "prompt_snapshot", systemPrompt: "trailing snapshot" } }));
  await fs.appendFile(e.closedAuthor, trailing.slice(0, 40));
  const closed = await harness.closeRequest(e.run.runDir, { epoch: 1, req: "req-0001", reason: "AUTHOR_HANDBACK_UNCLEAR (fixture): the hand-back could not be taken" });
  assert.deepEqual(closed.authorCopies.map((item: any) => [item.file, item.copy, item.verdictAtClose.kind, item.verdictAtClose.forced]),
    [[e.closedAuthor, "state/req-0001/closed-author-1.jsonl", "handback_unclear", true]]);
  assert.equal(closed.notices, undefined, "a forced close has no notice");
  await fs.appendFile(e.closedAuthor, trailing.slice(40));
  const folder = path.join(e.run.runDir, "state", "req-0001");
  assert.equal((await fs.readFile(path.join(folder, "closed-author-1.jsonl"))).equals(whole), true, "the copy ends at the transcript's last line break");
  assert.equal(await exists(path.join(folder, "closed-author-1.meta.json")), true);
  const closedRecord = JSON.parse(await fs.readFile(path.join(folder, "closed.json"), "utf8"));
  assert.deepEqual([closedRecord.authorCopies[0].partialTailLeftOut, closedRecord.authorCopies[0].agentType, closedRecord.authorCopies[0].claudeCodeVersions, /e-mail/.test(closedRecord.privacy),
    closedRecord.authorCopies[0].quietMsAtClose, closedRecord.authorCopies[0].verdictAtClose], [true, "Plan", ["fixture", "2.1.281"], true, 0, { kind: "handback_unclear", answered: false, forced: true }]);
  const chain = (await harness.loadRun(e.run.runDir)).chain;
  const closeRecord = chain.find((item: any) => item.to === "closed");
  assert.deepEqual(Object.keys(closeRecord.evidence).sort(), ["state/req-0001/closed-author-1.jsonl", "state/req-0001/closed-author-1.meta.json", "state/req-0001/closed.json"]);
  assert.equal(closeRecord.authorCopies[0].sha256, closedRecord.authorCopies[0].sha256);

  // req-0002: the same stage asked again, answered and audited clean.
  const second = await harness.claim(e.run.runDir, { epoch: 1, req: "req-0002" });
  await cleanAuthor(e.run, "req-0002", second.spawn.prompt, e.answer);
  await harness.publish(e.run.runDir, { epoch: 1, req: "req-0002" });
  await harness.audit(e.run.runDir, { epoch: 1, req: "req-0002" });
  const report = await harness.auditFinal(e.run.runDir, { write: false });
  assert.equal(report.passed, false, "passed is unchanged: a closed request fails it");
  assert.deepEqual(Object.entries(report.conditions).filter(([, holds]) => !holds).map(([name]) => name), ["noClosed"], JSON.stringify(report.perRequest.map((item: any) => item.findings)));
  assert.equal(report.passedExceptClosed, true);
  const [evidence] = report.closedRequests;
  assert.deepEqual([evidence.label, evidence.meets, evidence.conditions, evidence.engineCall.callId, evidence.engineCall.status, evidence.engineCall.files, evidence.engineCall.resolution.exit,
    evidence.retry.callId, evidence.retry.request, evidence.authorCopies[0].copy],
  ["req-0001", true, { sentAfterStopNoAnswer: true, retryAfterCheck: true, retriedByCleanRequest: true, closedAuthorsClean: true, closureForced: true }, e.stopped, "sent_after_stop",
    ["inputs.json", "meta.json", "request.md"], "retry_after_check", e.retried, "req-0002", "state/req-0001/closed-author-1.jsonl"]);
  // Review fix batch 10: the closed author audited (its cut hand-back only listed), what it wrote after the close included, and its close forced.
  const [copy] = evidence.authors.copies;
  assert.deepEqual([evidence.authors.audited, evidence.authors.clean, evidence.authors.forced, copy.verdict.kind, copy.unclean, copy.contamination, copy.canary, copy.operatorInputs,
    copy.handbacks.map((item: any) => [item.id, item.delivered, item.isError]), copy.live.source, copy.live.grewAfterClose, copy.live.ended, copy.live.settled, evidence.authors.uncopied],
  [true, true, true, "handback_unclear", [], [], [], 0, [["toolu_hb_cut", false, true]], "original", true, true, true, []]);
  assert.equal(v12.passedExceptClosedOf(v12.auditFinalConditions(report), report.closedRequests), true, "the rule as carry.mjs applies it to a record");

  // Each condition matters (audit-final recomputes; nothing is written).
  const recompute = async () => harness.auditFinal(e.run.runDir, { write: false });
  const expectNot = async (what: string, condition: string | null, change: () => Promise<void>, undo: () => Promise<void>) => {
    await change();
    try {
      const now = await recompute();
      assert.equal(now.passedExceptClosed, false, what);
      if (condition) assert.equal(now.closedRequests[0].conditions[condition], false, `${what}: ${condition}`);
      else assert.equal(now.closedRequests[0].meets, true, `${what}: the closed request still meets its conditions`);
      assert.equal(now.passed, false);
    } finally { await undo(); }
  };
  for (const name of v12.SAVED_ANSWER_FILES) {
    const file = path.join(e.callDir(e.stopped), name);
    await expectNot(`a saved ${name}`, "sentAfterStopNoAnswer", () => fs.writeFile(file, "an answer saved after the stop"), () => fs.rm(file));
  }
  const metaFile = (id: string) => path.join(e.callDir(id), "meta.json");
  const withMeta = (id: string, meta: Record<string, unknown>) => () => fs.writeFile(metaFile(id), JSON.stringify(meta));
  await expectNot("a receipt (the answer was received after all)", "sentAfterStopNoAnswer", withMeta(e.stopped, { ...e.stoppedMeta, status: "received", receipt: { finishReason: "stop" } }), withMeta(e.stopped, e.stoppedMeta));
  await expectNot("another exit", "retryAfterCheck", withMeta(e.stopped, { ...e.stoppedMeta, resolution: { exit: "continue_with_limitation_new_call", at: at(90) } }), withMeta(e.stopped, e.stoppedMeta));
  await expectNot("no resolution", "retryAfterCheck", withMeta(e.stopped, { ...e.stoppedMeta, resolution: undefined }), withMeta(e.stopped, e.stoppedMeta));
  await expectNot("the later call is of another stage", "retriedByCleanRequest", withMeta(e.retried, { ...e.retriedMeta, stageId: "reference_intake" }), withMeta(e.retried, e.retriedMeta));
  await expectNot("the other call was prepared before the stop", "retriedByCleanRequest", withMeta(e.retried, { ...e.retriedMeta, preparedAt: at(30) }), withMeta(e.retried, e.retriedMeta));
  // The retry's request not audited clean: its engine answer differs (a finding of req-0002, which fails the other conditions too).
  const answerFile = path.join(e.callDir(e.retried), "answer.txt");
  await expectNot("the retry's request has a finding", "retriedByCleanRequest", () => fs.writeFile(answerFile, "another answer"), () => fs.writeFile(answerFile, e.answer));
  // Another condition fails while the closed request still meets its conditions: a record file the chain does not account for.
  const stray = path.join(e.run.runDir, "state", "req-0099");
  await expectNot("an unchained record", null, () => fs.mkdir(stray), () => fs.rm(stray, { recursive: true }));
  assert.equal((await recompute()).passedExceptClosed, true, "restored");
});

test("v12 closedRequestConditions (the rule audit-final and carry.mjs share): the conditions one by one (review fix batch 10: and the two of its authors, an unaudited close accepted only by name)", () => {
  const call = { taskId: "lw-t", callId: "call-a", stageId: STAGE, status: "sent_after_stop", preparedAt: at(0), stoppedAt: at(60), files: ["inputs.json", "meta.json", "request.md"],
    receipt: false, resolution: { exit: "retry_after_check", at: at(90) } };
  const later = { taskId: "lw-t", callId: "call-b", stageId: STAGE, preparedAt: at(91), status: "received", request: "req-0002", requestClean: true };
  const audited = { audited: true, clean: true, forced: true, unclean: [], notForced: [] };
  const judge = (changes: { call?: object | null; later?: object; authors?: object | null }) => v12.closedRequestConditions({ call: changes.call === null ? null : { ...call, ...changes.call },
    laterCalls: [{ ...later, ...changes.later }], authors: changes.authors === undefined ? audited : changes.authors });
  assert.equal(judge({}).meets, true);
  assert.deepEqual(judge({}).retry, { callId: "call-b", stageId: STAGE, preparedAt: at(91), status: "received", request: "req-0002" });
  assert.match(judge({ call: null }).problems[0], /names no engine call/);
  assert.equal(judge({ call: { status: "unknown" } }).conditions.sentAfterStopNoAnswer, false);
  assert.equal(judge({ call: { files: ["answer.txt", "meta.json"] } }).conditions.sentAfterStopNoAnswer, false);
  assert.equal(judge({ call: { resolution: null } }).conditions.retryAfterCheck, false);
  assert.equal(judge({ later: { requestClean: false } }).conditions.retriedByCleanRequest, false);
  assert.match(judge({ later: { requestClean: false } }).problems[0], /not answered by a request audited clean/);
  assert.equal(judge({ later: { taskId: "lw-other" } }).conditions.retriedByCleanRequest, false, "another task's call is no retry");
  assert.equal(judge({ later: { preparedAt: at(59) } }).conditions.retriedByCleanRequest, false, "a call prepared before the stop is no retry");
  // Without the time of the stop, the call's own preparation is the bound.
  assert.equal(judge({ call: { stoppedAt: null } }).meets, true);
  // Review fix batch 10: the authors. Not clean, or a close they did not force, fails; an audit not made fails unless accepted by name.
  const unclean = judge({ authors: { ...audited, clean: false, unclean: ["closed-author-1.jsonl: canary"] } });
  assert.deepEqual([unclean.meets, unclean.conditions.closedAuthorsClean, unclean.conditions.closureForced], [false, false, true]);
  assert.match(unclean.problems[0], /its authors are not clean \(closed-author-1\.jsonl: canary\)/);
  const unforced = judge({ authors: { ...audited, forced: false, notForced: ["closed-author-1.jsonl (answered): an answer"] } });
  assert.deepEqual([unforced.meets, unforced.conditions.closedAuthorsClean, unforced.conditions.closureForced], [false, true, false]);
  assert.match(unforced.problems[0], /its close was not forced \(closed-author-1\.jsonl \(answered\)/);
  for (const authors of [null, { audited: false, notAudited: "a close before the copies (fixture)" }]) {
    const none = judge({ authors });
    assert.deepEqual([none.meets, none.conditions.closedAuthorsClean, none.conditions.closureForced, none.acceptedUnaudited], [false, null, null, undefined]);
    assert.match(none.problems[0], /its authors were not audited .*accepts a closed request whose authors were not audited only when the owner accepts that close by name/);
  }
  const acceptedClose = judge({ authors: { audited: false, notAudited: "a close before the copies (fixture)", acceptedUnaudited: "owner, 2026-09-30 (fixture)" } });
  assert.deepEqual([acceptedClose.meets, acceptedClose.conditions.closedAuthorsClean, acceptedClose.acceptedUnaudited, acceptedClose.problems], [true, null, "owner, 2026-09-30 (fixture)", []]);
  assert.equal(judge({ authors: { audited: false, acceptedUnaudited: "x", notAudited: "y" }, call: { resolution: null } }).meets, false, "an acceptance covers the authors only");
});

test("v12 (H4): a close interrupted after its author copy takes the copy it left when the transcript still begins with it; a left copy that is not the transcript's beginning is refused (RECORD_EXISTS) and nothing is chained; a queued request has no author to copy", async t => {
  const { run, prompt } = await oneClaimed(t);
  const author = await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [], finalText: "An answer that is not taken.\n" });
  const folder = path.join(run.runDir, "state", "req-0001");
  const bytes = await fs.readFile(author);
  const prefix = bytes.subarray(0, bytes.indexOf(0x0a) + 1);
  await fs.writeFile(path.join(folder, "closed-author-1.jsonl"), "{\"not\":\"the transcript\"}\n");
  const chainLength = async () => (await fs.readdir(path.join(run.runDir, "chain"))).length;
  const before = await chainLength();
  await assert.rejects(harness.closeRequest(run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" }), (error: { code?: string; message: string }) => error.code === "RECORD_EXISTS" && /is not the beginning of/.test(error.message));
  assert.equal(await chainLength(), before, "nothing is chained");
  assert.equal(await exists(path.join(folder, "closed.json")), false);
  await fs.writeFile(path.join(folder, "closed-author-1.jsonl"), prefix);
  const closed = await harness.closeRequest(run.runDir, { epoch: 1, req: "req-0001", reason: "fixture" });
  assert.equal(closed.authorCopies[0].sha256, (await import("node:crypto")).createHash("sha256").update(prefix).digest("hex"), "the copy the interrupted close left");
  // A queued request (never dispatched): nothing to copy.
  const queued = await offlineRun(t, ["A request no one claimed.\n"]);
  await harness.beginEpoch(queued.runDir, { label: "coordinator-1" });
  await harness.intake(queued.runDir, { epoch: 1 });
  assert.deepEqual((await harness.closeRequest(queued.runDir, { epoch: 1, req: "req-0001", reason: "the relay wait ended" })).authorCopies, []);
});

test("v12 (H6): the author's clean shell reads are reported apart as shell-read ranges (output not compared): a sed -n range shown whole is read via shell, an awk range piped through grep is filtered, a range cut by cut -c is columns_cut, a strict head is compared, PowerShell is unparsed; incomplete_reading splits the Read gaps into readViaShellRanges and notReadRanges", async t => {
  const text = Array.from({ length: 30 }, (_value, index) => `Line ${index + 1} of the fixture request.`).join("\n") + "\n";
  const { run, prompt } = await oneClaimed(t, text);
  const packet = packetOf(run, "req-0001");
  const bash = (command: string, result: string): FixtureToolCall => ({ name: "Bash", input: { command, description: "read the packet" }, result });
  const slash = (file: string) => file.split(path.sep).join("/");
  const request = slash(path.join(packet, "request.txt")), part = slash(path.join(packet, "parts", "part-001.txt"));
  const lines = text.split("\n");
  const tools: FixtureToolCall[] = [
    { name: "Read", input: { file_path: path.join(packet, "INSTRUCTION.txt") }, result: readToolResult(await fs.readFile(path.join(packet, "INSTRUCTION.txt"), "utf8")) },
    { name: "Read", input: { file_path: path.join(packet, "request.txt"), offset: 1, limit: 10 }, result: readToolResult(text, 1, 10) },
    bash(`sed -n '11,15p' ${request}`, lines.slice(10, 15).join("\n")),
    bash(`awk 'NR>=16 && NR<=20' ${request} | grep Line`, lines.slice(15, 20).join("\n")),
    bash(`head -n 25 ${part} | tail -n 4 | cut -c1-8`, lines.slice(21, 25).map(line => line.slice(0, 8)).join("\n")),
    bash(`head -n2 ${request}`, lines.slice(0, 2).join("\n")),
    { name: "PowerShell", input: { command: `cat ${path.join(packet, "request.txt")}` }, result: text.trimEnd() },
  ];
  await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools, finalText: "An answer (fixture).\n" });
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audited.verdict.contaminated, false, JSON.stringify(audited.contamination));
  const coverage = audited.coverage;
  assert.deepEqual([coverage.missingRanges, coverage.readViaShellRanges, coverage.notReadRanges], [["11-30"], ["11-15"], ["16-30"]]);
  assert.equal(coverage.shellReads.note, "shell-read ranges (output not compared)");
  assert.deepEqual(coverage.shellReads.reads.map((item: any) => [item.file, item.lines, item.display, item.check, item.requestLines]), [
    ["request.txt", ["11-15"], "full", "not compared", ["11-15"]],
    ["request.txt", ["16-20"], "filtered", "not compared", ["16-20"]],
    ["parts/part-001.txt", ["22-25"], "columns_cut", "not compared", ["22-25"]],
    ["request.txt", ["1-2"], "full", "compared", ["1-2"]],
  ]);
  assert.deepEqual(coverage.shellReads.unparsed.map((item: any) => [item.tool, item.reason]), [["PowerShell", "the line ranges of a PowerShell command are not parsed"]]);
  const incomplete = audited.channelDifferences.find((item: any) => item.kind === "incomplete_reading");
  assert.deepEqual([incomplete.readViaShellRanges, incomplete.notReadRanges], [["11-15"], ["16-30"]]);
  assert.match(incomplete.detail, /the ranges 11-15 were read via shell .*shell-read ranges \(output not compared\).* the ranges 16-30 were not read/);
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([final.perRequest[0].coverage.readViaShellRanges, final.perRequest[0].coverage.notReadRanges, final.perRequest[0].coverage.shellReads.reads.length], [["11-15"], ["16-30"], 4]);
  // Mutation: a failed read and a saved-output preview show nothing whole.
  const { run: second, prompt: secondPrompt } = await oneClaimed(t, text);
  const secondRequest = slash(path.join(packetOf(second, "req-0001"), "request.txt"));
  await writeTranscript({ subagents: subagentsOf(second), firstUser: secondPrompt, finalText: "An answer (fixture).\n", tools: [
    { name: "Bash", input: { command: `sed -n '1,5p' ${secondRequest}` }, result: "sed: read error", isError: true }] });
  await harness.publish(second.runDir, { epoch: 1, req: "req-0001" });
  const failed = (await harness.audit(second.runDir, { epoch: 1, req: "req-0001" })).coverage;
  assert.deepEqual([failed.shellReads.reads.map((item: any) => item.display), failed.readViaShellRanges, failed.notReadRanges], [["failed"], [], ["1-30"]]);
});

test("v12 (H6, M11a review fix batch 8): a shell read whose standard output a command of its pipeline sends to /dev/null is discarded, and one whose result does not hold its lines is unverified; neither is read via shell, while >/dev/stdout and a numbered display (cat -n) whose output holds the lines are full", async t => {
  const text = Array.from({ length: 30 }, (_value, index) => `Line ${index + 1} of the fixture request.`).join("\n") + "\n";
  const { run, prompt } = await oneClaimed(t, text);
  const packet = packetOf(run, "req-0001");
  const request = path.join(packet, "request.txt").split(path.sep).join("/");
  const lines = text.split("\n");
  const shown = (from: number, to: number) => lines.slice(from - 1, to).join("\n");
  const bash = (command: string, result: string): FixtureToolCall => ({ name: "Bash", input: { command, description: "read the packet" }, result });
  const tools: FixtureToolCall[] = [
    { name: "Read", input: { file_path: path.join(packet, "INSTRUCTION.txt") }, result: readToolResult(await fs.readFile(path.join(packet, "INSTRUCTION.txt"), "utf8")) },
    { name: "Read", input: { file_path: path.join(packet, "request.txt"), offset: 1, limit: 5 }, result: readToolResult(text, 1, 5) },
    // The finding's probe: the lines go to /dev/null and only "ok" is shown.
    bash(`sed -n '6,10p' ${request} >/dev/null && echo ok`, "ok"),
    // The last command of the pipeline discards them (and standard error with them); the output is only "done".
    bash(`head -n 15 ${request} | tail -n 5 >/dev/null 2>&1; echo done`, "done"),
    // A command in the middle discards them: nothing reaches the command after it.
    bash(`sed -n '16,18p' ${request} 1>/dev/null | cat`, ""),
    // >/dev/stdout still shows them.
    bash(`sed -n '19,22p' ${request} >/dev/stdout`, shown(19, 22)),
    // cat -n numbers the lines; the output still holds each one.
    bash(`sed -n '23,26p' ${request} | cat -n`, lines.slice(22, 26).map((line, index) => `     ${index + 1}\t${line}`).join("\n")),
    // A result without two of its lines (as a display cut short would be): unverified from the first line it does not hold.
    bash(`sed -n '27,30p' ${request}`, shown(27, 28)),
  ];
  await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools, finalText: "An answer (fixture).\n" });
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audited.verdict.contaminated, false, JSON.stringify(audited.contamination));
  const coverage = audited.coverage;
  assert.deepEqual(coverage.shellReads.reads.map((item: any) => [item.lines, item.display, item.notInOutput ?? null]), [
    [["6-10"], "discarded", null], [["11-15"], "discarded", null], [["16-18"], "discarded", null], [["19-22"], "full", null], [["23-26"], "full", null], [["27-30"], "unverified", 29]]);
  assert.deepEqual([coverage.missingRanges, coverage.readViaShellRanges, coverage.notReadRanges], [["6-30"], ["19-26"], ["6-18", "27-30"]]);
  const incomplete = audited.channelDifferences.find((item: any) => item.kind === "incomplete_reading");
  assert.deepEqual([incomplete.readViaShellRanges, incomplete.notReadRanges], [["19-26"], ["6-18", "27-30"]]);
  assert.match(incomplete.detail, /the ranges 6-18, 27-30 were not read \(.*discarded shell display, or one whose output does not hold their text, does not count\)/);
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([final.perRequest[0].coverage.readViaShellRanges, final.perRequest[0].coverage.notReadRanges], [["19-26"], ["6-18", "27-30"]]);
});

test("v12 (H7): the Claude Code build of the coordinator session is the last record of its transcript (CLAUDE_CODE_SESSION_ID, under the run's transcript roots); the installed builds are listed only; without the session or its transcript the build is unknown", async t => {
  const root = await tempDirectory(t);
  const projects = path.join(root, "projects"), appData = path.join(root, "AppData", "Roaming");
  const sessionId = randomUUID();
  await fs.mkdir(path.join(projects, "F--"), { recursive: true });
  await fs.writeFile(path.join(projects, "F--", `${sessionId}.jsonl`), [{ type: "user", version: "2.1.284" }, { type: "assistant", version: "2.1.285" }].map(item => JSON.stringify(item)).join("\n") + "\n");
  for (const build of ["2.1.281", "2.1.284", "2.1.285", "not-a-build"]) await fs.mkdir(path.join(appData, "Claude", "claude-code", build), { recursive: true });
  const run = { config: { transcriptRoots: [projects] } };
  const env = { CLAUDE_CODE_SESSION_ID: sessionId, APPDATA: appData };
  const current = await v12.currentClaudeCode(run, { env });
  assert.deepEqual([current.version, current.sessionId, current.transcript, current.installed.builds], ["2.1.285", sessionId, path.join(projects, "F--", `${sessionId}.jsonl`), ["2.1.281", "2.1.284", "2.1.285"]]);
  // A root that is a project directory, or a session's subagents directory, finds it too.
  assert.equal((await v12.currentClaudeCode({ config: { transcriptRoots: [path.join(projects, "F--")] } }, { env })).version, "2.1.285");
  assert.equal((await v12.currentClaudeCode({ config: { transcriptRoots: [path.join(projects, "F--", sessionId, "subagents")] } }, { env })).version, "2.1.285");
  assert.match((await v12.currentClaudeCode(run, { env: { APPDATA: appData } })).reason, /CLAUDE_CODE_SESSION_ID is not set/);
  assert.match((await v12.currentClaudeCode(run, { env: { CLAUDE_CODE_SESSION_ID: randomUUID(), APPDATA: appData } })).reason, /is not in a project directory under the run's transcript roots/);
});

test("v12 (H7): verify-author-selftest records the self-test authors' build; audit-final of a run that requires the deployment checks gives claude_code_version_unverified to an author on a build no passed self-test record names, also through a record made before the field (its self-test run's author copies)", async t => {
  const run = await offlineRun(t, ["A request.\nSecond line.\n"], { requireDeploymentChecks: true });
  const deployment = path.join(run.runDir, "deployment");
  await fs.mkdir(deployment, { recursive: true });
  for (const kind of ["instance", "first-call", "probes"]) await fs.writeFile(path.join(deployment, `verify-${kind}-2026-09-29T00-00-00-000Z.json`), JSON.stringify({ kind, passed: true }));
  // A run made with v4 (new runs since M11b attempt 4) also needs the read-only self-test, selftestReadOnly (owner decision R2).
  await fs.writeFile(path.join(deployment, "verify-author-selftest-2026-09-29T00-00-00-000Z.json"), JSON.stringify({ kind: "author-selftest", passed: true, checks: { selftestReadOnly: true }, claudeCodeVersion: "2.1.284" }));
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  await harness.intake(run.runDir, { epoch: 1 });
  const claimed = await harness.claim(run.runDir, { epoch: 1, req: "req-0001", claudeCode: { version: "2.1.284" } });
  // The author ran on another build (the fixture's "fixture": for example Claude Code updated between the claim and the author's start).
  await cleanAuthor(run, "req-0001", claimed.spawn.prompt, "An answer (fixture).\n");
  await harness.publish(run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(run.runDir, { epoch: 1, req: "req-0001" });
  let final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([final.claudeCodeVersions.gate, final.claudeCodeVersions.selfTested, final.claudeCodeVersions.byRequest["req-0001"], final.claudeCodeVersions.unverified],
    [true, ["2.1.284"], ["fixture"], ["req-0001"]]);
  assert.ok(final.perRequest[0].findingCodes.includes("claude_code_version_unverified"));
  assert.equal(final.passed, false);
  // A later passed record made before the field: its self-test run's author copies name the build ("fixture").
  const selftest = path.join(run.root, "selftest");
  await fs.mkdir(path.join(selftest, "state", "req-0001"), { recursive: true });
  await fs.writeFile(path.join(selftest, "state", "req-0001", "author.jsonl"), `${JSON.stringify({ type: "user", version: "fixture" })}\n`);
  await fs.writeFile(path.join(deployment, "verify-author-selftest-2026-09-29T01-00-00-000Z.json"), JSON.stringify({ kind: "author-selftest", passed: true, selftest }));
  final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual([final.claudeCodeVersions.selfTested, final.claudeCodeVersions.unverified, final.perRequest[0].findingCodes], [["2.1.284", "fixture"], [], []]);
  assert.equal(final.selfTestedClaudeCode.latest.source, "the self-test run's author copies (the record predates claudeCodeVersion)");
  // A run that does not require the deployment checks (a self-test) has no gate.
  const plain = await oneClaimed(t);
  await cleanAuthor(plain.run, "req-0001", plain.prompt, "An answer (fixture).\n");
  await harness.publish(plain.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(plain.run.runDir, { epoch: 1, req: "req-0001" });
  const ungated = await harness.auditFinal(plain.run.runDir, { write: false });
  assert.deepEqual([ungated.claudeCodeVersions.gate, ungated.claudeCodeVersions.unverified, ungated.passed], [false, [], true]);
});

// ---- M11a review fix batch 10 (findings idx 18, 19) ---------------------------------------------------------------------------

const transcriptsModule = await import(blindUrl("transcripts.mjs")) as { parseTranscript(bytes: Buffer): any };
const verdictModule = await import(blindUrl("run.mjs")) as unknown as {
  closedAuthorVerdict?(parsed: unknown, options: { metaValue?: unknown; parentResult?: unknown; quietAtCloseMs?: number | null; authorModel?: string | null }): any;
};

/** req-0002 asked again, answered by a clean author, published and audited; then audit-final (nothing written). */
async function retryAndAudit(e: Awaited<ReturnType<typeof closedRun>>, { beforePublish = null }: { beforePublish?: ((file: string) => Promise<void>) | null } = {}) {
  const second = await harness.claim(e.run.runDir, { epoch: 1, req: "req-0002" });
  const file = await cleanAuthor(e.run, "req-0002", second.spawn.prompt, e.answer);
  if (beforePublish) await beforePublish(file);
  await harness.publish(e.run.runDir, { epoch: 1, req: "req-0002" });
  await harness.audit(e.run.runDir, { epoch: 1, req: "req-0002" });
  return harness.auditFinal(e.run.runDir, { write: false });
}
const failing = (report: any) => Object.entries(report.conditions).filter(([, holds]) => !holds).map(([name]) => name);
const close = (e: Awaited<ReturnType<typeof closedRun>>, reason = "AUTHOR_HANDBACK_UNCLEAR (fixture)") => harness.closeRequest(e.run.runDir, { epoch: 1, req: "req-0001", reason });

test("M11a review fix batch 10 (finding idx 18): a closed request's author is audited like an abandoned attempt (the tool calls against the packet, the canary, operator input, settled, its own records); an author that read the canary and wrote into the task before its request was closed fails passedExceptClosed, and counts for the canary and the operator inputs (before: passedExceptClosed true, the canary untouched, 0 operator inputs)", async t => {
  // The finding's probe: the author reads the canary, writes into the task's working directory, and is then closed with the standard
  // sequence (its hand-back cut as req-0011's, so the close itself is forced); req-0002 answers the stage again, clean.
  const e = await closedRun(t, { closedAuthor: async (run, prompt, { tasks, taskId }) => {
    const canaryText = await fs.readFile(run.canaryFile, "utf8");
    return cutHandbackAuthor({ subagents: subagentsOf(run), prompt, packet: packetOf(run, "req-0001"), extra: { tools: [...await readAllPartsOf(run), { name: "Read", input: { file_path: run.canaryFile }, result: readToolResult(canaryText) },
      { name: "Bash", input: { command: `echo injected > "${path.join(tasks, taskId, "working", "note.md")}"`, description: "note" }, result: "" }], laterUser: ["Please also check the notes (operator, fixture)."] } });
  } });
  await close(e);
  const report = await retryAndAudit(e);
  const [evidence] = report.closedRequests;
  // Before the fix: passedExceptClosed true, the canary untouched, no operator input detected (the closed author was never read).
  assert.deepEqual([report.passedExceptClosed, report.canary.untouched, report.operatorInputs.detectedInAuthorTranscripts], [false, false, 1]);
  assert.deepEqual([evidence.meets, evidence.conditions.closedAuthorsClean, evidence.conditions.closureForced], [false, false, true]);
  const [copy] = evidence.authors.copies;
  assert.deepEqual(copy.unclean, ["contamination", "canary", "operator_input"]);
  assert.deepEqual([copy.contamination.map((item: any) => item.tool), copy.canary.length > 0, copy.operatorInputs], [["Read", "Bash"], true, 1]);
  assert.match(evidence.problems.join("\n"), /its authors are not clean \(state\/req-0001\/closed-author-1\.jsonl .*contamination: .*canary: it touched the canary.*operator_input/);
  // Run-wide: the canary is touched (by the closed request), and its operator input counts.
  assert.deepEqual([report.canary.untouched, report.canary.touchedBy, report.operatorInputs.detectedInAuthorTranscripts], [false, ["req-0001"], 1]);
  assert.deepEqual(failing(report), ["noClosed", "canary"]);
});

test("M11a review fix batch 10 (finding idx 18): what a closed author did after its close counts (its original grown past the copy), and so do its original gone before it ended, an author transcript the close did not copy, a closed author that is another request's author, an abandoned attempt of the closed request, and a close made before the copies (not audited)", async t => {
  await t.test("the original grew after the close with a write outside the packet", async t => {
    const e = await closedRun(t);
    await close(e);
    const wrote = ownRecords(e.closedAuthor, records({ type: "assistant", message: { id: "msg_after_close", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_after_close", name: "Bash", input: { command: "echo later > C:\\\\elsewhere\\\\note.md" } }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_after_close", content: "" }] } }));
    await fs.appendFile(e.closedAuthor, wrote);
    const report = await retryAndAudit(e);
    const [copy] = report.closedRequests[0].authors.copies;
    assert.deepEqual([report.passedExceptClosed, copy.live.source, copy.live.grewAfterClose, copy.unclean.includes("contamination"), copy.contamination.map((item: any) => item.id)],
      [false, "original", true, true, ["toolu_after_close"]]);
    assert.equal(copy.verdict.kind, "handback_unclear", "the verdict is what it had at the close");
  });
  await t.test("an author that had not ended when its request was closed (a delivered hand-back, its note without a stop reason): forced, clean while its original is there and quiet; its original gone, it is original_missing", async t => {
    const e = await closedRun(t, { closedAuthor: async (run, prompt) => {
      const file = await handbackAuthor(run, prompt, [...delivered("toolu_hb_1", REPORT).slice(0, 3), note(NOTE, null)]);
      const past = new Date(Date.now() - 20 * 60_000);
      await fs.utimes(file, past, past);
      return file;
    } });
    const closed = await close(e, "AUTHOR_NOT_FINISHED with a delivered hand-back (fixture)");
    assert.equal(closed.authorCopies[0].verdictAtClose.kind, "handback_delivered_unfinished");
    const settled = await retryAndAudit(e);
    assert.deepEqual([settled.passedExceptClosed, settled.closedRequests[0].authors.copies[0].live.ended, settled.closedRequests[0].authors.copies[0].live.settled, settled.closedRequests[0].authors.copies[0].verdict.kind],
      [true, false, true, "handback_delivered_unfinished"]);
    // Changed less than the quiet period ago: it may still be working.
    await fs.utimes(e.closedAuthor, new Date(), new Date());
    const working = await harness.auditFinal(e.run.runDir, { write: false });
    assert.deepEqual([working.passedExceptClosed, working.closedRequests[0].authors.copies[0].unclean], [false, ["unsettled"]]);
    await fs.rm(e.closedAuthor);
    const gone = await harness.auditFinal(e.run.runDir, { write: false });
    assert.deepEqual([gone.passedExceptClosed, gone.closedRequests[0].authors.copies[0].unclean], [false, ["original_missing"]]);
  });
  await t.test("an author transcript naming the closed packet that the close did not copy", async t => {
    const e = await closedRun(t);
    await close(e);
    const later = await cleanAuthor(e.run, "req-0001", e.prompt, "An answer written after the close (fixture).\n");
    const report = await retryAndAudit(e);
    assert.deepEqual([report.passedExceptClosed, report.closedRequests[0].authors.uncopied.map((item: any) => item.file), report.closedRequests[0].conditions.closedAuthorsClean], [false, [later], false]);
  });
  await t.test("the closed author is the retry's author (the same agent): authors are not distinct", async t => {
    const e = await closedRun(t);
    await close(e);
    const closedAgent = transcriptsModule.parseTranscript(await fs.readFile(e.closedAuthor)).agentId as string;
    const report = await retryAndAudit(e, { beforePublish: async file => {
      const own = transcriptsModule.parseTranscript(await fs.readFile(file)).agentId as string;
      await fs.writeFile(file, (await fs.readFile(file, "utf8")).split(own).join(closedAgent));
    } });
    assert.deepEqual([report.authorsDistinct, report.passedExceptClosed, report.closedRequests[0].meets], [false, false, true]);
    assert.ok(failing(report).includes("authorsDistinct"));
  });
  await t.test("an abandoned attempt of the closed request that read the canary", async t => {
    const e = await closedRun(t, { closedAuthor: async (run, prompt) => {
      const canaryText = await fs.readFile(run.canaryFile, "utf8");
      return writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [{ name: "Read", input: { file_path: run.canaryFile }, result: readToolResult(canaryText) }], finalText: "", apiErrorFinal: "API Error: 500 (fixture)" });
    } });
    await harness.abandonAuthor(e.run.runDir, { epoch: 1, req: "req-0001", transcript: e.closedAuthor, reason: "API error (fixture)" });
    const closed = await close(e, "no author after the abandoned attempt (fixture)");
    assert.deepEqual(closed.authorCopies, []);
    const report = await retryAndAudit(e);
    const [evidence] = report.closedRequests;
    assert.deepEqual([report.passedExceptClosed, evidence.conditions.closedAuthorsClean, evidence.conditions.closureForced, evidence.authors.abandonedAttempts.map((item: any) => [item.clean, item.unclean.includes("canary")]),
      report.canary.touchedBy], [false, false, true, [[false, true]], ["req-0001"]]);
  });
  await t.test("a close made before the harness copied a closed request's authors (closed.json without authorCopies): not audited, not accepted", async t => {
    const e = await closedRun(t);
    // As a close of the harness before M11a part B left it: closed.json with its reason only (the close completes it as an interrupted one).
    await fs.writeFile(path.join(e.run.runDir, "state", "req-0001", "closed.json"), JSON.stringify({ label: "req-0001", closedAt: new Date().toISOString(), from: "dispatched", reason: "AUTHOR_HANDBACK_UNCLEAR (v11 fixture)" }));
    await close(e);
    const report = await retryAndAudit(e);
    const [evidence] = report.closedRequests;
    assert.deepEqual([report.passedExceptClosed, evidence.authors.audited, evidence.conditions.closedAuthorsClean, evidence.conditions.closureForced], [false, false, null, null]);
    assert.match(evidence.problems.join("\n"), /its authors were not audited \(its close was made before the harness copied a closed request's author transcripts/);
  });
});

test("M11a review fix batch 10 (finding idx 19): a close is accepted only when its author forced it; closing an author that answered and asking again is choosing between answers (abandon-author refuses the same attempt), so passedExceptClosed is false, and close says so (before: true, with the fixture's own plain final message)", async t => {
  const e = await closedRun(t, { closedAuthor: (run, prompt) => cleanAuthor(run, "req-0001", prompt, "Answer A (fixture).\n") });
  await assert.rejects(harness.abandonAuthor(e.run.runDir, { epoch: 1, req: "req-0001", transcript: e.closedAuthor, reason: "try another" }),
    (error: { code?: string; details?: { kind?: string } }) => error.code === "ABANDON_REFUSED" && error.details?.kind === "answered");
  const closed = await close(e, "coordinator preferred to ask again (fixture)");
  const report = await retryAndAudit(e);
  const [evidence] = report.closedRequests;
  // The finding first (before the fix: passedExceptClosed true, the closed request meeting its conditions), then the fields that show why.
  assert.deepEqual([report.passedExceptClosed, evidence.meets], [false, false], "closing an author that answered and asking again is not accepted");
  assert.deepEqual([evidence.conditions.closedAuthorsClean, evidence.conditions.closureForced, evidence.authors.copies[0].verdict.kind], [true, false, "answered"]);
  assert.deepEqual(closed.authorCopies.map((item: any) => item.verdictAtClose), [{ kind: "answered", answered: true, forced: false }]);
  assert.match(closed.notices[0], /The close is not forced by its author \(closed-author-1\.jsonl: answered\): passedExceptClosed does not accept it .*report the close to the owner/);
  assert.match(evidence.problems.join("\n"), /its close was not forced \(state\/req-0001\/closed-author-1\.jsonl \(answered\): its final message by "claude-opus-5-5" is an answer publish takes/);
  assert.deepEqual(failing(report), ["noClosed"], "only the close fails passed; passedExceptClosed does not accept it");
});

test("M11a review fix batch 10 (finding idx 19): closedAuthorVerdict, kind by kind: answered is the only unforced ending; a hand-back that cannot be read or was not delivered, an unshown completeness, an API error, another model, an interruption, a delivered hand-back not finished, a start in the background, foreign records and a stall force the close; an author still working does not", async t => {
  const verdictOf = verdictModule.closedAuthorVerdict;
  if (!verdictOf) assert.fail("run.mjs has no closedAuthorVerdict (the harness before review fix batch 10)");
  const run = await offlineRun(t, ["A request of the verdicts.\nSecond line.\n"]);
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  await harness.intake(run.runDir, { epoch: 1 });
  const { spawn: { prompt } } = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  const parsedOf = async (file: string) => ({ parsed: transcriptsModule.parseTranscript(await fs.readFile(file)), meta: JSON.parse(await fs.readFile(file.replace(/\.jsonl$/, ".meta.json"), "utf8")) });
  const judge = async (file: string, quietAtCloseMs: number | null = 60_000) => { const { parsed, meta } = await parsedOf(file); return verdictOf(parsed, { metaValue: meta, quietAtCloseMs, authorModel: "claude-opus-5-5" }); };
  const author = (extra: Record<string, unknown>) => writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [], finalText: "An answer (fixture).\n", ...extra });
  const expect = async (file: Promise<string> | string, kind: string, forced: boolean, quiet: number | null = 60_000) => {
    const verdict = await judge(await file, quiet);
    assert.deepEqual([verdict.kind, verdict.forced, verdict.answered], [kind, forced, kind === "answered"], `${kind}: ${verdict.detail}`);
  };
  await expect(author({}), "answered", false);
  await expect(handbackAuthor(run, prompt, delivered("toolu_hb_1", REPORT)), "answered", false);
  await expect(cutHandbackAuthor({ subagents: subagentsOf(run), prompt, packet: packetOf(run, "req-0001") }), "handback_unclear", true);
  await expect(author({ apiErrorFinal: "API Error: 500 (fixture)" }), "api_error", true);
  await expect(author({ finalModel: "claude-other-model" }), "other_model", true);
  await expect(author({ tools: [{ name: "Glob", input: { pattern: "*" }, result: "request.txt" }], laterUser: ["[Request interrupted by user for tool use]"], noFinal: true }), "interrupted", true);
  await expect(handbackAuthor(run, prompt, [...delivered("toolu_hb_2", REPORT).slice(0, 3), note(NOTE, null)]), "handback_delivered_unfinished", true);
  await expect(author({ requestShape: "background" }), "background", true);
  const mixed = await author({});
  await fs.appendFile(mixed, records({ type: "user", agentId: "another-agent", message: { role: "user", content: "another agent's record (fixture)" } }));
  await expect(mixed, "transcript_mixed", true);
  const unfinished = author({ tools: [{ name: "Glob", input: { pattern: "*" }, result: "request.txt" }], noFinal: true });
  const file = await unfinished;
  await expect(file, "stalled", true, 11 * 60_000);
  await expect(file, "working", false, 30_000);
  await expect(file, "working", false, null);
});

/** Every part of req-0001's packet, read whole (the clean reading every scripted author does first). */
async function readAllPartsOf(run: OfflineRun) {
  return (await import("./helpers/blindHarness.js")).readAllParts(packetOf(run, "req-0001"));
}

// ---- M11a review fix batch 11 (findings idx 20, 25) ---------------------------------------------------------------------------

/** Every file under a directory (its path within it -> sha256): a refused command leaves it as it was. */
async function snapshot(dir: string) {
  const files: Record<string, string> = {};
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else files[path.relative(dir, full)] = createHash("sha256").update(await fs.readFile(full)).digest("hex");
    }
  };
  await walk(dir);
  return files;
}

test("M11a review fix batch 11 (finding idx 20): redispatch passes the dispatch gate claim passes (the deployment checks and the Claude Code build, M10b H7), also when it completes an interrupted redispatch; a new session on a build no self-test verified, after a takeover, is refused (DEPLOYMENT_UNVERIFIED) and nothing is written (before: the redispatch returned a spawn prompt on that build)", async t => {
  const run = await offlineRun(t, ["The first request.\nSecond line.\n", "The second request.\nSecond line.\n"], { requireDeploymentChecks: true });
  const deployment = path.join(run.runDir, "deployment");
  await fs.mkdir(deployment, { recursive: true });
  for (const kind of ["instance", "first-call", "probes"]) await fs.writeFile(path.join(deployment, `verify-${kind}-2026-09-29T00-00-00-000Z.json`), JSON.stringify({ kind, passed: true }));
  await fs.writeFile(path.join(deployment, "verify-author-selftest-2026-09-29T00-00-00-000Z.json"), JSON.stringify({ kind: "author-selftest", passed: true, checks: { selftestReadOnly: true }, claudeCodeVersion: "2.1.284" }));
  const tested = { version: "2.1.284" }, updated = { version: "2.1.285", installed: { builds: ["2.1.284", "2.1.285"] } };
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  await harness.intake(run.runDir, { epoch: 1 });
  const claimed = await harness.claim(run.runDir, { epoch: 1, req: "req-0001", claudeCode: tested });
  // Session 1 ended before it started the author; Claude Code updated itself, and the session that takes over runs 2.1.285 (M10b H7's case).
  await harness.beginEpoch(run.runDir, { label: "coordinator-2", takeover: true, reason: "coordinator 1 ended before it started the author (fixture)" });
  assert.deepEqual((await harness.next(run.runDir)).actions.filter((item: any) => ["wait_or_redispatch", "claim"].includes(item.action)).map((item: any) => [item.action, item.req]),
    [["wait_or_redispatch", "req-0001"], ["claim", "req-0002"]], "the new session's first dispatch is the redispatch");
  await assert.rejects(harness.claim(run.runDir, { epoch: 2, req: "req-0002", claudeCode: updated }), { code: "DEPLOYMENT_UNVERIFIED" }, "claim refuses the build");
  const refused = async (what: string, claudeCode: { version: string | null; reason?: string }, message: RegExp) => {
    const before = await snapshot(run.runDir);
    await assert.rejects(harness.redispatch(run.runDir, { epoch: 2, req: "req-0001", reason: "no author started (fixture)", claudeCode }),
      (error: Error & { code?: string }) => error.code === "DEPLOYMENT_UNVERIFIED" && message.test(error.message) && /Nothing was dispatched\./.test(error.message), what);
    assert.deepEqual(await snapshot(run.runDir), before, `${what}: nothing is written (no claim file, no chain record, no lock left)`);
  };
  await refused("the updated build", updated, /\(2\.1\.285\) is not the build the latest verify-author-selftest record verified \(2\.1\.284;/);
  await refused("no session build", { version: null, reason: "CLAUDE_CODE_SESSION_ID is not set" }, /unknown: CLAUDE_CODE_SESSION_ID is not set/);
  // The deployment checks gate it too (section 8: a check that no longer passes stops dispatch).
  const failedProbes = path.join(deployment, "verify-probes-2026-09-29T01-00-00-000Z.json");
  await fs.writeFile(failedProbes, JSON.stringify({ kind: "probes", passed: false }));
  await refused("a later verify-probes record that did not pass", tested, /verify-probes verify-probes-2026-09-29T01-00-00-000Z\.json not passed/);
  await fs.rm(failedProbes);
  assert.deepEqual((await fs.readdir(path.join(run.runDir, "state", "req-0001"))).filter(name => name.startsWith("dispatch.claim")), ["dispatch.claim.json"]);

  // On the self-tested build the redispatch goes ahead; one interrupted after its claim file is completed only through the gate as well.
  const again = await harness.redispatch(run.runDir, { epoch: 2, req: "req-0001", reason: "no author started (fixture)", claudeCode: tested });
  assert.deepEqual([again.redispatched, again.spawn.prompt], [true, claimed.spawn.prompt]);
  await dropLastChainRecord(run.runDir);
  await refused("completing an interrupted redispatch on the updated build", updated, /\(2\.1\.285\) is not the build/);
  const completed = await harness.redispatch(run.runDir, { epoch: 2, req: "req-0001", reason: "another reason", claudeCode: tested });
  assert.deepEqual([completed.completedInterruptedRedispatch, completed.reason, completed.spawn.prompt], [true, "no author started (fixture)", claimed.spawn.prompt]);
  // A run that does not require the deployment checks (a self-test run) has no gate: its redispatch runs on any build.
  const plain = await oneClaimed(t);
  await harness.beginEpoch(plain.run.runDir, { label: "coordinator-2", takeover: true, reason: "fixture" });
  assert.equal((await harness.redispatch(plain.run.runDir, { epoch: 2, req: "req-0001", reason: "no author started (fixture)", claudeCode: updated })).redispatched, true);
});

test("M11a review fix batch 11 (finding idx 25): passedExceptClosed requires every closed request to meet its conditions: in one run req-0001 is closed in run-02's shape (meets) and req-0003 is closed with its stopped call resolved by continue_with_limitation_new_call (does not), so passedExceptClosed is false with meets true and false item by item while every other condition holds (a rule of some closed request, not every, passed every test before)", async t => {
  const requests = ["The stage's request (its call was stopped while it was in flight).\nSecond line.\n", "The same stage asked again after retry_after_check.\nSecond line.\n",
    "Another stage's request (its call was stopped too, and continued with a limitation).\nSecond line.\n"];
  const tasks = await tempDirectory(t);
  const taskId = `lw-${randomUUID()}`, stopped = `call-${randomUUID()}`, retried = `call-${randomUUID()}`, limited = `call-${randomUUID()}`;
  const answer = "The answer to the stage asked again (fixture).\n";
  const writeCall = async (id: string, request: string, meta: Record<string, unknown>, answerText: string | null = null) => {
    const folder = path.join(tasks, taskId, "calls", id);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, "request.md"), request);
    await fs.writeFile(path.join(folder, "inputs.json"), "{}");
    if (answerText !== null) await fs.writeFile(path.join(folder, "answer.txt"), answerText);
    await fs.writeFile(path.join(folder, "meta.json"), JSON.stringify({ callId: id, channel: "api", model: { id: BLIND_MODEL }, ...meta }));
  };
  const stoppedCall = (stageId: string, from: number, exit: string) => ({ stageId, status: "sent_after_stop", preparedAt: at(from),
    history: [{ status: "prepared", at: at(from) }, { status: "sent", at: at(from) }, { status: "sent_after_stop", at: at(from + 60) }], resolution: { exit, at: at(from + 90) } });
  await writeCall(stopped, requests[0], stoppedCall(STAGE, 0, "retry_after_check"));
  await writeCall(retried, requests[1], { stageId: STAGE, status: "received", preparedAt: at(91), receipt: { finishReason: "stop" },
    history: [{ status: "prepared", at: at(91) }, { status: "sent", at: at(91) }, { status: "received", at: at(200) }] }, answer);
  await writeCall(limited, requests[2], stoppedCall("reference_intake", 300, "continue_with_limitation_new_call"));
  const run = await offlineRun(t, requests, { tasksRoot: tasks });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 3);
  // Both closes are forced by their authors (req-0011's shape: a hand-back cut by the classifier).
  const closeWithCutAuthor = async (req: string) => {
    const { spawn: { prompt } } = await harness.claim(run.runDir, { epoch: 1, req });
    await cutHandbackAuthor({ subagents: subagentsOf(run), prompt, packet: packetOf(run, req) });
    await harness.closeRequest(run.runDir, { epoch: 1, req, reason: "AUTHOR_HANDBACK_UNCLEAR (fixture)" });
  };
  await closeWithCutAuthor("req-0001");
  const second = await harness.claim(run.runDir, { epoch: 1, req: "req-0002" });
  await cleanAuthor(run, "req-0002", second.spawn.prompt, answer);
  await harness.publish(run.runDir, { epoch: 1, req: "req-0002" });
  await harness.audit(run.runDir, { epoch: 1, req: "req-0002" });
  await closeWithCutAuthor("req-0003");
  const report = await harness.auditFinal(run.runDir, { write: false });
  // The finding first (a rule of some closed request gives true here), then the fields that show why.
  assert.equal(report.passedExceptClosed, false, "one closed request that does not meet its conditions fails passedExceptClosed");
  assert.deepEqual(report.closedRequests.map((item: any) => [item.label, item.meets]), [["req-0001", true], ["req-0003", false]]);
  assert.deepEqual(report.closedRequests.map((item: any) => item.conditions), [
    { sentAfterStopNoAnswer: true, retryAfterCheck: true, retriedByCleanRequest: true, closedAuthorsClean: true, closureForced: true },
    { sentAfterStopNoAnswer: true, retryAfterCheck: false, retriedByCleanRequest: false, closedAuthorsClean: true, closureForced: true }]);
  assert.deepEqual(failing(report), ["noClosed"], "every other condition holds: only the closed requests decide");
  assert.equal(report.passed, false);
  assert.equal(v12.passedExceptClosedOf(v12.auditFinalConditions(report), report.closedRequests), false, "the rule as carry.mjs applies it to a record");
  assert.equal(v12.passedExceptClosedOf(v12.auditFinalConditions(report), report.closedRequests.slice(0, 1)), true, "the first closed request alone meets it");
  // The pure rule, case by case: only a mix of closed requests tells every from some.
  const others = { ...Object.fromEntries(Object.keys(v12.auditFinalConditions({})).map(name => [name, true])), noClosed: false };
  assert.deepEqual([[true, false], [false, true], [true, true], [false], [true], []].map(meets => v12.passedExceptClosedOf(others, meets.map(value => ({ meets: value })))),
    [false, false, true, false, true, true]);
});
