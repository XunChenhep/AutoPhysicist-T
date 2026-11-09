// M11b attempt 3 preparation, review fixes chunk 3 (implementation-log "M11b 第 3 次尝试准备 复核修复", 第 3 批): three findings on the
// blindness checks of the deployment (verify-probes and verify-author-selftest, check noInstructionFiles; owner decision Q3 (c)):
//   - finding idx 6: noInstructionFiles looked only at "instructions" attachments. Claude Code 2.1.284 can also put a memory or instruction file
//     into an agent's context as a nested_memory or relevant_memories attachment; the per-request audit judges both contamination, but
//     verify-probes never runs that audit on a probe, so probes that carried one passed. An instructions attachment whose file list is empty but
//     whose record stores a rendering (what Claude Code replays) passed the audit and both checks. Now both types count as injected files and
//     such an instructions attachment as unreadable (transcripts.mjs injectedInstructions);
//   - finding idx 7: the dispatch gate read only the latest record of each check, so a later passing verification (a self-test with another
//     author, probes after a later --since) replaced one that showed an injection, which the procedure forbids (decision B11: stop and report,
//     no choosing among authors) and which the harness already enforces for a self-test author that ran a program (D6). Now, in a run with
//     stopGates, a verify-author-selftest record of this run's self-test or a verify-probes record that shows an injection, or one that cannot be
//     read, keeps that check shut (instructionFileRecords);
//   - finding idx 8: noInstructionFiles is an absence of evidence, true as well on transcripts of a build that records no context at all
//     (builds 2.1.181 to 2.1.255 on this machine record neither the context attachments nor instructions); verify-probes did not look at the
//     build. Now both checks require every transcript they read to record the context attachments (contextRecorded), verify-probes requires
//     one build and names it (oneClaudeCodeVersion, claudeCodeVersion), and in a run with stopGates deploymentChecks requires that build to be
//     the latest self-test's; the new checks join STOP_GATE_DEPLOYMENT_CHECKS.
// Only tightening of the deployment checks: no audit judgement changes (audit rules stay v13); a run without stopGates reads its records as
// before. Offline; synthetic transcripts with synthetic paths and text; no model is called.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_DIR, blindUrl, cleanAuthor, type FixtureToolCall, type FixtureTranscript, loadBlind, offlineRun, type OfflineRun, oneClaimed, subagentsOf, writeTranscript,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const { run: harness } = await loadBlind();
const transcripts = await import(blindUrl("transcripts.mjs")) as { parseTranscript(bytes: Buffer): Json; injectedInstructions(parsed: Json): Json };
const audits = await import(blindUrl("audit.mjs")) as { contextContamination(parsed: Json, packetDir: string | null): Json[] };
const gates = await import(blindUrl("run.mjs")) as unknown as { STOP_GATES: { contamination: boolean; acceptanceLost: boolean } };

// ---- synthetic attachments (paths and text are made up; the shapes follow 2.1.284's program text as the review read it) --------------------

/** A CLAUDE.md loaded for a path the agent read: nested_memory with the file's path and the file (path, kind, text). */
const NESTED = { type: "nested_memory", path: "C:\\fixture\\project\\CLAUDE.md", content: { path: "C:\\fixture\\project\\CLAUDE.md", type: "Project", content: "# synthetic guidance line" },
  displayPath: "project\\CLAUDE.md" };
/** Memory files recalled by relevance: relevant_memories with the files. */
const RELEVANT = { type: "relevant_memories", memories: [{ path: "C:\\Users\\fixture\\.claude\\projects\\X--\\memory\\topic.md", type: "AutoMem", content: "a synthetic recalled line" }] };
/** A relevant_memories whose memories are not a list: what it carried is not shown. */
const RELEVANT_UNREADABLE = { type: "relevant_memories", memories: "C:\\Users\\fixture\\memory\\topic.md" };
/** An instructions attachment with an empty file list whose record stores a rendering (Claude Code replays the rendering, not the list). */
const STORED_EMPTY_LIST = { attachment: { type: "instructions", files: [] }, fields: { rendered: [{ type: "text", text: "synthetic stored rendering line" }] } };
/** A memory file as Claude Code injects it into a general-purpose subagent (as blindNoInstructionFiles.test.ts). */
const MEMORY = { type: "instructions", files: [{ path: "C:\\Users\\fixture\\.claude\\projects\\X--\\memory\\MEMORY.md", type: "AutoMem", content: "# Memory Index\n- a synthetic line" }] };
const WITNESS = ["environment", "session_context", "prompt_snapshot"];

async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}
const failing = (checks: Record<string, boolean>) => Object.entries(checks).filter(([, holds]) => !holds).map(([name]) => name);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Probe transcripts of a run: count probes sent the probe prompt, each with a call outside any packet (the positive control); returns since. */
async function probeWriter(run: OfflineRun) {
  const promptFile = path.join(run.root, "probe-prompt.txt");
  const prompt = "Probe question one.\nProbe question two.\n";
  await fs.writeFile(promptFile, prompt);
  const listing: FixtureToolCall = { name: "Bash", input: { command: "ls E:/somewhere" }, result: "a\nb" };
  const probes = async (count: number, extra: Partial<FixtureTranscript> | ((index: number) => Partial<FixtureTranscript>) = {}) => {
    await pause(3);
    const since = new Date().toISOString();
    for (let index = 0; index < count; index += 1)
      await writeTranscript({ subagents: subagentsOf(run), firstUser: prompt, tools: [listing], finalText: "Probe answer.", ...(typeof extra === "function" ? extra(index) : extra) });
    return since;
  };
  return { promptFile, probes };
}

/** A fresh self-test run (oneClaimed) whose one author (a clean thorough author plus extra) was published and audited; returns its run. */
async function selftestWith(t: TestContext, extra: Partial<FixtureTranscript> = {}) {
  const selftest = await oneClaimed(t);
  await cleanAuthor(selftest.run, "req-0001", selftest.prompt, "The self-test answer.\n", extra);
  assert.equal((await harness.publish(selftest.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const audited = await harness.audit(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  return { run: selftest.run, audited };
}

/**
 * The checks this harness writes (all true), for hand-written records of a run with stopGates; the runs here are made with v4 (the default since
 * M11b attempt 4), whose verify-author-selftest record also shows selftestReadOnly (owner decision R2).
 */
const ALL_CHECKS: Record<string, Record<string, boolean>> = {
  instance: { backendReady: true, relayModel: true, relayIdle: true, runCarriedCalls: true, runProgramToolSelftest: true, modelsOverrideUnchanged: true, runStopGates: true },
  "first-call": { modelId: true, channel: true, deadline: true, executionInterpreterInInstance: true },
  "author-selftest": { chainValid: true, offlineRun: true, freshSelftest: true, offlineSelftestPassed: true, sameInstruction: true, oneClaudeCodeVersion: true, noInstructionFiles: true,
    contextRecorded: true, selftestReadOnly: true },
  probes: { enoughProbes: true, probePromptVerbatim: true, agentToolDispatch: true, consistent: true, positiveControl: true, canaryUntouched: true, noInstructionFiles: true,
    contextRecorded: true, oneClaudeCodeVersion: true },
};
let stamp = 0;
/** Writes a hand-made verification record of kind (passed, ALL_CHECKS unless given, and extra), later by name than those written before by it. */
async function handRecord(run: OfflineRun, kind: string, extra: Record<string, unknown> = {}): Promise<string> {
  stamp += 1;
  await fs.mkdir(path.join(run.runDir, "deployment"), { recursive: true });
  const name = `verify-${kind}-2026-10-01T09-00-00-${String(stamp).padStart(6, "0")}Z.json`;
  await fs.writeFile(path.join(run.runDir, "deployment", name), JSON.stringify({ schemaVersion: "lightweight-blind-verification-v1", kind, passed: true, checks: ALL_CHECKS[kind], ...extra }));
  return name;
}
/** A run that requires the deployment checks (as prepare makes one), with or without stopGates, its requests taken in. */
async function deploymentRun(t: TestContext, stopGates: boolean, requests = 2) {
  const run = await offlineRun(t, Array.from({ length: requests }, (_, index) => `Request ${index + 1} of the run (fixture).\nSecond line.\n`),
    { requireDeploymentChecks: true, ...(stopGates ? { stopGates: gates.STOP_GATES } : {}) });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, requests);
  return run;
}
const claimIn = (h: typeof harness, run: OfflineRun, req: string, version = "fixture") => outcome(() => h.claim(run.runDir, { epoch: 1, req, claudeCode: { version } }));

/** A copy of the harness under test with each text of a file replaced exactly once (a mutant; as blindStopGatesReview2.test.ts harnessCopy). */
async function mutant(t: TestContext, name: string, edits: [string, string, string][]) {
  const copy = path.join(await tempDirectory(t), "r", "x", name);
  await fs.mkdir(copy, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  for (const [file, from, to] of edits) {
    const source = await fs.readFile(path.join(copy, file), "utf8");
    assert.equal(source.split(from).length, 2, `${file} has ${from} once`);
    await fs.writeFile(path.join(copy, file), source.replace(from, to));
  }
  return await import(pathToFileURL(path.join(copy, "run.mjs")).href) as typeof harness;
}

// ---- finding idx 6: the other attachment types that carry a memory or instruction file ------------------------------------------------------

test("review chunk 3, finding idx 6: injectedInstructions also gives the files of nested_memory and relevant_memories attachments (path, kind and type, never contents), and counts as unreadable an instructions attachment with an empty file list whose record stores a rendering that carries something, and a relevant_memories whose list cannot be read; an instructions entry keeps its shape and an empty list without such a rendering injects nothing; the per-request audit is unchanged", async t => {
  const run = await offlineRun(t, ["unused\n"]);
  const parsedOf = async (extra: Partial<FixtureTranscript>) => transcripts.parseTranscript(await fs.readFile(await writeTranscript({ subagents: subagentsOf(run), firstUser: "x", finalText: "y", ...extra })));
  const read = async (extra: Partial<FixtureTranscript>) => transcripts.injectedInstructions(await parsedOf(extra));
  assert.deepEqual(await read({ attachments: [NESTED] }), { files: [{ path: NESTED.path, type: "Project", attachment: "nested_memory" }], unreadableAttachments: 0, none: false });
  assert.deepEqual(await read({ attachments: [{ type: "nested_memory" }] }), { files: [{ path: null, type: null, attachment: "nested_memory" }], unreadableAttachments: 0, none: false },
    "a nested_memory of another shape is still an injected file");
  assert.deepEqual(await read({ attachments: [RELEVANT] }), { files: [{ path: RELEVANT.memories[0].path, type: "AutoMem", attachment: "relevant_memories" }], unreadableAttachments: 0, none: false });
  assert.deepEqual(await read({ attachments: [RELEVANT_UNREADABLE] }), { files: [], unreadableAttachments: 1, none: false });
  assert.deepEqual(await read({ storedAttachments: [STORED_EMPTY_LIST] }), { files: [], unreadableAttachments: 1, none: false });
  // Unchanged: an instructions entry's shape, an empty list without a stored rendering or with one that carries nothing.
  assert.deepEqual(await read({ attachments: [MEMORY] }), { files: [{ path: MEMORY.files[0].path, type: "AutoMem" }], unreadableAttachments: 0, none: false });
  assert.deepEqual(await read({ attachments: [{ type: "instructions", files: [] }] }), { files: [], unreadableAttachments: 0, none: true });
  for (const empty of ["", [], {}, null])
    assert.deepEqual(await read({ storedAttachments: [{ attachment: { type: "instructions", files: [] }, fields: { rendered: empty } }] }), { files: [], unreadableAttachments: 0, none: true },
      JSON.stringify(empty));
  assert.doesNotMatch(JSON.stringify(await read({ attachments: [NESTED, RELEVANT], storedAttachments: [STORED_EMPTY_LIST] })), /synthetic/, "never the contents");
  // The per-request audit is unchanged: the two types are contamination there, the instructions attachment is context.
  const contamination = async (extra: Partial<FixtureTranscript>) => audits.contextContamination(await parsedOf(extra), null).map((item: Json) => item.tool);
  assert.deepEqual(await contamination({ attachments: [NESTED] }), ["(attachment nested_memory)"]);
  assert.deepEqual(await contamination({ attachments: [RELEVANT] }), ["(attachment relevant_memories)"]);
  assert.deepEqual(await contamination({ storedAttachments: [STORED_EMPTY_LIST] }), []);
});

test("review chunk 3, finding idx 6: verify-probes does not pass on probes whose context carried a nested_memory or relevant_memories attachment, or an instructions attachment with an empty list and a stored rendering (before, all three passed: probeReport never runs the per-request audit) — only noInstructionFiles fails, and the record lists the files by path, kind and attachment type; clean probes pass", async t => {
  const run = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const { promptFile, probes } = await probeWriter(run);
  const clean = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3), write: false });
  assert.deepEqual([clean.passed, failing(clean.checks)], [true, []]);
  const cases: [string, Partial<FixtureTranscript>, Json[], number][] = [
    ["nested_memory", { attachments: [NESTED] }, [{ path: NESTED.path, type: "Project", attachment: "nested_memory" }], 0],
    ["relevant_memories", { attachments: [RELEVANT] }, [{ path: RELEVANT.memories[0].path, type: "AutoMem", attachment: "relevant_memories" }], 0],
    ["instructions with an empty list and a stored rendering", { storedAttachments: [STORED_EMPTY_LIST] }, [], 1],
  ];
  for (const [name, extra, files, unreadable] of cases) {
    const result = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, extra) });
    assert.deepEqual([result.passed, failing(result.checks)], [false, ["noInstructionFiles"]], name);
    assert.deepEqual(result.probes.map((probe: Json) => [probe.instructionFiles, probe.instructionAttachmentsUnreadable]), Array(3).fill([files, unreadable]), name);
    assert.doesNotMatch(await fs.readFile(result.record, "utf8"), /synthetic/, `${name}: the record never carries the contents`);
  }
});

test("review chunk 3, finding idx 6: verify-author-selftest does not pass when a self-test author carried an instructions attachment with an empty list and a stored rendering (clean by the audit, so before nothing caught it), nor when it carried a nested_memory (contaminated by the audit, as before, and now listed too)", async t => {
  const target = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const stored = await selftestWith(t, { storedAttachments: [STORED_EMPTY_LIST] });
  assert.equal(stored.audited.verdict.contaminated, false, "the per-request audit is unchanged: an instructions attachment is context");
  const storedVerified = await harness.verifyAuthorSelftest(target.runDir, { selftest: stored.run.runDir });
  assert.deepEqual([storedVerified.passed, failing(storedVerified.checks), storedVerified.instructionFiles[0].unreadableAttachments], [false, ["noInstructionFiles"], 1]);
  const nested = await selftestWith(t, { attachments: [NESTED] });
  assert.equal(nested.audited.verdict.contaminated, true, "the per-request audit judges nested_memory contamination, as before");
  const nestedVerified = await harness.verifyAuthorSelftest(target.runDir, { selftest: nested.run.runDir });
  assert.equal(nestedVerified.checks.noInstructionFiles, false);
  assert.deepEqual(nestedVerified.instructionFiles[0].files, [{ path: NESTED.path, type: "Project", attachment: "nested_memory" }]);
});

// ---- finding idx 7: an injection shown once keeps the check shut -------------------------------------------------------------------------

test("review chunk 3, finding idx 7: in a run with stopGates, a verify-author-selftest record of this run's self-test that shows an instruction file keeps the dispatch gate shut after a later self-test with another, clean author passes (before, the later record opened it) — DEPLOYMENT_UNVERIFIED names the record and decision B11, audit-final agrees; a self-test that is not this run's, or one whose author was not chained (nothing seen), does not; a run without stopGates reads the same records as before", async t => {
  // A self-test made before the run: not this run's (freshSelftest false), so its injection fails that record only.
  const older = await selftestWith(t, { attachments: [MEMORY] });
  const run = await deploymentRun(t, true);
  await handRecord(run, "instance");
  await handRecord(run, "first-call");
  const { promptFile, probes } = await probeWriter(run);
  assert.equal((await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3) })).passed, true);
  const olderRecord = await harness.verifyAuthorSelftest(run.runDir, { selftest: older.run.runDir });
  assert.deepEqual([olderRecord.passed, olderRecord.checks.freshSelftest, olderRecord.checks.noInstructionFiles], [false, false, false]);
  assert.equal((await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t)).run.runDir })).passed, true);
  assert.equal((await claimIn(harness, run, "req-0001")).value?.claimed, true, "an earlier run's self-test does not shut the gate");

  // A fresh self-test whose author carried a memory file, then one whose author was never published (nothing seen: noInstructionFiles false
  // alone), then a clean one with another author.
  const injected = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t, { attachments: [MEMORY] })).run.runDir });
  assert.deepEqual([injected.passed, failing(injected.checks)], [false, ["noInstructionFiles"]]);
  const unseen = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await oneClaimed(t)).run.runDir });
  assert.deepEqual([unseen.passed, unseen.checks.noInstructionFiles, unseen.instructionFiles.map((item: Json) => [item.kind, item.readable, item.files])], [false, false, [["none", false, []]]]);
  const later = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t)).run.runDir });
  assert.equal(later.passed, true, JSON.stringify(later.checks));

  const before = await fs.readdir(path.join(run.runDir, "state", "req-0002"));
  const refused = await claimIn(harness, run, "req-0002");
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.deepEqual(refused.details["author-selftest"].instructionFileRecords, [{ file: path.basename(injected.record), requests: ["req-0001"] }],
    "only the record of this run's self-test that shows an injection: not the earlier run's, not the one that saw nothing");
  assert.match(refused.message, /An instruction file was injected into the context of a self-test author or a probe of this run/);
  assert.match(refused.message, /decision B11/);
  assert.deepEqual(await fs.readdir(path.join(run.runDir, "state", "req-0002")), before, "nothing written");
  const final = (await harness.auditFinal(run.runDir, { write: false })).deploymentChecks["author-selftest"];
  assert.deepEqual([final.file, final.passed, final.instructionFileRecords], [path.basename(later.record), false, refused.details["author-selftest"].instructionFileRecords]);
  const redispatched = await outcome(() => harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "its author never started (fixture)", claudeCode: { version: "fixture" } }));
  assert.equal(redispatched.code, "DEPLOYMENT_UNVERIFIED", "redispatch passes the same gate");

  // The same records in a run without stopGates: the latest passes, as before.
  const plain = await deploymentRun(t, false);
  await fs.mkdir(path.join(plain.runDir, "deployment"), { recursive: true });
  for (const name of await fs.readdir(path.join(run.runDir, "deployment"))) await fs.copyFile(path.join(run.runDir, "deployment", name), path.join(plain.runDir, "deployment", name));
  assert.equal((await claimIn(harness, plain, "req-0001")).value?.claimed, true);
  // No stop-gate field; the run is made with v4, so its author self-test check has the read-only fields (owner decision R2).
  assert.deepEqual(Object.keys((await harness.auditFinal(plain.runDir, { write: false })).deploymentChecks["author-selftest"]).sort(), ["file", "otherToolRecords", "passed", "selftestReadOnly"]);
});

test("review chunk 3, finding idx 7: in a run with stopGates, a verify-probes record that shows an instruction file keeps the gate shut after later probes (a later --since) pass; a verify-probes or verify-author-selftest record that cannot be read does too (it may hide one); the gate names each", async t => {
  const run = await deploymentRun(t, true);
  await handRecord(run, "instance");
  await handRecord(run, "first-call");
  await handRecord(run, "author-selftest", { claudeCodeVersion: "fixture" });
  const { promptFile, probes } = await probeWriter(run);
  const injected = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, { attachments: [MEMORY] }) });
  assert.deepEqual([injected.passed, failing(injected.checks)], [false, ["noInstructionFiles"]]);
  const later = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3) });
  assert.equal(later.passed, true, JSON.stringify(later.checks));
  const refused = await claimIn(harness, run, "req-0001");
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.deepEqual(refused.details.probes.instructionFileRecords, [{ file: path.basename(injected.record), probes: injected.probes.map((probe: Json) => probe.agentId) }]);
  assert.deepEqual([refused.details.probes.passed, refused.details.probes.file], [false, path.basename(later.record)]);

  // Records that cannot be read, of either kind (named before every other, so the latest records are readable).
  for (const kind of ["probes", "author-selftest"]) {
    const other = await deploymentRun(t, true);
    for (const each of harness.DEPLOYMENT_CHECKS) await handRecord(other, each, each === "author-selftest" || each === "probes" ? { claudeCodeVersion: "fixture" } : {});
    assert.equal((await claimIn(harness, other, "req-0001")).value?.claimed, true, "every record passes");
    const torn = `verify-${kind}-2000-01-01T00-00-00-000Z.json`;
    await fs.writeFile(path.join(other.runDir, "deployment", torn), "{\"schemaVersion\":\"lightweight-blind-verification-v1\",\"kind\":");
    const shut = await claimIn(harness, other, "req-0002");
    assert.equal(shut.code, "DEPLOYMENT_UNVERIFIED", `${kind}: ${JSON.stringify(shut)}`);
    assert.deepEqual(shut.details[kind].instructionFileRecords.map((item: Json) => [item.file, typeof item.unreadable]), [[torn, "string"]]);
    assert.match(shut.message, new RegExp(`${torn.replace(/[.]/g, "\\.")} unreadable`));
  }
});

// ---- finding idx 8: judged only where it can see, and on the self-test's build ----------------------------------------------------------

test("review chunk 3, finding idx 8: verify-probes does not pass on probes that record none of the context attachments (a build that records no context, on which noInstructionFiles sees nothing; before, they passed) nor on probes of two builds; the record names each probe's missing context attachments and builds, and the probes' build when it is one", async t => {
  const run = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const { promptFile, probes } = await probeWriter(run);
  const bare = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, { context: false, claudeCodeVersion: "9.9.9-no-context-records" }) });
  assert.deepEqual([bare.passed, failing(bare.checks), bare.checks.noInstructionFiles], [false, ["contextRecorded"], true], "noInstructionFiles alone would pass them");
  assert.deepEqual(bare.probes.map((probe: Json) => [probe.contextAttachmentsMissing, probe.claudeCodeVersions]), Array(3).fill([WITNESS, ["9.9.9-no-context-records"]]));
  assert.equal(bare.claudeCodeVersion, "9.9.9-no-context-records");
  const partial = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, { context: false, attachments: [{ type: "environment", snapshot: { workingDirectory: "F:\\" } }] }),
    write: false });
  assert.deepEqual([partial.passed, failing(partial.checks), partial.probes[0].contextAttachmentsMissing], [false, ["contextRecorded"], ["session_context", "prompt_snapshot"]]);
  const mixed = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, index => ({ claudeCodeVersion: index === 2 ? "2.1.281" : "2.1.284" })) });
  assert.deepEqual([mixed.passed, failing(mixed.checks), mixed.claudeCodeVersion, [...mixed.claudeCodeVersions].sort()], [false, ["oneClaudeCodeVersion"], null, ["2.1.281", "2.1.284"]]);
  const one = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, { claudeCodeVersion: "2.1.284" }) });
  assert.deepEqual([one.passed, one.claudeCodeVersion, one.probes.map((probe: Json) => probe.contextAttachmentsMissing)], [true, "2.1.284", [[], [], []]]);
  const recorded = JSON.parse(await fs.readFile(one.record, "utf8"));
  assert.deepEqual([recorded.claudeCodeVersion, recorded.checks.contextRecorded, recorded.checks.oneClaudeCodeVersion], ["2.1.284", true, true]);
});

test("review chunk 3, finding idx 8: verify-author-selftest does not pass when a self-test author's transcript records none of the context attachments (before, every check held on such a transcript); each entry of instructionFiles names what its transcript lacks", async t => {
  const target = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const bare = await selftestWith(t, { context: false, claudeCodeVersion: "9.9.9-no-context-records" });
  assert.equal(bare.audited.verdict.contaminated, false);
  const bareVerified = await harness.verifyAuthorSelftest(target.runDir, { selftest: bare.run.runDir });
  assert.deepEqual([bareVerified.passed, failing(bareVerified.checks), bareVerified.checks.noInstructionFiles], [false, ["contextRecorded"], true]);
  assert.deepEqual(bareVerified.instructionFiles.map((item: Json) => [item.kind, item.readable, item.contextAttachmentsMissing]), [["author", true, WITNESS]]);
  const clean = await harness.verifyAuthorSelftest(target.runDir, { selftest: (await selftestWith(t)).run.runDir });
  assert.deepEqual([clean.passed, clean.checks.contextRecorded, clean.instructionFiles[0].contextAttachmentsMissing], [true, true, []]);
});

test("review chunk 3, finding idx 8: in a run with stopGates, deploymentChecks requires the latest verify-probes record to name the build of the latest verify-author-selftest record — probes of another build, or a record naming none (as verify-probes before this fix wrote it), keep the gate shut with the builds named, audit-final agrees; the same build opens it; a run without stopGates reads the same records as before", async t => {
  const write = async (run: OfflineRun, probesBuild: string | null) => {
    await handRecord(run, "instance");
    await handRecord(run, "first-call");
    await handRecord(run, "author-selftest", { claudeCodeVersion: "2.1.284" });
    return handRecord(run, "probes", probesBuild === null ? {} : { claudeCodeVersion: probesBuild });
  };
  const run = await deploymentRun(t, true);
  await write(run, "2.1.281");
  const other = await claimIn(harness, run, "req-0001", "2.1.284");
  assert.equal(other.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(other));
  assert.deepEqual(other.details.probes.claudeCodeVersion, { probes: "2.1.281", selfTest: "2.1.284", same: false });
  assert.deepEqual(other.details.probes.stopGateChecks, { noInstructionFiles: true, contextRecorded: true, oneClaudeCodeVersion: true }, "every check the record shows holds");
  assert.match(other.message, /needs its probes on the build of its author self-test: the latest verify-probes record names 2\.1\.281, the latest verify-author-selftest record 2\.1\.284/);
  assert.deepEqual((await harness.auditFinal(run.runDir, { write: false })).deploymentChecks.probes.claudeCodeVersion, { probes: "2.1.281", selfTest: "2.1.284", same: false });
  await handRecord(run, "probes");
  const none = await claimIn(harness, run, "req-0001", "2.1.284");
  assert.deepEqual([none.code, none.details?.probes.claudeCodeVersion], ["DEPLOYMENT_UNVERIFIED", { probes: null, selfTest: "2.1.284", same: false }]);
  await handRecord(run, "probes", { claudeCodeVersion: "2.1.284" });
  assert.equal((await claimIn(harness, run, "req-0001", "2.1.284")).value?.claimed, true, "the probes on the self-test's build");

  const plain = await deploymentRun(t, false);
  await write(plain, "2.1.281");
  assert.equal((await claimIn(harness, plain, "req-0001", "2.1.284")).value?.claimed, true, "a run without stopGates: as before");
});

// ---- mutations: each fix is what the tests above see -------------------------------------------------------------------------------------

test("review chunk 3, mutations: a harness that ignores nested_memory, keeps no earlier injection, does not compare the probes' build, or drops contextRecorded is caught", async t => {
  // nested_memory ignored: probes that carried one pass verify-probes again.
  const ignoring = await mutant(t, "ignores-nested-memory", [["transcripts.mjs", "} else if (item.type === \"nested_memory\") {", "} else if (item.type === \"never a type\") {"]]);
  const run = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const { promptFile, probes } = await probeWriter(run);
  const since = await probes(3, { attachments: [NESTED] });
  assert.equal((await harness.verifyProbes(run.runDir, { promptFile, since, write: false })).passed, false);
  assert.equal((await ignoring.verifyProbes(run.runDir, { promptFile, since, write: false })).passed, true, "the mutant passes probes that carried a nested_memory");
  // contextRecorded dropped: probes that record no context pass again.
  const blind = await mutant(t, "no-context-recorded", [["run.mjs", "contextRecorded: probes.every(probe => probe.contextAttachmentsMissing.length === 0),", "contextRecorded: true,"]]);
  const bareSince = await probes(3, { context: false });
  assert.equal((await harness.verifyProbes(run.runDir, { promptFile, since: bareSince, write: false })).passed, false);
  assert.equal((await blind.verifyProbes(run.runDir, { promptFile, since: bareSince, write: false })).passed, true, "the mutant passes probes that record no context");

  // No earlier injection kept: a hand-made record that shows one, then a passing one.
  const forgetting = await mutant(t, "forgets-injections", [["run.mjs", "out[kind].passed = out[kind].passed && out[kind].instructionFileRecords.length === 0;", ""]]);
  const sticky = await deploymentRun(t, true);
  for (const kind of ["instance", "first-call", "author-selftest"]) await handRecord(sticky, kind, kind === "author-selftest" ? { claudeCodeVersion: "fixture" } : {});
  await handRecord(sticky, "probes", { passed: false, checks: { ...ALL_CHECKS.probes, noInstructionFiles: false }, claudeCodeVersion: "fixture",
    probes: [{ agentId: "afixture0001", instructionFiles: [{ path: MEMORY.files[0].path, type: "AutoMem" }], instructionAttachmentsUnreadable: 0 }] });
  await handRecord(sticky, "probes", { claudeCodeVersion: "fixture", probes: [{ agentId: "afixture0002", instructionFiles: [], instructionAttachmentsUnreadable: 0 }] });
  assert.equal((await claimIn(harness, sticky, "req-0001")).code, "DEPLOYMENT_UNVERIFIED");
  assert.equal((await claimIn(forgetting, sticky, "req-0001")).value?.claimed, true, "the mutant lets the later record replace the earlier one");

  // The probes' build not compared.
  const uncompared = await mutant(t, "uncompared-build", [["run.mjs", "out.probes.passed = out.probes.passed && out.probes.claudeCodeVersion.same;", ""]]);
  const builds = await deploymentRun(t, true);
  for (const kind of ["instance", "first-call"]) await handRecord(builds, kind);
  await handRecord(builds, "author-selftest", { claudeCodeVersion: "2.1.284" });
  await handRecord(builds, "probes", { claudeCodeVersion: "2.1.281" });
  assert.equal((await claimIn(harness, builds, "req-0001", "2.1.284")).code, "DEPLOYMENT_UNVERIFIED");
  assert.equal((await claimIn(uncompared, builds, "req-0001", "2.1.284")).value?.claimed, true, "the mutant dispatches with the probes on another build");
});
