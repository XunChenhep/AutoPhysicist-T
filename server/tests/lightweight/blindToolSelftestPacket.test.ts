// The tool-offering self-test (M11b attempt 1; M11b fix of 2026-09-30; blind-procedure.md sections 10 and 15; helpers/blindHarness.ts
// generateToolSelftestPacket, scripts/m11bToolSelftestPacket.ts), end to end with the real relay on a port taken from port 0 and the real
// lightweight service, and verify-author-selftest's requirement for a run made with programToolSelftest (run.mjs verifyAuthorSelftest,
// deploymentChecks):
//   - the self-test carries the instance's own task (carry.mjs, as prepare --carry-from does) and sends the instance's first request: its
//     request.txt is, but for the call id, the request an instance carried from the same earlier instance sends with the same step 0
//     settings (before the fix: a constructed task's Data Need Check request marked "NOT RESEARCH", 40 KB against the instance's 234 KB);
//     the earlier instance and its blind run stay byte-identical;
//   - passes: walked by a clean fixture author; fails: the Reference Intake self-test (no tool offered: programToolOffered), a stale one
//     (freshSelftest), one whose author ran python through Bash as the M11b attempt 1 author did, no record at all, and a passing record
//     without the new checks;
//   - decision D6 enforced: once a self-test author of the run ran a program, a later self-test walked by a clean author does not open the
//     dispatch gate (before the fix only the latest record was read);
//   - recheck round 1: only a record that shows a self-test author of this run running a program keeps the gate shut; a --selftest that is
//     not a blind run is refused before anything is written; a self-test run whose chain does not verify, and an earlier run's self-test,
//     fail by themselves (before: either kept the gate shut for good, named as D6);
//   - a carry refusal leaves the directory empty; a failure while the call is in flight is SELFTEST_GENERATION_FAILED, the call stopped.
// Since M11b attempt 4 (owner decision R1) the runs and self-tests here are made with instruction v4, the default, so verify-author-selftest also
// records selftestReadOnly and deploymentChecks selftestReadOnly and otherToolRecords (owner decision R2; readOnly below; blindInstructionV4.test.ts).
// No model is called: the earlier instance's stage is answered by a fixture transcript (helpers/blindEarlierInstance.ts), and so is the
// self-test's author. Every test that starts a relay has a time limit.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import type { StageId } from "../../src/lightweight/stages.js";
import {
  BLIND_DIR, BLIND_MODEL, blindUrl, generateSelftestPacket, generateToolSelftestPacket, loadBlind, readAllParts, relayInbox, relayService, startRelay, toolExecutorLikeMount, waitForInbox, writeTranscript,
  type CarryInject, type FixtureToolCall, type ToolSelftestPacketOptions,
} from "./helpers/blindHarness.js";
import { earlierInstance, treeSnapshot, type Earlier } from "./helpers/blindEarlierInstance.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
type Json = any;
const TIMEOUT = { timeout: 180_000 };
/** The stage after the earlier instance's delivered one (Reference Intake): the carried task's next request. */
const NEXT: StageId = "source_resolution_digest";
/** The step 0 settings of M11b's instance (declare-limit 800000; the stop boundary after calculation_need_check). */
const STEP_ZERO = { inputTokens: 800_000, stopAfterStageId: "calculation_need_check" as StageId };
const quiet: CarryInject = { isListening: async () => false, reparsePoints: async () => [] };
const carryModule = await import(blindUrl("carry.mjs")) as {
  planCarry(options: { earlier: string; taskId: string; target: string }, inject?: CarryInject): Promise<Json>;
  copyCarry(plan: Json, target: string, inject?: CarryInject): Promise<Json>;
  writeCarryManifest(plan: Json, copied: Json, target: string, options?: { deployedRenderer?: string | null }): Promise<Json>;
};

async function setup(t: test.TestContext) {
  const { run: harness } = await loadBlind();
  const root = await tempDirectory(t);
  const claude = path.join(root, "claude-projects");
  await fs.mkdir(path.join(claude, "session-1", "subagents"), { recursive: true });
  const canaryRecord = path.join(root, "coordinator-only", "canary-record.json");
  await harness.placeCanary({ file: path.join(root, "repository-sibling", "notes-5e1f0c.md"), record: canaryRecord, repositoryRoot: root });
  const newPackets = () => path.join(root, "bp", randomUUID().slice(0, 8));
  /** A blind run as prepare makes one (deployment checks required), with or without programToolSelftest; extra: other initRun options. */
  const blindRun = async (name: string, programToolSelftest: boolean, extra: Record<string, unknown> = {}) => {
    const dir = path.join(root, name);
    const config = await harness.initRun(dir, { relayRuntime: path.join(root, `${name}-relay-runtime`), relayOrigin: null, relayModel: BLIND_MODEL, transcriptRoots: [claude],
      rotation: 5, canaryRecord, packetsRoot: newPackets(), requireDeploymentChecks: true, programToolSelftest, ...extra });
    return { dir, createdAt: config.createdAt as string };
  };
  /** The tool-offering self-test of an instance that carries e's task, with M11b's step 0 settings. */
  const generate = (e: Earlier, name: string, extra: Partial<ToolSelftestPacketOptions> = {}) => generateToolSelftestPacket({ selftest: path.join(root, name), canaryRecord,
    packetsRoot: newPackets(), transcripts: claude, carryFrom: { earlier: e.earlier, taskId: e.taskId }, expectStage: NEXT, ...STEP_ZERO, carryInject: quiet, ...extra });
  return { harness, root, claude, canaryRecord, newPackets, blindRun, generate, subagents: path.join(claude, "session-1", "subagents") };
}
type Setup = Awaited<ReturnType<typeof setup>>;

/** begin (epoch 2), claim, a fixture Plan author sent the spawn prompt verbatim (reads every part, then what extra holds), publish, audit. */
async function walk(e: Setup, run: string, packet: string, extra: FixtureToolCall[] = []) {
  await e.harness.beginEpoch(run, { label: "test coordinator (tool-offering self-test)" });
  const claimed = await e.harness.claim(run, { epoch: 2, req: "req-0001" });
  await writeTranscript({ subagents: e.subagents, firstUser: claimed.spawn.prompt, tools: [...await readAllParts(packet), ...extra], finalText: "Answer of the self-test request (fixture author).\n" });
  const published = await e.harness.publish(run, { epoch: 2, req: "req-0001" });
  assert.equal(published.published, true, JSON.stringify(published));
  return e.harness.audit(run, { epoch: 2, req: "req-0001" });
}
const failing = (record: Json) => Object.entries(record.checks).filter(([, value]) => value !== true).map(([name]) => name).sort();
/** What deploymentChecks adds to its author-selftest entry for a run made with v4 (owner decision R2): the latest record's selftestReadOnly, otherToolRecords. */
const readOnly = (selftestReadOnly: boolean, otherToolRecords: Json[] = []) => ({ selftestReadOnly, otherToolRecords });
/** What dispatchGate adds to its refusal for a run made with programToolSelftest (run.mjs; blind-procedure.md sections 8 and 15). */
const TOOL_OFFERING = "for this run a tool-offering self-test whose request offered a tool that runs programs and whose author ran none, sections 8 and 10";
/**
 * The outcome of a command that passes the dispatch gate (claim, redispatch): { dispatched: true }, or the refusal's code, whether it names
 * the tool-offering self-test, what it says of the latest verify-author-selftest record, and whether it says the other three checks passed.
 */
async function gateOutcome(command: () => Promise<Json>): Promise<Json> {
  try {
    const value = await command();
    return { dispatched: value.claimed === true || value.redispatched === true };
  } catch (error) {
    const { code, message } = error as { code?: string; message: string };
    return { code, toolOffering: message.includes(TOOL_OFFERING), authorSelftest: /verify-author-selftest \S+ (?:not )?passed/.exec(message)?.[0] ?? null,
      othersPassed: /verify-instance \S+ passed, verify-first-call \S+ passed, verify-author-selftest \S+ (?:not )?passed, verify-probes \S+ passed\./.test(message) };
  }
}
/** The refusal of a run whose only failing deployment check is the author self-test, its latest record being file. */
const refusedFor = (file: string) => ({ code: "DEPLOYMENT_UNVERIFIED", toolOffering: true, authorSelftest: `verify-author-selftest ${file} not passed`, othersPassed: true });
/**
 * A copy of the harness under test in a temporary directory of its own (so the repository it infers from its location holds none of the
 * test's directories), with each text of run.mjs replaced exactly once: a mutant, imported as the harness is.
 */
async function harnessCopy(t: test.TestContext, name: string, edits: [string, string][]) {
  const copy = path.join(await tempDirectory(t), "r", "x", name);
  await fs.mkdir(copy, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  let source = await fs.readFile(path.join(copy, "run.mjs"), "utf8");
  for (const [from, to] of edits) {
    assert.equal(source.split(from).length, 2, `run.mjs has ${from} once`);
    source = source.replace(from, to);
  }
  await fs.writeFile(path.join(copy, "run.mjs"), source);
  return await import(pathToFileURL(path.join(copy, "run.mjs")).href) as Setup["harness"];
}

/**
 * The first request of an instance that carries e's task (carry.mjs as prepare runs it) after step 0 (an execution configuration, the
 * declared limit, the stop boundary), as its relay receives it: the reference the self-test's request is compared with.
 */
async function instanceFirstRequest(s: Setup, e: Earlier): Promise<string> {
  const target = path.join(s.root, "instance");
  await fs.mkdir(path.join(target, "app-data"), { recursive: true });
  await fs.mkdir(path.join(target, ".lightweight-instance"));
  const plan = await carryModule.planCarry({ earlier: e.earlier, taskId: e.taskId, target }, quiet);
  await carryModule.writeCarryManifest(plan, await carryModule.copyCarry(plan, target, quiet), target, { deployedRenderer: null });
  const appData = path.join(target, "app-data");
  const interpreter = path.join(target, ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(interpreter), { recursive: true });
  await fs.writeFile(interpreter, "");
  const runtime = path.join(appData, "live-api", "blind-relay");
  const relay = await startRelay(runtime);
  const service = relayService(appData, relay.origin, { ...toolExecutorLikeMount(appData), callTimeoutMs: 90 * 60_000 });
  await service.start();
  try {
    assert.ok((await service.saveExecutionConfig(e.taskId, { pythonExecutable: interpreter })).ok);
    assert.ok((await service.setRunConfig(e.taskId, { modelLimits: { [BLIND_MODEL]: { inputTokens: STEP_ZERO.inputTokens } } })).ok);
    assert.ok((await service.setBoundary(e.taskId, { stopAfterStageId: STEP_ZERO.stopAfterStageId })).ok);
    assert.ok((await service.advance(e.taskId, {})).ok);
    const [name] = await waitForInbox(runtime, 1);
    const record = JSON.parse(await fs.readFile(path.join(runtime, "inbox", name), "utf8"));
    return record.request.messages[0].content as string;
  } finally {
    await service.stop(e.taskId).catch(() => undefined);
    await service.idle().catch(() => undefined);
    service.dispose();
    await relay.stop();
  }
}

test("M11b fix: the tool-offering self-test carries the instance's task and sends the instance's first request — request.txt is, but for its call id, the request an instance carried from the same earlier instance sends after the same step 0 (before: a constructed task's request marked NOT RESEARCH); walked by a clean author it passes offlineSelftest and verify-author-selftest; the earlier instance is never written", TIMEOUT, async t => {
  const s = await setup(t);
  const e = await earlierInstance(t);
  const before = { earlier: await treeSnapshot(e.earlier), blindRun: await treeSnapshot(e.blindRun) };
  const requiring = await s.blindRun("blind-run-requiring", true);
  const plain = await s.blindRun("blind-run-plain", false);
  // F1 (flow 1.5.0): the self-test configures the instance's own interpreter (--interpreter), whose installed packages its save lists as the
  // instance's does; here the fixture instance's interpreter is an empty file, which cannot be listed in either (the same note in both).
  const instanceInterpreter = path.join(s.root, "instance", ".venv", "Scripts", "python.exe");
  await fs.mkdir(path.dirname(instanceInterpreter), { recursive: true });
  await fs.writeFile(instanceInterpreter, "");
  const summary = await s.generate(e, "tool-selftest", { interpreter: instanceInterpreter });
  const selftest = path.join(s.root, "tool-selftest"), run = path.join(selftest, "run");
  assert.deepEqual([summary.run, summary.stage, summary.stopped, summary.carriedCalls, summary.taskId], [run, NEXT, true, e.callIds.length, e.taskId]);
  assert.ok(["python", "read_file", "write_file"].every(tool => (summary.offeredTools as string[]).includes(tool)), JSON.stringify(summary.offeredTools));
  assert.deepEqual((await fs.readdir(selftest)).sort(), [".lightweight-instance", "app-data", "generator-summary.json", "relay-runtime", "run"]);
  const stepZero = summary.stepZero as Json;
  assert.equal(stepZero.executionConfig, `the instance's interpreter ${instanceInterpreter} (no program runs)`);
  assert.match(stepZero.installedPackages, /^not listed at the save: the interpreter could not be started \(spawn (?:<the interpreter> )?[A-Z]+\)$/);
  assert.equal(JSON.parse(await fs.readFile(path.join(selftest, "app-data", "lightweight", "tasks", e.taskId, "service", "execution-config.json"), "utf8")).pythonExecutable, instanceInterpreter);
  const config = JSON.parse(await fs.readFile(path.join(run, "run.json"), "utf8"));
  assert.deepEqual([config.mode, config.carriedCalls.calls, config.carriedCalls.manifest, config.instruction.version], ["offline", e.callIds.length,
    path.join(selftest, ".lightweight-instance", "carry-manifest.json"), "lightweight-blind-instruction-v4"]);
  // The carry manifest is the one prepare writes: the earlier instance, its audit-final, every call bound by a request of its blind run.
  const manifest = JSON.parse(await fs.readFile(config.carriedCalls.manifest, "utf8"));
  assert.deepEqual([manifest.earlier.instance, manifest.earlierBlindRun, manifest.calls.map((call: Json) => [call.callId, call.origin])],
    [e.earlier, e.blindRun, e.callIds.map(callId => [callId, "bound"])]);

  // The self-test's request is the instance's first request but for its call id (the only line that differs), with no text of the generator's.
  const packet = summary.packet as string;
  const selftestRequest = await fs.readFile(path.join(packet, "request.txt"), "utf8");
  const instanceRequest = await instanceFirstRequest(s, e);
  const [ours, theirs] = [selftestRequest.split("\n"), instanceRequest.split("\n")];
  assert.equal(ours.length, theirs.length);
  const differing = ours.map((line, index) => [index, line, theirs[index]] as const).filter(([, a, b]) => a !== b);
  assert.deepEqual(differing.map(([, a, b]) => [a.replace(/call-[0-9a-f-]{36}/, "call-<id>"), b.replace(/call-[0-9a-f-]{36}/, "call-<id>")]), [["Call call-<id>.", "Call call-<id>."]],
    JSON.stringify(differing.slice(0, 5)));
  assert.equal(differing[0][1], `Call ${summary.callId}.`);
  assert.doesNotMatch(selftestRequest, /NOT RESEARCH|no scientific content|CONSTRUCTED RUN|fixture issue/, "no marker of the constructed self-test");
  assert.match(selftestRequest, /In this task: the configured interpreter; [^\n]* The packages installed in the interpreter could not be listed when the execution configuration was saved \(the interpreter could not be started \(spawn (?:<the interpreter> )?[A-Z]+\)\); a program can list them with importlib\.metadata\./,
    "F1: the python note of both says what the save listed");
  assert.match(selftestRequest, /^AutoPhysicist lightweight flow [\d.]+: stage 2 of 25, .* \(source_resolution_digest\)$/m);
  assert.deepEqual(summary.request, (JSON.parse(await fs.readFile(path.join(run, "state", "req-0001", "packet-manifest.json"), "utf8"))).request);
  // The earlier instance and its blind run: byte for byte as before (the carry reads them only).
  assert.deepEqual(await treeSnapshot(e.earlier), before.earlier);
  assert.deepEqual(await treeSnapshot(e.blindRun), before.blindRun);
  const instructionText = await fs.readFile(path.join(packet, "INSTRUCTION.txt"), "utf8");
  assert.ok(instructionText.includes("you do not run programs, scripts or commands of your own"));
  // M11b attempt 3 (owner decision Q2) and attempt 4 (R1): the self-test is made with the instruction new runs are made with, v4 since attempt 4,
  // as the instance's run is.
  assert.ok(instructionText.includes("You read the files of this directory with the Read tool alone, giving the full path of a file each time, not with Grep, Glob or a shell, not even to list, search or show them."));

  const audited = await walk(s, run, packet);
  assert.deepEqual([audited.verdict.contaminated, audited.contamination], [false, []]);
  const final = await s.harness.auditFinal(run, { write: false });
  assert.deepEqual([final.offlineSelftest.passed, final.perRequest[0].findingCodes, final.perRequest[0].engineStatus, final.authorRanPrograms], [true, ["engine_answer_missing"], "sent_after_stop", []],
    JSON.stringify(final.perRequest[0].findings));
  assert.deepEqual([final.engineCalls.carried.count, final.engineCalls.carried.unchanged, final.engineCalls.unmatched, final.engineCalls.matched], [e.callIds.length, e.callIds.length, [], true]);

  const verified = await s.harness.verifyAuthorSelftest(requiring.dir, { selftest: run });
  assert.equal(verified.passed, true, JSON.stringify(verified.checks));
  assert.deepEqual([verified.checks.programToolOffered, verified.checks.noAuthorRanProgram], [true, true]);
  assert.deepEqual([verified.programToolSelftest.required, verified.programToolSelftest.offeredBy, verified.programToolSelftest.requests[0].stageId, verified.programToolSelftest.requests[0].programTools],
    [true, ["req-0001"], NEXT, ["python"]]);
  assert.deepEqual((await s.harness.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"],
    { file: path.basename(verified.record), passed: true, programToolSelftest: true, programRunRecords: [], ...readOnly(true) });
  const forPlain = await s.harness.verifyAuthorSelftest(plain.dir, { selftest: run });
  assert.deepEqual([forPlain.passed, Object.hasOwn(forPlain.checks, "programToolOffered"), forPlain.programToolSelftest.required, forPlain.programToolSelftest.offeredBy], [true, false, false, ["req-0001"]]);
  const later = await s.blindRun("blind-run-later", true);
  const stale = await s.harness.verifyAuthorSelftest(later.dir, { selftest: run });
  assert.deepEqual([stale.passed, failing(stale)], [false, ["freshSelftest"]]);
});

test("M11b attempt 1: for a run that requires a tool-offering self-test, the Reference Intake self-test (no tool offered), no record at all, and a passing record without the tool-offering checks do not pass; with the other deployment checks passed, claim and redispatch refuse with DEPLOYMENT_UNVERIFIED naming the tool-offering self-test, and a record with both checks opens the gate (review fix batch 3; before: no test claimed or redispatched in such a run)", TIMEOUT, async t => {
  const s = await setup(t);
  const requiring = await s.blindRun("blind-run-requiring", true, { redispatchGraceMs: 0 });
  const narrowedRun = await s.blindRun("blind-run-narrowed", true);
  const checksOf = async () => (await s.harness.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"];
  assert.deepEqual(await checksOf(), { file: null, passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(false) }, "no record");
  // M11b review fix batch 3 (finding: the dispatch gate was checked for such a run only through audit-final's deploymentChecks; no test
  // ran claim or redispatch on it, nor read the gate's refusal for it). The run's other three deployment checks pass and two requests are
  // queued, so a refusal of the gate can only come from the author self-test.
  const deployment = path.join(requiring.dir, "deployment");
  await fs.mkdir(deployment, { recursive: true });
  for (const kind of ["instance", "first-call", "probes"]) await fs.writeFile(path.join(deployment, `verify-${kind}-2026-09-26T00-00-00-000Z.json`), JSON.stringify({ kind, passed: true }));
  await relayInbox(path.join(s.root, "blind-run-requiring-relay-runtime"), ["The first request of the run.\n", "The second request of the run.\n"]);
  await s.harness.beginEpoch(requiring.dir, { label: "test coordinator" });
  assert.equal((await s.harness.intake(requiring.dir, { epoch: 1 })).queued.length, 2);
  const claimOf = (harness: Setup["harness"], req: string) => gateOutcome(() => harness.claim(requiring.dir, { epoch: 1, req, claudeCode: { version: "fixture" } }));
  assert.deepEqual(await claimOf(s.harness, "req-0001"), refusedFor("none"), "no record");
  const selftest = path.join(s.root, "reference-intake-selftest");
  const summary = await generateSelftestPacket({ selftest, canaryRecord: s.canaryRecord, packetsRoot: s.newPackets(), transcripts: s.claude });
  await walk(s, selftest, summary.packet as string);
  assert.equal((await s.harness.auditFinal(selftest, { write: false })).offlineSelftest.passed, true);
  const verified = await s.harness.verifyAuthorSelftest(requiring.dir, { selftest });
  assert.deepEqual([verified.passed, failing(verified), verified.programToolSelftest.requests[0].offeredTools, verified.programToolSelftest.offeredBy], [false, ["programToolOffered"], [], []]);
  assert.deepEqual(await checksOf(), { file: path.basename(verified.record), passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(true) });
  // The Reference Intake self-test offered no tool: claim refuses, naming the tool-offering self-test this run needs.
  assert.deepEqual(await claimOf(s.harness, "req-0001"), refusedFor(path.basename(verified.record)), "the Reference Intake self-test");
  // A record that says passed but has no tool-offering checks (written by a harness before the requirement) does not count for this run.
  const older = JSON.parse(await fs.readFile(verified.record, "utf8"));
  delete older.checks.programToolOffered;
  delete older.checks.noAuthorRanProgram;
  const olderFile = path.join(requiring.dir, "deployment", `verify-author-selftest-${new Date(Date.now() + 60_000).toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.writeFile(olderFile, JSON.stringify({ ...older, passed: true }));
  assert.deepEqual(await checksOf(), { file: path.basename(olderFile), passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(true) });
  assert.deepEqual(await claimOf(s.harness, "req-0001"), refusedFor(path.basename(olderFile)), "a record without the tool-offering checks");
  // Two copies of run.mjs that passed every test of the blind layer (review fix batch 3): a gate that reads the checks as for a run without
  // programToolSelftest (its own copy of them) dispatches on this record, which audit-final reports not passed; a refusal that leaves out
  // the tool-offering self-test no longer names it.
  const ownCopy = await harnessCopy(t, "gate-own-copy", [["const checks = await deploymentChecks(run);",
    "const checks = await deploymentChecks({ ...run, config: { ...run.config, programToolSelftest: false } });"]]);
  assert.deepEqual(await claimOf(ownCopy, "req-0002"), { dispatched: true }, "the mutant is caught: its gate opens on a record without the tool-offering checks");
  const unnamed = await harnessCopy(t, "gate-unnamed", [[`\${run.config.programToolSelftest === true ? "; ${TOOL_OFFERING}" : ""}`, ""]]);
  assert.deepEqual(await claimOf(unnamed, "req-0001"), { ...refusedFor(path.basename(olderFile)), toolOffering: false }, "the mutant is caught: its refusal no longer names the tool-offering self-test");

  // M11b review fix batch 2 (finding: surviving mutants). Both checks are required: a record that says passed and programToolOffered but
  // has no noAuthorRanProgram (hand-edited, or written in part) does not count. A copy of run.mjs that requires programToolOffered only
  // opens the gate on it (before: it passed every test of the blind layer).
  const partialFile = path.join(requiring.dir, "deployment", `verify-author-selftest-${new Date(Date.now() + 120_000).toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.writeFile(partialFile, JSON.stringify({ ...older, passed: true, checks: { ...older.checks, programToolOffered: true } }));
  const partialChecks = { file: path.basename(partialFile), passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(true) };
  assert.deepEqual(await checksOf(), partialChecks);
  assert.deepEqual(await claimOf(s.harness, "req-0001"), refusedFor(path.basename(partialFile)), "a record without noAuthorRanProgram");
  const offeredOnly = await harnessCopy(t, "offered-only", [["programToolSelftest = value?.checks?.programToolOffered === true && value?.checks?.noAuthorRanProgram === true;",
    "programToolSelftest = value?.checks?.programToolOffered === true;"]]);
  assert.deepEqual((await offeredOnly.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"], { ...partialChecks, passed: true, programToolSelftest: true },
    "the mutant is caught: it opens the gate on the partial record");

  // Review fix batch 3: a record with both checks opens the gate, so each refusal above came from the author self-test alone. redispatch
  // passes the same gate: with the Reference Intake self-test's record the latest again, it refuses before anything is written.
  const completeFile = path.join(deployment, `verify-author-selftest-${new Date(Date.now() + 180_000).toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.writeFile(completeFile, JSON.stringify({ ...older, passed: true, checks: { ...older.checks, programToolOffered: true, noAuthorRanProgram: true } }));
  assert.equal(older.claudeCodeVersion, "fixture", "the build the fixture author's transcript names, which claim is given");
  assert.deepEqual(await checksOf(), { file: path.basename(completeFile), passed: true, programToolSelftest: true, programRunRecords: [], ...readOnly(true) });
  assert.deepEqual(await claimOf(s.harness, "req-0001"), { dispatched: true }, "a record with both checks");
  const laterFile = path.join(deployment, `verify-author-selftest-${new Date(Date.now() + 240_000).toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.copyFile(verified.record, laterFile);
  const redispatchOf = (harness: Setup["harness"]) => gateOutcome(() => harness.redispatch(requiring.dir, { epoch: 1, req: "req-0001", reason: "its author never started (fixture)", claudeCode: { version: "fixture" } }));
  assert.deepEqual(await redispatchOf(s.harness), refusedFor(path.basename(laterFile)), "redispatch");
  assert.deepEqual((await fs.readdir(path.join(requiring.dir, "state", "req-0001"))).filter(name => name.startsWith("dispatch.claim")), ["dispatch.claim.json"], "nothing written");
  assert.deepEqual(await redispatchOf(unnamed), { ...refusedFor(path.basename(laterFile)), toolOffering: false }, "the mutant is caught on redispatch too");

  // programToolOffered needs a tool that runs programs (python), not any tool: the same self-test with its engine record narrowed to tools
  // that run none fails it and only it. A copy of run.mjs that counts any offered tool passes it (before: no self-test offered tools
  // without python, so that copy passed every test of the blind layer).
  const identity = JSON.parse(await fs.readFile(path.join(selftest, "state", "req-0001", "identity.json"), "utf8"));
  const tasksRoot = JSON.parse(await fs.readFile(path.join(selftest, "run.json"), "utf8")).tasksRoot as string;
  const metaFile = path.join(tasksRoot, identity.engine.taskId, "calls", identity.engine.callId, "meta.json");
  const narrowedTools = ["search", "read_file", "write_file"];
  await fs.writeFile(metaFile, JSON.stringify({ ...JSON.parse(await fs.readFile(metaFile, "utf8")), offeredTools: narrowedTools }));
  const narrowed = await s.harness.verifyAuthorSelftest(narrowedRun.dir, { selftest });
  assert.deepEqual([narrowed.passed, failing(narrowed), narrowed.programToolSelftest.requests[0].offeredTools, narrowed.programToolSelftest.requests[0].programTools, narrowed.programToolSelftest.offeredBy],
    [false, ["programToolOffered"], narrowedTools, [], []]);
  const anyTool = await harnessCopy(t, "any-tool", [["offeredBy: offered.filter(item => item.programTools.length > 0)", "offeredBy: offered.filter(item => (item.offeredTools ?? []).length > 0)"]]);
  const mutantNarrowed = await anyTool.verifyAuthorSelftest(narrowedRun.dir, { selftest });
  assert.deepEqual([mutantNarrowed.checks.programToolOffered, mutantNarrowed.programToolSelftest.offeredBy], [true, ["req-0001"]], "the mutant is caught: it takes any tool for one that runs programs");
});

test("M11b fix (D6 enforced): a tool-offering self-test whose author runs python through Bash (the M11b attempt 1 shape) is contaminated with author_ran_program and fails verify-author-selftest; a later self-test walked by a clean author passes on its own, but the run's dispatch gate stays shut and claim names D6 (before: the latest record alone opened it)", TIMEOUT, async t => {
  const s = await setup(t);
  const e = await earlierInstance(t);
  const requiring = await s.blindRun("blind-run-requiring", true);
  const summary = await s.generate(e, "tool-selftest-a");
  const run = summary.run as string;
  const audited = await walk(s, run, summary.packet as string, [
    { name: "Bash", input: { command: "python - <<'PYEOF'\nprint(sum(1 for _ in open('request.txt')))\nPYEOF" }, result: "40" },
    { name: "Bash", input: { command: "cd /tmp 2>/dev/null; python - <<'PYEOF'\nprint(2 * 21)\nPYEOF" }, result: "42" },
  ]);
  assert.deepEqual([audited.verdict.contaminated, audited.contamination.map((item: Json) => [item.rule, item.programs, item.commandFirstLine])],
    [true, [["author_ran_program", ["python"], "python - <<'PYEOF'"], ["author_ran_program", ["python"], "cd /tmp 2>/dev/null; python - <<'PYEOF'"]]]);
  const final = await s.harness.auditFinal(run, { write: false });
  assert.deepEqual([final.offlineSelftest.passed, final.authorRanPrograms.map((item: Json) => [item.label, item.calls.length])], [false, [["req-0001", 2]]]);
  const failed = await s.harness.verifyAuthorSelftest(requiring.dir, { selftest: run });
  // Since M11b attempt 4 (a run made with v4) the Bash calls also fail selftestReadOnly (owner decision R2).
  assert.deepEqual([failed.passed, failing(failed)], [false, ["noAuthorRanProgram", "offlineSelftestPassed", "selftestReadOnly"]]);
  assert.equal(failed.checks.programToolOffered, true, "the request did offer python: the author ran programs anyway");
  const programRunRecords = [{ file: path.basename(failed.record), requests: ["req-0001"] }];
  const otherToolRecords = [{ file: path.basename(failed.record), requests: [{ label: "req-0001", kind: "author", tools: { Bash: 2 } }] }];
  assert.deepEqual((await s.harness.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"],
    { file: path.basename(failed.record), passed: false, programToolSelftest: false, programRunRecords, ...readOnly(false, otherToolRecords) });

  // Another self-test, walked by an author that runs no program: its own record passes, the run's check does not.
  const again = await s.generate(e, "tool-selftest-b");
  await walk(s, again.run as string, again.packet as string);
  const passed = await s.harness.verifyAuthorSelftest(requiring.dir, { selftest: again.run as string });
  assert.equal(passed.passed, true, JSON.stringify(passed.checks));
  const checks = (await s.harness.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"];
  assert.deepEqual(checks, { file: path.basename(passed.record), passed: false, programToolSelftest: true, programRunRecords, ...readOnly(true, otherToolRecords) });
  // claim refuses before anything is written, naming the record and D6.
  await relayInbox(path.join(s.root, "blind-run-requiring-relay-runtime"), ["A request of the run.\n"]);
  await s.harness.beginEpoch(requiring.dir, { label: "test coordinator" });
  assert.equal((await s.harness.intake(requiring.dir, { epoch: 1 })).queued.length, 1);
  await assert.rejects(s.harness.claim(requiring.dir, { epoch: 1, req: "req-0001", claudeCode: { version: "fixture" } }), (error: { code?: string; message: string }) =>
    error.code === "DEPLOYMENT_UNVERIFIED" && error.message.includes(`${path.basename(failed.record)}: req-0001`) && /decision D6/.test(error.message)
    && error.message.includes(`${path.basename(failed.record)}: req-0001 (Bash 2)`) && /owner decision R2/.test(error.message));
  // An earlier record that cannot be read may hide such an author: it keeps the check shut too (the latest one is read as before).
  const torn = path.join(requiring.dir, "deployment", "verify-author-selftest-2000-01-01T00-00-00-000Z.json");
  await fs.rm(failed.record);
  await fs.writeFile(torn, "{\"cut");
  const tornChecks = (await s.harness.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"];
  assert.deepEqual([tornChecks.passed, tornChecks.programRunRecords.map((item: Json) => [item.file, typeof item.unreadable])], [false, [[path.basename(torn), "string"]]]);
});

test("M11b fix, recheck round 1: only a record that shows a self-test author of this run running a program keeps the dispatch gate shut — a --selftest that is not a blind run (the generator's directory, which section 15 step 2a names, or a misspelled path) is refused before anything is written; a self-test run whose chain does not verify, and an earlier run's self-test whose author ran python, give records that fail by themselves; the clean self-test of this run then opens the gate and claim dispatches (before: the gate stayed shut for good, naming D6)", TIMEOUT, async t => {
  const s = await setup(t);
  const e = await earlierInstance(t);
  // A self-test made before the run (so an earlier run's) whose author runs python through Bash.
  const earlier = await s.generate(e, "tool-selftest-earlier");
  const contaminated = await walk(s, earlier.run as string, earlier.packet as string, [
    { name: "Bash", input: { command: "python - <<'PYEOF'\nprint(2 * 21)\nPYEOF" }, result: "42" },
  ]);
  assert.deepEqual(contaminated.contamination.map((item: Json) => item.rule), ["author_ran_program"]);
  const requiring = await s.blindRun("blind-run-requiring", true);
  const clean = await s.generate(e, "tool-selftest-clean");
  const cleanRun = clean.run as string;
  await walk(s, cleanRun, clean.packet as string);
  const deployment = path.join(requiring.dir, "deployment");
  await fs.mkdir(deployment, { recursive: true });
  for (const kind of ["instance", "first-call", "probes"]) await fs.writeFile(path.join(deployment, `verify-${kind}-2026-09-26T00-00-00-000Z.json`), JSON.stringify({ kind, passed: true }));
  const selftestRecords = async () => (await fs.readdir(deployment)).filter(name => name.startsWith("verify-author-selftest-")).sort();
  const checksOf = async (harness: Setup["harness"] = s.harness) => (await harness.auditFinal(requiring.dir, { write: false })).deploymentChecks["author-selftest"];
  const verify = (selftest: string) => s.harness.verifyAuthorSelftest(requiring.dir, { selftest });

  // The slip of the recheck's probes R and R2: section 15 step 2a gives the generator's directory, step 4 its run subdirectory. Refused,
  // naming the run inside; a misspelled path likewise, without that hint. Nothing is written.
  const generatorDir = path.dirname(cleanRun);
  await assert.rejects(verify(generatorDir), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION"
    && error.message.includes(`${generatorDir} has no run.json`) && error.message.includes(`${cleanRun} is one`) && error.message.includes("Nothing was written"));
  const misspelled = path.join(s.root, "tool-selftest-claen", "run");
  await assert.rejects(verify(misspelled), (error: { code?: string; message: string }) => error.code === "INVALID_OPTION"
    && error.message.includes(`${misspelled} has no run.json`) && !error.message.includes(" is one:"));
  assert.deepEqual(await selftestRecords(), []);
  assert.deepEqual(await checksOf(), { file: null, passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(false) });

  // A self-test run whose chain does not verify (a copy of the clean one whose last, anchored chain record was cut afterwards: CHAIN_INVALID):
  // audit-final cannot say whether an author ran a program (authorRanPrograms null, so noAuthorRanProgram false). The record does not pass;
  // it shows no author, so it keeps nothing shut.
  const broken = path.join(s.root, "tool-selftest-broken");
  await fs.cp(cleanRun, broken, { recursive: true });
  const chainNames = (await fs.readdir(path.join(broken, "chain"))).filter(name => !name.startsWith(".")).sort();
  await fs.writeFile(path.join(broken, "chain", chainNames.at(-1) as string), "{\"cut");
  const unaudited = await verify(broken);
  assert.deepEqual([unaudited.passed, unaudited.checks.chainValid, unaudited.checks.noAuthorRanProgram, unaudited.programToolSelftest.authorRanPrograms, unaudited.auditFinal.chainError?.startsWith("CHAIN_INVALID")],
    [false, false, false, null, true]);
  assert.deepEqual(await checksOf(), { file: path.basename(unaudited.record), passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(false) });

  // An earlier run's self-test: its author did run python, but it is not a self-test of this run (freshSelftest). It fails, and keeps nothing shut.
  const notOurs = await verify(earlier.run as string);
  assert.deepEqual([notOurs.passed, failing(notOurs), notOurs.programToolSelftest.authorRanPrograms.map((item: Json) => item.label)],
    [false, ["freshSelftest", "noAuthorRanProgram", "offlineSelftestPassed", "selftestReadOnly"], ["req-0001"]]);
  // Not a self-test of this run: its author's Bash call keeps nothing shut under R2 either (otherToolRecords empty).
  assert.deepEqual(await checksOf(), { file: path.basename(notOurs.record), passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(false) });

  // This run's clean self-test: the gate's check passes over the two failed records.
  const verified = await verify(cleanRun);
  assert.equal(verified.passed, true, JSON.stringify(verified.checks));
  assert.deepEqual(await checksOf(), { file: path.basename(verified.record), passed: true, programToolSelftest: true, programRunRecords: [], ...readOnly(true) });

  // Probe R as a harness without the refusal leaves it: a record of the generator's directory, then the correct one. A copy of run.mjs
  // without the refusal writes the record (the refusal is what the assertions above see); the gate still opens after the correct record.
  const noRefusal = await harnessCopy(t, "no-refusal", [["if (!await exists(runFile(selftestDir))) {", "if (false) {"]]);
  const slip = await noRefusal.verifyAuthorSelftest(requiring.dir, { selftest: generatorDir });
  assert.deepEqual([slip.passed, slip.checks.chainValid, slip.checks.noAuthorRanProgram, slip.programToolSelftest.authorRanPrograms], [false, false, false, null],
    "the mutant is caught: without the refusal the slip writes a record");
  assert.deepEqual(await checksOf(), { file: path.basename(slip.record), passed: false, programToolSelftest: false, programRunRecords: [], ...readOnly(false) });
  const again = await verify(cleanRun);
  assert.deepEqual(await checksOf(), { file: path.basename(again.record), passed: true, programToolSelftest: true, programRunRecords: [], ...readOnly(true) });
  const failedRecords = [unaudited, notOurs, slip].map(item => path.basename(item.record));
  assert.deepEqual(await selftestRecords(), [...failedRecords, path.basename(verified.record), path.basename(again.record)].sort());

  // claim dispatches (the other three deployment checks passed; the self-test's build is the fixture's).
  await relayInbox(path.join(s.root, "blind-run-requiring-relay-runtime"), ["The first request of the run.\n", "The second request of the run.\n"]);
  await s.harness.beginEpoch(requiring.dir, { label: "test coordinator" });
  assert.equal((await s.harness.intake(requiring.dir, { epoch: 1 })).queued.length, 2);
  const claimOf = (harness: Setup["harness"], req: string) => gateOutcome(() => harness.claim(requiring.dir, { epoch: 1, req, claudeCode: { version: "fixture" } }));
  assert.deepEqual(await claimOf(s.harness, "req-0001"), { dispatched: true });

  // The gate before this fix (a record counted when noAuthorRanProgram is false or any author's program runs are listed): shut for good over
  // the three failed records, and claim names D6. The recheck's alternative (any listed program runs, of whichever run): shut over the
  // earlier run's self-test.
  const OURS = "if (ofThisRun && ran.length) out.push(";
  const before = await harnessCopy(t, "gate-before-recheck-1", [[OURS, "if (value?.checks?.noAuthorRanProgram === false || ran.length) out.push("],
    [`: \${item.requests.join(", ")}\``, `: \${item.requests.join(", ") || "noAuthorRanProgram false"}\``]]);
  const beforeChecks = await checksOf(before);
  assert.deepEqual([beforeChecks.passed, beforeChecks.programRunRecords.map((item: Json) => item.file)], [false, failedRecords], "the mutant is caught: the failed records keep its gate shut");
  await assert.rejects(before.claim(requiring.dir, { epoch: 1, req: "req-0002", claudeCode: { version: "fixture" } }), (error: { code?: string; message: string }) =>
    error.code === "DEPLOYMENT_UNVERIFIED" && /decision D6/.test(error.message) && error.message.includes(`${path.basename(slip.record)}: noAuthorRanProgram false`));
  const anyRun = await harnessCopy(t, "gate-any-run", [[OURS, "if (ran.length) out.push("]]);
  assert.deepEqual((await checksOf(anyRun)).programRunRecords, [{ file: path.basename(notOurs.record), requests: ["req-0001"] }],
    "the mutant is caught: an earlier run's self-test keeps its gate shut");
});

test("M11b fix: the tool-offering generator refuses before anything is written — a directory that is not empty, no carry, a carry refused by carry.mjs (the earlier instance's services running) with the directory left empty; a request of another stage than expected, and a failure while the call is in flight, are SELFTEST_GENERATION_FAILED with the call stopped", TIMEOUT, async t => {
  const s = await setup(t);
  const e = await earlierInstance(t);
  const busy = path.join(s.root, "busy");
  await fs.mkdir(busy);
  await fs.writeFile(path.join(busy, "left.txt"), "x");
  await assert.rejects(s.generate(e, "busy"), /is not empty/);
  assert.deepEqual(await fs.readdir(busy), ["left.txt"]);
  await assert.rejects(s.generate(e, "no-carry", { carryFrom: undefined as never }), /carryFrom \{ earlier, taskId \}/);
  // carry.mjs refuses as it refuses prepare: a named error, nothing written, the directory empty (it may be given again).
  const running = path.join(s.root, "running");
  await assert.rejects(s.generate(e, "running", { carryInject: { isListening: async () => "listening on 127.0.0.1", reparsePoints: async () => [] } }), { code: "CARRY_EARLIER_RUNNING" });
  assert.deepEqual(await fs.readdir(running), []);
  // The request is not the one expected (the carried task's next stage is source_resolution_digest).
  const other = path.join(s.root, "other-stage");
  const wrong = await s.generate(e, "other-stage", { expectStage: "data_need_check" }).then(() => assert.fail("the generator did not reject"), (caught: unknown) => caught as Error & { code?: string });
  assert.equal(wrong.code, "SELFTEST_GENERATION_FAILED", wrong.message);
  assert.match(wrong.message, /is not a stopped data_need_check call of the carried task .*stage source_resolution_digest, status sent_after_stop/);
  assert.equal(await fs.stat(path.join(other, "generator-summary.json")).then(() => true, () => false), false);
  // A failure while the call is in flight: the call is stopped and the error says what a rerun needs.
  const selftest = path.join(s.root, "in-flight");
  const packetsRoot = s.newPackets();
  const started = Date.now();
  const error = await s.generate(e, "in-flight", { packetsRoot, callTimeoutMs: 20_000, afterInbox: async () => { throw new Error("injected failure after the call reached the relay"); } })
    .then(() => assert.fail("the generator did not reject"), (caught: unknown) => caught as Error & { code?: string });
  assert.equal(error.code, "SELFTEST_GENERATION_FAILED", error.message);
  assert.ok(Date.now() - started < 60_000, "it rejects without waiting for the call timeout");
  assert.match(error.message, /injected failure/);
  assert.ok(error.message.includes(`A rerun needs a NEW self-test directory (${selftest} is not empty now`), error.message);
  assert.ok(error.message.includes(`and a NEW packets root (${packetsRoot} now exists`), error.message);
  assert.equal(await fs.stat(path.join(selftest, "generator-summary.json")).then(() => true, () => false), false);
  const calls = path.join(selftest, "app-data", "lightweight", "tasks", e.taskId, "calls");
  const statuses: string[] = [];
  for (const callId of await fs.readdir(calls)) {
    if (e.callIds.includes(callId)) continue;
    statuses.push(JSON.parse(await fs.readFile(path.join(calls, callId, "meta.json"), "utf8")).status);
  }
  assert.deepEqual(statuses, ["sent_after_stop"]);
});
