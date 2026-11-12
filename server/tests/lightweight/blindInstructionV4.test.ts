// M11b attempt 4 preparation (owner decisions R1 and R2 of 2026-10-01; implementation-log "M11b 第 4 次尝试准备 part A"): run-05's req-0002
// author (instruction v3 names Read, Grep and Glob) made a Grep whose look-around pattern ripgrep rejects; Claude Code's "Search failed — ripgrep
// rejected the pattern ..." is not an error form audit rules v13 know (unverifiable_tool_error), the request was judged contaminated, and the
// mechanical gate D7 stopped the attempt.
//   - R1: the author instruction v4 is v2 byte for byte (not v3) with one neutral channel sentence at the end of its second paragraph that names
//     Read alone and excludes Grep, Glob and a shell; new runs are made with v4; a run keeps the version it was made with (v1, v2 and v3 runs,
//     their packets and audits, are unchanged).
//   - R2: for a run made with v4, verify-author-selftest's check selftestReadOnly: every self-test author called no tool but Read and the
//     hand-back (SubagentHandback); even a Grep, Glob or Bash call the audit finds clean fails it. claim and redispatch refuse with
//     DEPLOYMENT_UNVERIFIED, naming the check, until the latest record shows it, and for good once a record of this run's self-test shows another
//     tool (R2: stop and report to the owner; no new author to get a pass). A run made with v3 gets neither the check nor the list.
// Audit rules stay v13: no per-request audit or audit-final judgement changes. Offline; scripted authors with synthetic text; no model is called.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_DIR, blindUrl, chainLength, cleanAuthor, type FixtureToolCall, loadBlind, offlineRun, type OfflineRun, oneClaimed, packetOf, PREPARE_CLI, readAllParts, subagentsOf,
  writeTranscript,
} from "./helpers/blindHarness.js";
import { delivered, handbackAuthor, REPORT } from "./helpers/blindHandback.js";
import { type MiniatureInstructionFiles, miniatureExport } from "./helpers/blindMiniatureExport.js";
import { fixtureGitRepository } from "./helpers/fixtureGitRepository.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the harness is plain ESM; its results are JSON of many shapes */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */
const blind = await loadBlind();
const { run: harness, common } = blind;
const runModule = await import(blindUrl("run.mjs")) as unknown as {
  selftestReadOnlyTools(config: unknown): readonly string[] | null;
  authorToolCalls(parsed: unknown, allowed: readonly string[]): { toolCalls: Record<string, number>; otherTools: Record<string, number> };
  STOP_GATES: { contamination: boolean; acceptanceLost: boolean };
};
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const V1 = "lightweight-blind-instruction-v1", V2 = "lightweight-blind-instruction-v2", V3 = "lightweight-blind-instruction-v3", V4 = "lightweight-blind-instruction-v4";
/** The one sentence v4 adds to v2 (with the space that joins it to the end of v2's second paragraph): owner decision R1's wording, kept as given. */
const ADDED = " You read the files of this directory with the Read tool alone, giving the full path of a file each time, not with Grep, Glob or a shell, not even to list, search or show them.";
/** Claude Code's tool names an author could be offered (2.1.284): the sentence must name Read as the one to use and no other. */
const TOOL_NAMES = ["Read", "Grep", "Glob", "Bash", "PowerShell", "Write", "Edit", "NotebookEdit", "WebFetch", "WebSearch", "Agent", "Task", "SubagentHandback", "ToolSearch", "Skill"];
const named = (text: string) => TOOL_NAMES.filter(name => new RegExp(`\\b${name}\\b`).test(text));
/** What the dispatch gate's refusal names for a run made with v4 (run.mjs dispatchGate). */
const R2_NAMED = "a self-test whose authors called no tool but Read and SubagentHandback, check selftestReadOnly, owner decision R2 of 2026-10-01";
const REQUEST = "A small request.\nSecond line.\n";
const failing = (record: Json) => Object.entries(record.checks).filter(([, value]) => value !== true).map(([name]) => name).sort();

async function outcome(command: () => Promise<Json>): Promise<Json> {
  try { return { value: await command() }; } catch (error) { const { code, message, details } = error as Json; return { code, message, details }; }
}

/** Calls the audit finds clean (blindHarness.test.ts, blindHarnessDecisions.test.ts): each is a tool other than Read, used inside the packet. */
const CLEAN_OTHER: Record<string, (packet: string) => FixtureToolCall> = {
  Grep: packet => ({ name: "Grep", input: { pattern: "Second", path: path.join(packet, "request.txt"), output_mode: "content" }, result: "2:Second line." }),
  Glob: packet => ({ name: "Glob", input: { path: packet, pattern: "**/*.txt" }, result: path.join(packet, "request.txt") }),
  Bash: packet => ({ name: "Bash", input: { command: `tail -1 "${packet}/request.txt"`, description: "read the packet" }, result: "Second line." }),
};

/**
 * A self-test run (oneClaimed, made now; with instructionVersion when given) whose one author read every part of the packet, then made the calls
 * extra gives, and answered; published and audited, and clean by the audit (so a failed selftestReadOnly comes from R2 alone).
 */
async function selftestWith(t: TestContext, extra: ((packet: string) => FixtureToolCall)[] = [], instructionVersion: string | null = null): Promise<OfflineRun> {
  const selftest = await oneClaimed(t, REQUEST, instructionVersion ? { instructionVersion } : {});
  const packet = packetOf(selftest.run, "req-0001");
  await writeTranscript({ subagents: subagentsOf(selftest.run), firstUser: selftest.prompt, tools: [...await readAllParts(packet), ...extra.map(make => make(packet))],
    finalText: "The self-test answer (fixture).\n" });
  assert.equal((await harness.publish(selftest.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const audited = await harness.audit(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audited.verdict.contaminated, audited.contamination], [false, []], "the self-test author is clean by the audit");
  return selftest.run;
}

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

/** A run that requires the deployment checks (as prepare makes one), its two requests taken in; the other three checks passed by hand records. */
async function gatedRun(t: TestContext, options: Record<string, unknown> = {}) {
  const run = await offlineRun(t, ["The first request of the run (fixture).\nSecond line.\n", "The second request of the run (fixture).\nSecond line.\n"],
    { requireDeploymentChecks: true, ...options });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 2);
  await fs.mkdir(path.join(run.runDir, "deployment"), { recursive: true });
  for (const kind of ["instance", "first-call", "probes"]) await fs.writeFile(path.join(run.runDir, "deployment", `verify-${kind}-2000-01-01T00-00-00-000Z.json`), JSON.stringify({ kind, passed: true }));
  return run;
}
const claimIn = (h: typeof harness, run: OfflineRun, req: string) => outcome(() => h.claim(run.runDir, { epoch: 1, req, claudeCode: { version: "fixture" } }));
const redispatchIn = (h: typeof harness, run: OfflineRun, req: string) =>
  outcome(() => h.redispatch(run.runDir, { epoch: 1, req, reason: "its author never started (fixture)", claudeCode: { version: "fixture" } }));
const selftestChecks = async (h: typeof harness, run: OfflineRun) => (await h.auditFinal(run.runDir, { write: false })).deploymentChecks["author-selftest"];
/** What a run's state directory and chain hold (nothing written by a refused command). */
const footprint = async (run: OfflineRun) => ({ chain: await chainLength(run),
  state: Object.fromEntries(await Promise.all(["req-0001", "req-0002"].map(async label => [label, (await fs.readdir(path.join(run.runDir, "state", label))).sort()]))) });

// ---- R1: the author instruction v4 ----------------------------------------------------------------------------------------------------

test("M11b attempt 4 (R1): instruction v4 is pinned and is v2 byte for byte (not v3) plus one neutral sentence at the end of the second paragraph that names Read alone and excludes Grep, Glob and a shell; new runs use it; v1-v3 unchanged; a changed text is refused", async t => {
  const v2 = await fs.readFile(path.join(BLIND_DIR, "instruction-v2.txt"), "utf8");
  const v3 = await fs.readFile(path.join(BLIND_DIR, "instruction-v3.txt"), "utf8");
  const v4 = await fs.readFile(path.join(BLIND_DIR, "instruction-v4.txt"), "utf8");
  const { INSTRUCTIONS, INSTRUCTION } = common;
  assert.deepEqual(Object.keys(INSTRUCTIONS).sort(), [V1, V2, V3, V4]);
  assert.equal(INSTRUCTION.version, V4, "new runs are made with v4 since M11b attempt 4");
  assert.equal(INSTRUCTIONS[V4].sha256, "019f0eed68274d3b712fffc6953c2d5e0d3c3aae45e84c7666740d2b5089d9e0");
  assert.equal(sha256(v4), INSTRUCTIONS[V4].sha256);
  assert.deepEqual([INSTRUCTIONS[V1].sha256, INSTRUCTIONS[V2].sha256, INSTRUCTIONS[V3].sha256], ["441d96f1bb79959f4ab6165492b3bc97d59f97bb99e9abcb2c2219dc3d5ae348",
    "bc84fa3360dbbf4eb57414f3685d6cbff722baa5aad6bea1c0cd62403773ebeb", "304763991655a7d7a387ef098c2ecc6789578552568eff98b19838ebe65bd2f9"], "v1, v2 and v3 are unchanged");
  assert.deepEqual([sha256(v2), sha256(v3)], [INSTRUCTIONS[V2].sha256, INSTRUCTIONS[V3].sha256]);
  assert.equal(INSTRUCTIONS[V4].spawnSha256, INSTRUCTIONS[V2].spawnSha256, "the spawn prompt is unchanged (v1)");
  // v2 byte for byte: removing the added sentence gives v2 exactly; the sentence occurs once, where the second paragraph ends. Not v3: v3's sentence is absent.
  assert.equal(v4.split(ADDED).length, 2, "the added sentence occurs once");
  assert.equal(v4.replace(ADDED, ""), v2, "v4 without the added sentence is v2, byte for byte");
  assert.ok(!v4.includes("file-reading tools") && !v4.includes("Grep and Glob with"), "v3's sentence is not in v4");
  const [p1, p2, p3, p4, ...rest] = v4.trimEnd().split("\n\n");
  const [q1, q2, q3, q4] = v2.trimEnd().split("\n\n");
  assert.deepEqual([rest, p1, p3, p4], [[], q1, q3, q4], "the other three paragraphs are v2's");
  assert.equal(p2, `${q2}${ADDED}`, "the sentence ends the second paragraph (the one about the directory's files)");
  // One sentence, neutral (the reading channel only: no format, section, research, audit or content guidance), accurate (Read takes a file's full path).
  const sentence = ADDED.trim();
  assert.equal(sentence.split(/[.!?](?:\s|$)/).filter(Boolean).length, 1, "one sentence");
  assert.doesNotMatch(sentence, /format|markdown|section|heading|research|physics|check|verify|careful|should|must|audit|contaminat|answer|correct|quality|thorough|complete/i);
  // It names Read as the one tool to read with, and Grep, Glob and a shell only as excluded; v4 names no other tool anywhere.
  const [allowed, excluded, ...more] = sentence.split(", not with ");
  assert.deepEqual(more, [], "one exclusion clause");
  assert.deepEqual([named(allowed), named(excluded)], [["Read"], ["Grep", "Glob"]]);
  assert.match(allowed, /^You read the files of this directory with the Read tool alone, giving the full path of a file each time$/);
  assert.match(excluded, /^Grep, Glob or a shell, not even to list, search or show them\.$/);
  assert.deepEqual(named(v4), ["Read", "Grep", "Glob"], "no other tool is named in v4");
  assert.deepEqual(named(v2), [], "v2 names none");
  assert.ok(!v4.includes("\r") && v4.endsWith("\n") && !v4.endsWith("\n\n"), "LF, one final line break");
  assert.ok(v4.split("\n").every(line => line.length <= common.READ_SAFE_WIDTH), "every line fits the reading width");
  // The reading tools v4 names (readTools) and the self-test tools R2 allows: v4 only; v1-v3 name none and their runs are read as before.
  assert.deepEqual(INSTRUCTIONS[V4].readTools, ["Read"]);
  assert.deepEqual([V1, V2, V3].map(version => Object.hasOwn(INSTRUCTIONS[version], "readTools")), [false, false, false]);
  assert.deepEqual([V1, V2, V3, V4, "toString", undefined].map(version => runModule.selftestReadOnlyTools({ instruction: { version } })), [null, null, null, ["Read", "SubagentHandback"], null, null]);

  const loaded = await common.loadInstruction();
  assert.deepEqual([loaded.version, loaded.text.toString("utf8"), loaded.sha256, loaded.spawnSha256], [V4, v4, INSTRUCTIONS[V4].sha256, INSTRUCTIONS[V2].spawnSha256]);
  await assert.rejects(common.loadInstruction("lightweight-blind-instruction-v5"), { code: "INSTRUCTION_VERSION" });
  // A v4 text changed without a new version is refused (a copy of the harness with one word of the added sentence changed); v3 still loads.
  const copy = path.join(await tempDirectory(t), "changed-v4");
  await fs.mkdir(copy);
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  await fs.writeFile(path.join(copy, "instruction-v4.txt"), v4.replace("not with Grep, Glob or a shell", "or with Grep, Glob or a shell"));
  const changed = await import(pathToFileURL(path.join(copy, "common.mjs")).href) as typeof common;
  await assert.rejects(changed.loadInstruction(), { code: "INSTRUCTION_CHANGED" });
  await assert.rejects(changed.loadInstruction(V4), { code: "INSTRUCTION_CHANGED" });
  assert.equal((await changed.loadInstruction(V3)).version, V3);
});

test("M11b attempt 4 (R1): a new run writes v4 into its packets and audits by it; a run made with v3 keeps v3; prepare names no version, so it makes v4 runs", async t => {
  const v3 = await fs.readFile(path.join(BLIND_DIR, "instruction-v3.txt"));
  const v4 = await fs.readFile(path.join(BLIND_DIR, "instruction-v4.txt"));
  const newer = await oneClaimed(t);
  const older = await oneClaimed(t, REQUEST, { instructionVersion: V3 });
  for (const [one, version, bytes] of [[newer, V4, v4], [older, V3, v3]] as const) {
    const config = JSON.parse(await fs.readFile(path.join(one.run.runDir, "run.json"), "utf8"));
    assert.deepEqual([config.instruction.version, config.instruction.sha256], [version, sha256(bytes)]);
    assert.ok((await fs.readFile(path.join(packetOf(one.run, "req-0001"), "INSTRUCTION.txt"))).equals(bytes), `${version} in the packet`);
    assert.equal(JSON.parse(await fs.readFile(path.join(one.run.runDir, "state", "req-0001", "packet-manifest.json"), "utf8")).instruction.version, version);
    await writeTranscript({ subagents: subagentsOf(one.run), firstUser: one.prompt, tools: await readAllParts(packetOf(one.run, "req-0001")), finalText: `The answer of the ${version} run.\n` });
    assert.equal((await harness.publish(one.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
    const audited = await harness.audit(one.run.runDir, { epoch: 1, req: "req-0001" });
    assert.deepEqual([audited.verdict.contaminated, audited.verdict.instructionIntact, audited.instruction.version], [false, true, version], JSON.stringify(audited.findings));
    const final = await harness.auditFinal(one.run.runDir, { write: false });
    assert.deepEqual([final.passed, final.instruction.runVersion, final.instruction.usedInPackets], [true, version, [`${version} ${sha256(bytes)}`]]);
  }
  // prepare-run.mjs makes its blind run with the default instruction: its initRun call names no instruction version.
  const source = await fs.readFile(PREPARE_CLI, "utf8");
  const call = /const run = await initRun\(blindRun, \{[\s\S]*?\}\);/.exec(source)?.[0] ?? "";
  assert.ok(call.length > 0 && !/instructionVersion/.test(call), call);
});

// ---- R2: the read-only author self-test ------------------------------------------------------------------------------------------------

test("M11b attempt 4 (R2): authorToolCalls counts every call by tool name and lists those of a tool not allowed; a server tool's call block counts as another tool", () => {
  const allowed = runModule.selftestReadOnlyTools({ instruction: { version: V4 } }) as readonly string[];
  const parsed = { toolUses: [{ name: "Read" }, { name: "Grep" }, { name: "Read" }, { name: "SubagentHandback" }, { name: "Bash" }],
    unknownBlocks: [{ type: "server_tool_use", block: { name: "web_search" } }, { type: "mcp_tool_use", block: {} }, { type: "image", block: {} }] };
  assert.deepEqual(runModule.authorToolCalls(parsed, allowed), {
    toolCalls: { "(mcp_tool_use)": 1, "(server_tool_use web_search)": 1, Bash: 1, Grep: 1, Read: 2, SubagentHandback: 1 },
    otherTools: { "(mcp_tool_use)": 1, "(server_tool_use web_search)": 1, Bash: 1, Grep: 1 } });
  assert.deepEqual(runModule.authorToolCalls({ toolUses: [{ name: "Read" }, { name: "SubagentHandback" }], unknownBlocks: [] }, allowed), { toolCalls: { Read: 1, SubagentHandback: 1 }, otherTools: {} });
  assert.deepEqual(runModule.authorToolCalls({}, allowed), { toolCalls: {}, otherTools: {} });
});

test("M11b attempt 4 (R2): for a run made with v4, verify-author-selftest passes a self-test whose author read with Read and handed back with SubagentHandback, and fails one whose author made one Grep, Glob or Bash call the audit finds clean (selftestReadOnly alone, the tools listed); a run made with v3 gets neither the check nor the list", async t => {
  const target = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true });
  // Read and the hand-back: passes, the record lists the calls (claudeCodeVersion 2.1.281: the hand-back fixture's records name it).
  const handback = await oneClaimed(t, REQUEST);
  await handbackAuthor(handback.run, handback.prompt, delivered("toolu_hb_1", REPORT), { claudeCodeVersion: "2.1.281" });
  assert.equal((await harness.publish(handback.run.runDir, { epoch: 1, req: "req-0001" })).answerChannel, "subagent_handback");
  assert.equal((await harness.audit(handback.run.runDir, { epoch: 1, req: "req-0001" })).verdict.contaminated, false);
  const reads = (await readAllParts(packetOf(handback.run, "req-0001"))).length;
  const passed = await harness.verifyAuthorSelftest(target.runDir, { selftest: handback.run.runDir });
  assert.equal(passed.passed, true, JSON.stringify(passed.checks));
  assert.equal(passed.checks.selftestReadOnly, true);
  assert.deepEqual([passed.readOnlySelftest.required, passed.readOnlySelftest.allowed, passed.readOnlySelftest.otherTools], [true, ["Read", "SubagentHandback"], {}]);
  assert.deepEqual(passed.readOnlySelftest.authors.map((item: Json) => [item.label, item.kind, item.readable, item.toolCalls, item.otherTools]),
    [["req-0001", "author", true, { Read: reads, SubagentHandback: 1 }, {}]]);
  assert.match(passed.readOnlySelftest.authors[0].transcript, /^state\/req-0001\//);
  const onDisk = JSON.parse(await fs.readFile(passed.record, "utf8"));
  assert.deepEqual([onDisk.checks.selftestReadOnly, onDisk.readOnlySelftest.otherTools], [true, {}], "the record on disk carries the check and the list");

  // One Grep, Glob or Bash call inside the packet, clean by the audit (selftestWith asserts it): fails selftestReadOnly and nothing else.
  for (const [tool, make] of Object.entries(CLEAN_OTHER)) {
    const failed = await harness.verifyAuthorSelftest(target.runDir, { selftest: (await selftestWith(t, [make])).runDir });
    assert.deepEqual([failed.passed, failing(failed), failed.offlineSelftest.passed], [false, ["selftestReadOnly"], true], `${tool}: ${JSON.stringify(failed.checks)}`);
    assert.deepEqual([failed.readOnlySelftest.otherTools, failed.readOnlySelftest.authors[0].toolCalls], [{ [tool]: 1 }, { Read: reads, [tool]: 1 }], tool);
  }

  // A self-test whose run's chain does not verify shows no author: selftestReadOnly false, authors null (as noInstructionFiles).
  const unseen = await selftestWith(t);
  const chain = (await fs.readdir(path.join(unseen.runDir, "chain"))).filter(name => !name.startsWith(".")).sort();
  await fs.writeFile(path.join(unseen.runDir, "chain", chain.at(-1) as string), "{\"cut");
  const broken = await harness.verifyAuthorSelftest(target.runDir, { selftest: unseen.runDir });
  assert.deepEqual([broken.passed, broken.checks.chainValid, broken.checks.selftestReadOnly, broken.readOnlySelftest.authors, broken.readOnlySelftest.otherTools], [false, false, false, null, null]);

  // A run made with v3: the same Grep self-test, made with v3, passes; no selftestReadOnly check, no readOnlySelftest list, and its deployment check keeps its shape.
  const v3Target = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true, instructionVersion: V3 });
  const v3Grep = await harness.verifyAuthorSelftest(v3Target.runDir, { selftest: (await selftestWith(t, [CLEAN_OTHER.Grep], V3)).runDir });
  assert.equal(v3Grep.passed, true, JSON.stringify(v3Grep.checks));
  assert.deepEqual([Object.hasOwn(v3Grep.checks, "selftestReadOnly"), Object.hasOwn(v3Grep, "readOnlySelftest"), Object.hasOwn(JSON.parse(await fs.readFile(v3Grep.record, "utf8")), "readOnlySelftest")],
    [false, false, false]);
  assert.deepEqual(Object.keys(await selftestChecks(harness, v3Target)).sort(), ["file", "passed"]);
});

test("M11b attempt 4 (R2): the dispatch gate of a run made with v4 refuses, naming selftestReadOnly, until the latest verify-author-selftest record shows it; a record of this run's self-test whose author called another tool keeps claim and redispatch refusing for good, nothing written (a later Read-only self-test does not replace it); an earlier run's self-test and one made with v3 fail by themselves only; a record that cannot be read shuts it too", async t => {
  // An earlier run's self-test (made before the run) whose author made a clean Grep.
  const earlier = await selftestWith(t, [CLEAN_OTHER.Grep]);
  const run = await gatedRun(t);
  const deployment = path.join(run.runDir, "deployment");

  // No record: refused; the refusal names the read-only self-test this run needs.
  const none = await claimIn(harness, run, "req-0001");
  assert.equal(none.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(none));
  assert.ok(none.message.includes(R2_NAMED), none.message);
  assert.match(none.message, /Its latest verify-author-selftest record does not show selftestReadOnly true \(no record\)/);
  assert.match(none.message, /verify-instance \S+ passed, verify-first-call \S+ passed, verify-author-selftest none not passed, verify-probes \S+ passed\./);
  // A record that says passed, written by a harness before R2 (the attempt-3 checks, no selftestReadOnly): not passed for this run.
  const old = "verify-author-selftest-2000-01-01T00-00-01-000Z.json";
  await fs.writeFile(path.join(deployment, old), JSON.stringify({ kind: "author-selftest", passed: true, claudeCodeVersion: "fixture",
    checks: { chainValid: true, offlineRun: true, freshSelftest: true, offlineSelftestPassed: true, sameInstruction: true, oneClaudeCodeVersion: true, noInstructionFiles: true, contextRecorded: true } }));
  const oldShape = await claimIn(harness, run, "req-0001");
  assert.equal(oldShape.code, "DEPLOYMENT_UNVERIFIED");
  assert.ok(oldShape.message.includes(`does not show selftestReadOnly true (${old})`), oldShape.message);
  assert.deepEqual(oldShape.details["author-selftest"], { file: old, passed: false, selftestReadOnly: false, otherToolRecords: [] });

  // An earlier run's self-test with a Grep, and a self-test of this run made with v3 with a Grep: each fails by itself and keeps nothing shut.
  const notOurs = await harness.verifyAuthorSelftest(run.runDir, { selftest: earlier.runDir });
  assert.deepEqual(failing(notOurs), ["freshSelftest", "selftestReadOnly"]);
  const madeWithV3 = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t, [CLEAN_OTHER.Grep], V3)).runDir });
  assert.deepEqual(failing(madeWithV3), ["sameInstruction", "selftestReadOnly"]);
  assert.deepEqual((await selftestChecks(harness, run)).otherToolRecords, []);

  // This run's Read-only self-test opens the gate.
  const clean = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t)).runDir });
  assert.equal(clean.passed, true, JSON.stringify(clean.checks));
  assert.deepEqual(await selftestChecks(harness, run), { file: path.basename(clean.record), passed: true, selftestReadOnly: true, otherToolRecords: [] });
  assert.equal((await claimIn(harness, run, "req-0001")).value?.claimed, true, "the read-only self-test opens the gate");

  // This run's self-test whose author made one clean Grep: the gate shuts, for good.
  const grep = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t, [CLEAN_OTHER.Grep])).runDir });
  assert.deepEqual(failing(grep), ["selftestReadOnly"]);
  const shown = [{ file: path.basename(grep.record), requests: [{ label: "req-0001", kind: "author", tools: { Grep: 1 } }] }];
  const before = await footprint(run);
  const refused = await claimIn(harness, run, "req-0002");
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.ok(refused.message.includes(`${path.basename(grep.record)}: req-0001 (Grep 1)`), refused.message);
  assert.match(refused.message, /A self-test author of this run called a tool other than Read and SubagentHandback, or a self-test record cannot be read/);
  assert.match(refused.message, /owner decision R2 of 2026-10-01: stop and report to the owner; a later self-test walked by another author does not replace it/);
  assert.deepEqual(refused.details["author-selftest"].otherToolRecords, shown);
  const redispatched = await redispatchIn(harness, run, "req-0001");
  assert.equal(redispatched.code, "DEPLOYMENT_UNVERIFIED", "redispatch passes the same gate");
  assert.deepEqual(await footprint(run), before, "nothing written");
  // A later Read-only self-test passes on its own; the run's check does not, and audit-final reads the same.
  const later = await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t)).runDir });
  assert.equal(later.passed, true);
  assert.deepEqual(await selftestChecks(harness, run), { file: path.basename(later.record), passed: false, selftestReadOnly: true, otherToolRecords: shown });
  const again = await claimIn(harness, run, "req-0002");
  assert.equal(again.code, "DEPLOYMENT_UNVERIFIED");
  assert.ok(!again.message.includes("does not show selftestReadOnly true"), "the latest record shows it; the earlier one keeps the gate shut");
  assert.equal((await harness.auditFinal(run.runDir, { write: false })).conditions.deploymentChecks, false);

  // A verify-author-selftest record that cannot be read may hide such an author: it keeps the gate shut too (named before the readable ones).
  const torn = await gatedRun(t);
  const tornName = "verify-author-selftest-1999-01-01T00-00-00-000Z.json";
  await fs.writeFile(path.join(torn.runDir, "deployment", tornName), "{\"kind\":\"author-selftest\",\"pass");
  assert.equal((await harness.verifyAuthorSelftest(torn.runDir, { selftest: (await selftestWith(t)).runDir })).passed, true);
  const tornRefused = await claimIn(harness, torn, "req-0001");
  assert.equal(tornRefused.code, "DEPLOYMENT_UNVERIFIED");
  assert.deepEqual(tornRefused.details["author-selftest"].otherToolRecords.map((item: Json) => [item.file, typeof item.unreadable]), [[tornName, "string"]]);
  assert.ok(tornRefused.message.includes(`${tornName} unreadable`), tornRefused.message);
});

test("M11b attempt 4 (R2): in a run prepared as attempt 4's are (v4, programToolSelftest, stopGates), the records with every check open the gate; a later verify-author-selftest record with every other check but without selftestReadOnly shuts it, named as R2's and not as a missing stop-gate check", async t => {
  const run = await offlineRun(t, ["The first request of the run (fixture).\nSecond line.\n", "The second request of the run (fixture).\nSecond line.\n"],
    { requireDeploymentChecks: true, programToolSelftest: true, stopGates: runModule.STOP_GATES });
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 2);
  const deployment = path.join(run.runDir, "deployment");
  await fs.mkdir(deployment, { recursive: true });
  const ALL: Record<string, Record<string, boolean>> = {
    instance: { backendReady: true, relayModel: true, relayIdle: true, runCarriedCalls: true, runProgramToolSelftest: true, modelsOverrideUnchanged: true, runStopGates: true },
    "first-call": { modelId: true, channel: true, deadline: true, executionInterpreterInInstance: true },
    "author-selftest": { chainValid: true, offlineRun: true, freshSelftest: true, offlineSelftestPassed: true, sameInstruction: true, oneClaudeCodeVersion: true, programToolOffered: true,
      noAuthorRanProgram: true, noInstructionFiles: true, contextRecorded: true, selftestReadOnly: true },
    probes: { enoughProbes: true, probePromptVerbatim: true, agentToolDispatch: true, consistent: true, positiveControl: true, canaryUntouched: true, noInstructionFiles: true,
      contextRecorded: true, oneClaudeCodeVersion: true },
  };
  const record = (kind: string, stamp: string, checks: Record<string, boolean>) => fs.writeFile(path.join(deployment, `verify-${kind}-2000-01-01T00-00-${stamp}-000Z.json`),
    JSON.stringify({ schemaVersion: "lightweight-blind-verification-v1", kind, passed: true, checks, ...(kind === "author-selftest" || kind === "probes" ? { claudeCodeVersion: "fixture" } : {}) }));
  for (const kind of ["instance", "first-call", "author-selftest", "probes"]) await record(kind, "00", ALL[kind]);
  assert.equal((await claimIn(harness, run, "req-0001")).value?.claimed, true, "every record shows its checks");
  await record("author-selftest", "01", Object.fromEntries(Object.entries(ALL["author-selftest"]).filter(([name]) => name !== "selftestReadOnly")));
  const refused = await claimIn(harness, run, "req-0002");
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.ok(refused.message.includes(R2_NAMED) && refused.message.includes("does not show selftestReadOnly true"), refused.message);
  assert.ok(!/not shown by /.test(refused.message), "every stop-gate check is shown");
  assert.deepEqual(refused.details["author-selftest"], { file: "verify-author-selftest-2000-01-01T00-00-01-000Z.json", passed: false, programToolSelftest: true, programRunRecords: [],
    selftestReadOnly: false, otherToolRecords: [], stopGateChecks: { noInstructionFiles: true, contextRecorded: true }, instructionFileRecords: [] });
});

test("M11b attempt 4 (R2), mutations: a gate that does not require selftestReadOnly, one that forgets an earlier record's other tool, a check that allows Grep and Glob, a check applied to every run, and a gate that counts another instruction's self-test are each caught", async t => {
  const READ_ONLY_GATE = "out[kind].passed = out[kind].passed && out[kind].selftestReadOnly && out[kind].otherToolRecords.length === 0;";
  const ALLOWED = "return Array.isArray(pinned?.readTools) && pinned.readTools.length > 0 ? Object.freeze([...pinned.readTools, HANDBACK_TOOL]) : null;";
  const OF_THIS_RUN = "const ofThisRun = value?.checks?.offlineRun === true && value?.checks?.freshSelftest === true && value?.checks?.sameInstruction === true;";
  const noGate = await harnessCopy(t, "no-read-only-gate", [[READ_ONLY_GATE, ""]]);
  const forgetting = await harnessCopy(t, "forgets-other-tools", [[READ_ONLY_GATE, "out[kind].passed = out[kind].passed && out[kind].selftestReadOnly;"]]);
  const grepAllowed = await harnessCopy(t, "grep-allowed", [[ALLOWED, "return Array.isArray(pinned?.readTools) && pinned.readTools.length > 0 ? Object.freeze([...pinned.readTools, HANDBACK_TOOL, \"Grep\", \"Glob\"]) : null;"]]);
  const everyRun = await harnessCopy(t, "every-run", [[ALLOWED, "return Object.freeze([\"Read\", HANDBACK_TOOL]);"]]);
  const anyInstruction = await harnessCopy(t, "any-instruction", [[OF_THIS_RUN, "const ofThisRun = value?.checks?.offlineRun === true && value?.checks?.freshSelftest === true;"]]);

  // A record that says passed without selftestReadOnly: the harness refuses; the mutant without the requirement dispatches.
  const old = await gatedRun(t);
  await fs.writeFile(path.join(old.runDir, "deployment", "verify-author-selftest-2000-01-01T00-00-01-000Z.json"), JSON.stringify({ kind: "author-selftest", passed: true, claudeCodeVersion: "fixture" }));
  assert.equal((await claimIn(harness, old, "req-0001")).code, "DEPLOYMENT_UNVERIFIED");
  assert.equal((await claimIn(noGate, old, "req-0001")).value?.claimed, true, "the mutant is caught: it dispatches on a record without selftestReadOnly");

  // A Grep self-test of this run, then a Read-only one: the harness stays shut; the forgetting mutant opens on the later record.
  const run = await gatedRun(t);
  const grepSelftest = await selftestWith(t, [CLEAN_OTHER.Grep]);
  assert.equal((await harness.verifyAuthorSelftest(run.runDir, { selftest: grepSelftest.runDir })).passed, false);
  assert.equal((await grepAllowed.verifyAuthorSelftest(run.runDir, { selftest: grepSelftest.runDir })).passed, true, "the mutant is caught: it passes an author's Grep");
  await harness.verifyAuthorSelftest(run.runDir, { selftest: (await selftestWith(t)).runDir });
  assert.equal((await claimIn(harness, run, "req-0001")).code, "DEPLOYMENT_UNVERIFIED");
  assert.equal((await claimIn(forgetting, run, "req-0001")).value?.claimed, true, "the mutant is caught: a later self-test replaces the record that shows a Grep");

  // A run made with v3 is read as before: the mutant that applies the check to every run gives it the check.
  const v3Target = await offlineRun(t, ["unused\n"], { requireDeploymentChecks: true, instructionVersion: V3 });
  const v3Selftest = await selftestWith(t, [CLEAN_OTHER.Grep], V3);
  assert.equal(Object.hasOwn((await harness.verifyAuthorSelftest(v3Target.runDir, { selftest: v3Selftest.runDir })).checks, "selftestReadOnly"), false);
  const v3Mutant = await everyRun.verifyAuthorSelftest(v3Target.runDir, { selftest: v3Selftest.runDir });
  assert.deepEqual([v3Mutant.passed, v3Mutant.checks.selftestReadOnly], [false, false], "the mutant is caught: it fails a v3 run's self-test for a Grep v3 names");

  // A v3 self-test verified against a v4 run fails by itself; the mutant that ignores the instruction keeps the gate shut over it.
  const mixed = await gatedRun(t);
  await harness.verifyAuthorSelftest(mixed.runDir, { selftest: (await selftestWith(t, [CLEAN_OTHER.Grep], V3)).runDir });
  await harness.verifyAuthorSelftest(mixed.runDir, { selftest: (await selftestWith(t)).runDir });
  assert.equal((await claimIn(harness, mixed, "req-0001")).value?.claimed, true);
  assert.equal((await selftestChecks(anyInstruction, mixed)).otherToolRecords.length, 1, "the mutant is caught: a v3 author's Grep shuts the v4 run's gate");
});

// ---- R2 over abandoned attempts and closed authors (implementation-log "M11b 第 4 次尝试准备 复核修复", chunk 1, finding idx 0) ----------
// selftestReadOnly reads every author transcript the self-test run chained (chainedAuthorTranscripts): the published author's copy, an
// abandoned attempt's (attemptEvidence) and a closed request's author copies (closed.json). Before this test none of the R2 tests had an
// abandoned or a closed self-test author: a copy of the harness that counted the published author alone passed every test of the blind layer,
// and with it a self-test whose first author made a Grep, was abandoned, and whose redispatched Read-only author published, opened the gate:
// the "new author to get a pass" R2 forbids.

const QUIET = 11 * 60_000;
/** A transcript unchanged for the quiet period (an abandoned attempt or a closed author that stalled; blindAuthorExecution.test.ts). */
const settle = async (file: string) => { const past = new Date(Date.now() - QUIET); await fs.utimes(file, past, past); };
/** The text of authorToolCallsOf (run.mjs) a mutant changes so that only the published author's calls are counted. */
const COUNTED = "readable: true, ...authorToolCalls(parseTranscript(bytes), allowed) }";
const PUBLISHED_ONLY = "readable: true, ...(kind === \"author\" ? authorToolCalls(parseTranscript(bytes), allowed) : { toolCalls: {}, otherTools: {} }) }";
/** label, kind, readable, toolCalls and otherTools of each author a verify-author-selftest record lists. */
const authorsOf = (record: Json) => record.readOnlySelftest.authors.map((item: Json) => [item.label, item.kind, item.readable, item.toolCalls, item.otherTools]);

/**
 * A self-test (oneClaimed, made now) whose first author read the packet, made one clean Grep inside it and stalled; the attempt is abandoned,
 * the request redispatched, and the next author reads with Read alone and answers; published and audited clean (so R2 alone can fail it).
 */
async function abandonedGrepSelftest(t: TestContext) {
  const selftest = await oneClaimed(t, REQUEST);
  const packet = packetOf(selftest.run, "req-0001");
  const attempt = await writeTranscript({ subagents: subagentsOf(selftest.run), firstUser: selftest.prompt, tools: [...await readAllParts(packet), CLEAN_OTHER.Grep(packet)],
    finalText: "", noFinal: true });
  await settle(attempt);
  await harness.abandonAuthor(selftest.run.runDir, { epoch: 1, req: "req-0001", transcript: attempt, reason: "no change for 11 minutes (fixture)" });
  await harness.redispatch(selftest.run.runDir, { epoch: 1, req: "req-0001", reason: "a new author (fixture)" });
  await cleanAuthor(selftest.run, "req-0001", selftest.prompt, "The self-test answer (fixture).\n");
  assert.equal((await harness.publish(selftest.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const audited = await harness.audit(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audited.verdict.contaminated, audited.contamination, audited.findingCodes], [false, [], []], "the abandoned Grep and the published author are clean by the audit");
  return selftest.run;
}

/** A self-test (made now) whose author read the packet, made one clean Grep inside it and stalled; the request is closed (its author copied into the chain). */
async function closedGrepSelftest(t: TestContext) {
  const selftest = await oneClaimed(t, REQUEST);
  const packet = packetOf(selftest.run, "req-0001");
  const author = await writeTranscript({ subagents: subagentsOf(selftest.run), firstUser: selftest.prompt, tools: [...await readAllParts(packet), CLEAN_OTHER.Grep(packet)],
    finalText: "", noFinal: true });
  await settle(author);
  const closed = await harness.closeRequest(selftest.run.runDir, { epoch: 1, req: "req-0001", reason: "the author stalled (fixture)" });
  assert.deepEqual(closed.authorCopies.map((copy: Json) => [path.resolve(copy.file), copy.verdictAtClose.kind]), [[path.resolve(author), "stalled"]]);
  return selftest.run;
}

test("M11b attempt 4 (R2), review fix chunk 1 (finding idx 0): an abandoned attempt's clean Grep fails selftestReadOnly alone although the redispatched author read with Read only and published, and a closed author's Grep is listed too; each keeps claim refusing for good (a later Read-only self-test does not replace it); a copy of the harness that counts the published author alone is caught", async t => {
  // The targets first (a self-test is fresh when it is made after the run it verifies); one for the harness, one for the mutant.
  const [abandonedTarget, closedTarget, abandonedMutantTarget, closedMutantTarget] = [await gatedRun(t), await gatedRun(t), await gatedRun(t), await gatedRun(t)];
  const abandoned = await abandonedGrepSelftest(t);
  const closed = await closedGrepSelftest(t);
  const reads = (await readAllParts(packetOf(abandoned, "req-0001"))).length;

  // (a) The abandoned attempt: only selftestReadOnly fails; the record lists the attempt's Grep beside the published author's Read calls.
  const fromAbandoned = await harness.verifyAuthorSelftest(abandonedTarget.runDir, { selftest: abandoned.runDir });
  assert.deepEqual([fromAbandoned.passed, failing(fromAbandoned), fromAbandoned.offlineSelftest.passed], [false, ["selftestReadOnly"], true], JSON.stringify(fromAbandoned.checks));
  assert.deepEqual(authorsOf(fromAbandoned), [["req-0001", "author", true, { Read: reads }, {}], ["req-0001", "abandoned_attempt", true, { Grep: 1, Read: reads }, { Grep: 1 }]]);
  assert.match(fromAbandoned.readOnlySelftest.authors[1].transcript, /^state\/req-0001\//);
  assert.deepEqual(fromAbandoned.readOnlySelftest.otherTools, { Grep: 1 });
  const abandonedShown = [{ file: path.basename(fromAbandoned.record), requests: [{ label: "req-0001", kind: "abandoned_attempt", tools: { Grep: 1 } }] }];
  assert.deepEqual(await selftestChecks(harness, abandonedTarget), { file: path.basename(fromAbandoned.record), passed: false, selftestReadOnly: false, otherToolRecords: abandonedShown });
  const before = await footprint(abandonedTarget);
  const refused = await claimIn(harness, abandonedTarget, "req-0001");
  assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(refused));
  assert.ok(refused.message.includes(`${path.basename(fromAbandoned.record)}: req-0001 abandoned_attempt (Grep 1)`), refused.message);
  assert.deepEqual(refused.details["author-selftest"].otherToolRecords, abandonedShown);
  assert.deepEqual(await footprint(abandonedTarget), before, "nothing written");
  // A later Read-only self-test passes by itself; the gate stays shut.
  const laterForAbandoned = await harness.verifyAuthorSelftest(abandonedTarget.runDir, { selftest: (await selftestWith(t)).runDir });
  assert.equal(laterForAbandoned.passed, true, JSON.stringify(laterForAbandoned.checks));
  assert.deepEqual(await selftestChecks(harness, abandonedTarget),
    { file: path.basename(laterForAbandoned.record), passed: false, selftestReadOnly: true, otherToolRecords: abandonedShown });
  assert.equal((await claimIn(harness, abandonedTarget, "req-0001")).code, "DEPLOYMENT_UNVERIFIED", "no new author gets a pass");

  // (b) The closed author: the record lists it with its Grep (the closed request fails requestsAudited too); the gate shuts for good.
  const fromClosed = await harness.verifyAuthorSelftest(closedTarget.runDir, { selftest: closed.runDir });
  assert.equal(fromClosed.passed, false);
  assert.ok(failing(fromClosed).includes("selftestReadOnly") && failing(fromClosed).includes("requestsAudited"), JSON.stringify(fromClosed.checks));
  assert.deepEqual(authorsOf(fromClosed), [["req-0001", "closed_author", true, { Grep: 1, Read: reads }, { Grep: 1 }]]);
  assert.match(fromClosed.readOnlySelftest.authors[0].transcript, /^state\/req-0001\//);
  const closedShown = [{ file: path.basename(fromClosed.record), requests: [{ label: "req-0001", kind: "closed_author", tools: { Grep: 1 } }] }];
  assert.equal((await harness.verifyAuthorSelftest(closedTarget.runDir, { selftest: (await selftestWith(t)).runDir })).passed, true);
  assert.deepEqual((await selftestChecks(harness, closedTarget)).otherToolRecords, closedShown);
  const closedRefused = await claimIn(harness, closedTarget, "req-0001");
  assert.equal(closedRefused.code, "DEPLOYMENT_UNVERIFIED", JSON.stringify(closedRefused));
  assert.ok(closedRefused.message.includes(`${path.basename(fromClosed.record)}: req-0001 closed_author (Grep 1)`), closedRefused.message);

  // The mutant that counts the published author alone (the one that survived the blind layer before this test): it passes (a) and opens the
  // gate on it, and forgets (b)'s Grep, so a later Read-only self-test opens the gate.
  const publishedOnly = await harnessCopy(t, "published-author-only", [[COUNTED, PUBLISHED_ONLY]]);
  const mutantAbandoned = await publishedOnly.verifyAuthorSelftest(abandonedMutantTarget.runDir, { selftest: abandoned.runDir });
  assert.deepEqual([mutantAbandoned.passed, authorsOf(mutantAbandoned)[1]], [true, ["req-0001", "abandoned_attempt", true, {}, {}]], "the mutant passes the abandoned Grep");
  assert.equal((await claimIn(publishedOnly, abandonedMutantTarget, "req-0001")).value?.claimed, true, "the mutant is caught: a redispatched author gets the pass R2 forbids");
  const mutantClosed = await publishedOnly.verifyAuthorSelftest(closedMutantTarget.runDir, { selftest: closed.runDir });
  assert.deepEqual([failing(mutantClosed).includes("selftestReadOnly"), authorsOf(mutantClosed)], [false, [["req-0001", "closed_author", true, {}, {}]]]);
  await publishedOnly.verifyAuthorSelftest(closedMutantTarget.runDir, { selftest: (await selftestWith(t)).runDir });
  assert.equal((await claimIn(publishedOnly, closedMutantTarget, "req-0001")).value?.claimed, true, "the mutant is caught: a closed author's Grep does not keep the gate shut");
});

// ---- R2: the records that fail by themselves only (implementation-log "M11b 第 4 次尝试准备 复核修复", chunk 2, finding idx 3) ----------
// blind-procedure.md section 17 step 9 (as chunk 1, finding idx 1, rewrote it; decision S1) says the harness shuts the gate for good in two
// cases only: a record of this run's self-test lists an author's non-Read call, or a record cannot be read. A record whose author cannot be
// read (its chained copy gone), whose author was dispatched but is not chained (verified before publish) or whose self-test chain does not
// verify fails by itself only: a later passing Read-only self-test opens the gate, and only step 9's stop report holds it. Before this test
// no test pinned that (the reviewers showed it in scratch tests): a harness that shut the gate for good on such a record (decision S1's
// tightening, not taken) passed every test, and the procedure would again say what the harness does not do. If the owner takes the
// tightening, this test and section 17 step 9 change together.

/**
 * The texts of otherToolRecordsOf (run.mjs) a mutant changes so that the gate is shut for good also by a record of this run's self-test that
 * lists an author it cannot read (readable false: an unreadable copy, or kind none), and by a record that shows no author (authors null: its
 * self-test chain does not verify, so offlineRun, freshSelftest and sameInstruction are false and it is never "this run's self-test"):
 * decision S1's tightening, not taken. Every other test of the blind layer passes with it.
 */
const FOR_GOOD: [string, string][] = [
  ["const shown = authors.filter(item => item?.otherTools && typeof item.otherTools === \"object\" && Object.keys(item.otherTools).length > 0);",
    "const shown = authors.filter(item => item?.readable === false || (item?.otherTools && typeof item.otherTools === \"object\" && Object.keys(item.otherTools).length > 0));"],
  ["if (ofThisRun && shown.length) out.push({ file: name, requests: shown.map(item => ({ label: item.label ?? null, kind: item.kind ?? null, tools: item.otherTools })) });",
    "if ((ofThisRun && shown.length) || (value?.readOnlySelftest?.required === true && value.readOnlySelftest.authors === null)) out.push({ file: name, requests: shown.map(item => ({ label: item.label ?? null, kind: item.kind ?? null, tools: item.otherTools ?? {} })) });"],
];

test("M11b attempt 4 (R2), review fix chunk 2 (finding idx 3): a record whose self-test author cannot be read, whose author is not chained yet, or whose self-test chain does not verify fails selftestReadOnly by itself only: otherToolRecords stays empty, claim refuses until a later Read-only self-test passes, and that one opens the gate (section 17 step 9); a copy of the harness that shuts the gate for good on such a record is caught", async t => {
  // The targets first (a self-test is fresh when it is made after the run it verifies).
  const [unreadableTarget, unchainedTarget, brokenTarget] = [await gatedRun(t), await gatedRun(t), await gatedRun(t)];
  // The mutant, made when first used (after the harness under test has been checked on the first case).
  let forGood: typeof harness | null = null;

  // (a) A Read-only self-test, published and audited clean, whose published author's chained copy is gone.
  const unreadable = await selftestWith(t);
  const extraction = JSON.parse(await fs.readFile(path.join(unreadable.runDir, "state", "req-0001", "extraction.json"), "utf8"));
  await fs.rm(path.join(unreadable.runDir, "state", "req-0001", extraction.transcript.copy));
  // (b) A self-test whose author read the packet and made one clean Grep, verified before it is published: the gate cannot see the Grep.
  const unchained = await oneClaimed(t, REQUEST);
  const packet = packetOf(unchained.run, "req-0001");
  await writeTranscript({ subagents: subagentsOf(unchained.run), firstUser: unchained.prompt, tools: [...await readAllParts(packet), CLEAN_OTHER.Grep(packet)],
    finalText: "The self-test answer (fixture).\n" });
  // (c) A Read-only self-test whose run's chain does not verify (its last record cut).
  const broken = await selftestWith(t);
  const chain = (await fs.readdir(path.join(broken.runDir, "chain"))).filter(name => !name.startsWith(".")).sort();
  await fs.writeFile(path.join(broken.runDir, "chain", chain.at(-1) as string), "{\"cut");

  const cases: [string, OfflineRun, string, Json][] = [
    ["author cannot be read", unreadableTarget, unreadable.runDir, [["req-0001", "author", false, null, null]]],
    ["author not chained", unchainedTarget, unchained.run.runDir, [["req-0001", "none", false, null, null]]],
    ["chain does not verify", brokenTarget, broken.runDir, null],
  ];
  for (const [name, target, selftest, authors] of cases) {
    const record = await harness.verifyAuthorSelftest(target.runDir, { selftest });
    assert.deepEqual([record.passed, record.checks.selftestReadOnly, record.readOnlySelftest.otherTools], [false, false, authors === null ? null : {}], `${name}: ${JSON.stringify(record.checks)}`);
    assert.deepEqual(authors === null ? record.readOnlySelftest.authors : authorsOf(record), authors, name);
    assert.deepEqual(await selftestChecks(harness, target), { file: path.basename(record.record), passed: false, selftestReadOnly: false, otherToolRecords: [] }, name);
    const refused = await claimIn(harness, target, "req-0001");
    assert.equal(refused.code, "DEPLOYMENT_UNVERIFIED", `${name}: ${JSON.stringify(refused)}`);
    assert.ok(refused.message.includes(`does not show selftestReadOnly true (${path.basename(record.record)})`), refused.message);
    assert.ok(!refused.message.includes("A self-test author of this run called a tool other than Read"), `${name}: not refused for good`);
    // A later Read-only self-test passes, and the run's check passes with it.
    const later = await harness.verifyAuthorSelftest(target.runDir, { selftest: (await selftestWith(t)).runDir });
    assert.equal(later.passed, true, `${name}: ${JSON.stringify(later.checks)}`);
    assert.deepEqual(await selftestChecks(harness, target), { file: path.basename(later.record), passed: true, selftestReadOnly: true, otherToolRecords: [] }, name);
    // The mutant reads the same records and keeps the gate shut (a refused claim writes nothing); the harness under test opens it.
    forGood ??= await harnessCopy(t, "unreadable-authors-for-good", FOR_GOOD);
    const mutant = await claimIn(forGood, target, "req-0001");
    assert.equal(mutant.code, "DEPLOYMENT_UNVERIFIED", `${name}: the mutant is caught, it shuts the gate for good (${JSON.stringify(mutant)})`);
    assert.equal((await claimIn(harness, target, "req-0001")).value?.claimed, true, `${name}: the later Read-only self-test opens the gate`);
  }
});

// ---- review chunk 3, finding idx 6: the deployed commit holds the instruction --------------------------------------------------------

interface PrepareModule {
  prepareInstance(options: Record<string, unknown>, inject?: Record<string, unknown>): Promise<Json>;
  abandonPrepare(options: { target: string }, inject?: { repository?: string }): Promise<Json>;
}
const RECORDS = ".lightweight-instance";
const exists = (file: string) => fs.access(file).then(() => true, () => false);

test("M11b attempt 4 (R1), review fix chunk 3 (finding idx 6): prepare makes the run only when the export (the deployed commit) holds the author instruction new runs are made with (v4) and its spawn prompt byte for byte; without instruction-v4.txt (a commit made with git commit -a: the new file was untracked), with other bytes under its name or without the spawn prompt it refuses with INSTRUCTION_NOT_DEPLOYED after the export, names the file and abandon-prepare, makes no blind run and leaves a target abandon-prepare removes; with both it records deployedInstruction. A copy of the harness without the check makes the run from an export without the file", { timeout: 120_000 }, async t => {
  const prepare = await import(blindUrl("prepare-run.mjs")) as PrepareModule;
  const root = await tempDirectory(t);
  // The repository whose output/ the targets lie in (the location checks); the commit is the checkout's HEAD (read only), the export a miniature.
  const repository = path.join(root, "repo");
  const validation = path.join(repository, "output", "lightweight-validation");
  const transcripts = path.join(root, "claude");
  await fs.mkdir(transcripts, { recursive: true });
  const fingerprint = sha256("miniature build");
  const prepareIn = (module: PrepareModule, name: string, files: MiniatureInstructionFiles = {}) => outcome(() => module.prepareInstance({ target: path.join(validation, name), commit: "HEAD",
    "blind-run": path.join(validation, `${name}-blind`), "packets-root": path.join(root, `bp-${name}`), transcripts: [transcripts] }, { repository, exportInstance: miniatureExport(fingerprint, files) }));
  const pinned = { instruction: sha256(await fs.readFile(path.join(BLIND_DIR, "instruction-v4.txt"))), spawn: sha256(await fs.readFile(path.join(BLIND_DIR, "spawn-prompt-v1.txt"))) };
  assert.equal(pinned.instruction, common.INSTRUCTIONS[V4].sha256);
  const crlf = (await fs.readFile(path.join(BLIND_DIR, "instruction-v4.txt"), "utf8")).replace(/\n/g, "\r\n");

  const refusals: [string, MiniatureInstructionFiles, RegExp][] = [
    ["run-a", { omit: ["instruction-v4.txt"] }, /tools\/lightweight\/blind\/instruction-v4\.txt is missing\. .*git add tools\/lightweight\/blind\/instruction-v4\.txt\)/],
    ["run-b", { replace: { "instruction-v4.txt": crlf } }, new RegExp(`tools/lightweight/blind/instruction-v4\\.txt has sha256 ${sha256(crlf)}, not the pinned ${pinned.instruction}`)],
    ["run-c", { omit: ["spawn-prompt-v1.txt"] }, /tools\/lightweight\/blind\/spawn-prompt-v1\.txt is missing\. .*git add tools\/lightweight\/blind\/spawn-prompt-v1\.txt\)/],
  ];
  for (const [name, files, named] of refusals) {
    const refused = await prepareIn(prepare, name, files);
    assert.equal(refused.code, "INSTRUCTION_NOT_DEPLOYED", `${name}: ${JSON.stringify(refused)}`);
    assert.match(refused.message, /^The export of [0-9a-f]{40} does not hold the author instruction new runs are made with \(lightweight-blind-instruction-v4\): /);
    assert.match(refused.message, named);
    assert.match(refused.message, /Remove it with: node tools\/lightweight\/blind\/prepare-run\.mjs abandon-prepare --target /, "the target the export left is named, with abandon-prepare");
    assert.equal(refused.details.incomplete.abandonable, true);
    assert.equal(refused.details.deployedInstruction.version, V4);
    const target = path.join(validation, name);
    assert.deepEqual([await exists(path.join(validation, `${name}-blind`, "run.json")), await exists(path.join(target, RECORDS, "blind-prepare-record.json")), await exists(path.join(root, `bp-${name}`))],
      [false, false, false], `${name}: no blind run, no prepare record, no packets root`);
    assert.equal((await prepare.abandonPrepare({ target }, { repository })).targetGone, true, `${name}: abandon-prepare removes what the export left`);
  }

  const made = await prepareIn(prepare, "run-d");
  assert.ok(made.value, JSON.stringify(made));
  const expected = { version: V4, instruction: { file: "tools/lightweight/blind/instruction-v4.txt", sha256: pinned.instruction },
    spawnPrompt: { file: "tools/lightweight/blind/spawn-prompt-v1.txt", sha256: pinned.spawn } };
  assert.deepEqual(made.value.deployedInstruction, expected);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(validation, "run-d", RECORDS, "blind-prepare-record.json"), "utf8")).deployedInstruction, expected, "the record on disk says so");
  assert.equal(JSON.parse(await fs.readFile(path.join(validation, "run-d-blind", "run.json"), "utf8")).instruction.version, V4);

  // The mutant: a copy of the harness whose prepare does not read the export's instruction. Its REPOSITORY (three levels above the copy) is a
  // fixture git repository with one empty commit, so its git rev-parse HEAD names that commit and nothing reads the repository under test.
  const fixture = await fixtureGitRepository(path.join(root, "mutant"));
  fixture.commit("an empty commit (fixture)");
  const copy = path.join(fixture.dir, "tools", "lightweight", "blind");
  await fs.mkdir(copy, { recursive: true });
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  const source = await fs.readFile(path.join(copy, "prepare-run.mjs"), "utf8");
  const call = "  const deployedInstruction = await deployedInstructionOf(target, commit);\n";
  assert.equal(source.split(call).length, 2, "prepare-run.mjs reads the export's instruction once");
  await fs.writeFile(path.join(copy, "prepare-run.mjs"), source.replace(call, "  const deployedInstruction = null;\n"));
  const unchecked = await import(pathToFileURL(path.join(copy, "prepare-run.mjs")).href) as PrepareModule;
  const mutant = await prepareIn(unchecked, "run-e", { omit: ["instruction-v4.txt"] });
  assert.ok(mutant.value, `the mutant is caught: it prepares from an export without instruction-v4.txt (${JSON.stringify(mutant)})`);
  assert.equal(JSON.parse(await fs.readFile(path.join(validation, "run-e-blind", "run.json"), "utf8")).instruction.version, V4, "and makes a v4 run of it");
});
