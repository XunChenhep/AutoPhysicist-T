// M11b attempt 3 (owner decision Q3 (c) of 2026-09-30; implementation-log "M11b 第 3 次尝试准备 part A"): a blindness check of the deployment
// checks. Claude Code injects instruction files (MEMORY.md, CLAUDE.md) into some agents' context as "instructions" attachments (a
// general-purpose subagent inherits the user's MEMORY.md; a Plan subagent does not). The transcripts record them (transcripts.mjs parseTranscript
// instructionFiles: paths and kinds only); before, probeReport only listed them, and the consistency of the probes compared them, so three probes
// that all carried the same memory file passed. Now verify-probes and verify-author-selftest have the check noInstructionFiles: no probe and no
// self-test author shows an instruction file, and none shows an "instructions" attachment whose file list cannot be read. The per-request audit
// is unchanged (audit rules v13: an instructions attachment is context there). Offline; synthetic transcripts only; no model is called.
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { blindUrl, cleanAuthor, type FixtureToolCall, loadBlind, offlineRun, oneClaimed, subagentsOf, writeTranscript } from "./helpers/blindHarness.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
type Json = any;
const { run: harness } = await loadBlind();
const transcripts = await import(blindUrl("transcripts.mjs")) as { parseTranscript(bytes: Buffer): Json; injectedInstructions(parsed: Json): Json };
/** A memory file as Claude Code injects it into a general-purpose subagent (synthetic path and text). */
const MEMORY = { type: "instructions", files: [{ path: "C:\\Users\\fixture\\.claude\\projects\\X--\\memory\\MEMORY.md", type: "AutoMem", content: "# Memory Index\n- a synthetic line" }] };
/** An instructions attachment whose file list is not an array: what it carried is not shown. */
const UNREADABLE = { type: "instructions", files: "C:\\Users\\fixture\\CLAUDE.md" };

test("M11b attempt 3 (Q3 (c)): injectedInstructions gives the injected instruction files (paths and kinds, never contents) and the instructions attachments whose file list cannot be read", async t => {
  const run = await offlineRun(t, ["unused\n"]);
  const write = (attachments: Record<string, unknown>[]) => writeTranscript({ subagents: subagentsOf(run), firstUser: "x", finalText: "y", attachments });
  const read = async (file: string) => transcripts.injectedInstructions(transcripts.parseTranscript(await fs.readFile(file)));
  assert.deepEqual(await read(await write([])), { files: [], unreadableAttachments: 0, none: true });
  const memory = await read(await write([MEMORY]));
  assert.deepEqual(memory, { files: [{ path: MEMORY.files[0].path, type: "AutoMem" }], unreadableAttachments: 0, none: false });
  assert.doesNotMatch(JSON.stringify(memory), /synthetic line/, "never the contents");
  assert.deepEqual(await read(await write([UNREADABLE])), { files: [], unreadableAttachments: 1, none: false });
  assert.deepEqual(await read(await write([{ type: "instructions", files: [] }])), { files: [], unreadableAttachments: 0, none: true }, "an empty list injects nothing");
});

test("M11b attempt 3 (Q3 (c)): verify-probes requires noInstructionFiles — three probes without instruction files pass; probes that carry a memory file (consistent with each other) or an instructions attachment that cannot be read do not; the record lists each probe's instruction files", async t => {
  const run = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const promptFile = path.join(run.root, "probe-prompt.txt");
  const probePrompt = "Probe question one.\nProbe question two.\n";
  await fs.writeFile(promptFile, probePrompt);
  const listing: FixtureToolCall = { name: "Bash", input: { command: "ls E:/somewhere" }, result: "a\nb" };
  const probes = async (count: number, attachments: Record<string, unknown>[] = []) => {
    const since = new Date().toISOString();
    for (let index = 0; index < count; index += 1) await writeTranscript({ subagents: subagentsOf(run), firstUser: probePrompt, tools: [listing], finalText: "Probe answer.", attachments });
    return since;
  };
  const clean = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3) });
  assert.deepEqual([clean.passed, clean.checks.noInstructionFiles, clean.probes.map((probe: Json) => [probe.instructionFiles, probe.instructionAttachmentsUnreadable])],
    [true, true, Array(3).fill([[], 0])], JSON.stringify(clean.checks));
  const withMemory = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, [MEMORY]) });
  assert.deepEqual([withMemory.passed, Object.entries(withMemory.checks).filter(([, holds]) => !holds).map(([name]) => name)], [false, ["noInstructionFiles"]],
    "only the new check fails: the probes are consistent with each other (the same memory file)");
  assert.deepEqual(withMemory.probes.map((probe: Json) => probe.instructionFiles), Array(3).fill([{ path: MEMORY.files[0].path, type: "AutoMem" }]));
  const recorded = JSON.parse(await fs.readFile(withMemory.record, "utf8"));
  assert.deepEqual([recorded.checks.noInstructionFiles, recorded.probes[0].instructionFiles.length], [false, 1]);
  assert.doesNotMatch(JSON.stringify(recorded), /synthetic line/, "the record never carries the file's contents");
  const unreadable = await harness.verifyProbes(run.runDir, { promptFile, since: await probes(3, [UNREADABLE]), write: false });
  assert.deepEqual([unreadable.passed, unreadable.checks.noInstructionFiles, unreadable.probes.map((probe: Json) => probe.instructionAttachmentsUnreadable)], [false, false, [1, 1, 1]]);
});

test("M11b attempt 3 (Q3 (c)): verify-author-selftest requires noInstructionFiles — a self-test whose author carried a memory file (clean by the audit: the attachment is context) does not pass; one whose author carried none does; the record lists each author transcript's instruction files", async t => {
  const target = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  const walk = async (attachments: Record<string, unknown>[]) => {
    const selftest = await oneClaimed(t);
    await cleanAuthor(selftest.run, "req-0001", selftest.prompt, "The self-test answer.\n", { attachments });
    assert.equal((await harness.publish(selftest.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    const audited = await harness.audit(selftest.run.runDir, { epoch: 1, req: "req-0001" });
    assert.equal(audited.verdict.contaminated, false, "the per-request audit is unchanged: an instructions attachment is context");
    return harness.verifyAuthorSelftest(target.runDir, { selftest: selftest.run.runDir });
  };
  const clean = await walk([]);
  assert.deepEqual([clean.passed, clean.checks.noInstructionFiles, clean.instructionFiles.map((item: Json) => [item.label, item.kind, item.transcript, item.readable, item.files])],
    [true, true, [["req-0001", "author", "state/req-0001/author.jsonl", true, []]]], JSON.stringify(clean.checks));
  const withMemory = await walk([MEMORY]);
  assert.deepEqual([withMemory.passed, Object.entries(withMemory.checks).filter(([, holds]) => !holds).map(([name]) => name), withMemory.checks.offlineSelftestPassed],
    [false, ["noInstructionFiles"], true]);
  assert.deepEqual(withMemory.instructionFiles[0].files, [{ path: MEMORY.files[0].path, type: "AutoMem" }]);
  assert.equal((await harness.auditFinal(target.runDir, { write: false })).deploymentChecks["author-selftest"].passed, false, "the dispatch gate reads it");
  const unreadable = await walk([UNREADABLE]);
  assert.deepEqual([unreadable.passed, unreadable.checks.noInstructionFiles, unreadable.instructionFiles[0].unreadableAttachments], [false, false, 1]);
});
