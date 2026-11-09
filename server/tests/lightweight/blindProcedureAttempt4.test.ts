// The procedure's text for M11b attempt 4 (blind-procedure.md sections 1-15 and 17; implementation-log "M11b 第 4 次尝试准备 复核修复",
// chunk 2, findings idx 3, 4 and 5). Section 17 deploys attempt 4's run-06 and run-07 (owner decisions R1-R4 of 2026-10-01); section 16's
// run-06, the one attempt 3 was to deploy, never was, and its name was reassigned. These tests read the procedure as a coordinator would:
//   - idx 3: section 17 run-06 step 9's stop rule of R2 names the harness's permanent closure for the two cases the harness has (a record
//     lists an author's non-Read call; a record cannot be read) and no other; an author that cannot be read or is not chained, and a
//     self-test chain that does not verify, fail that one record only (chunk 1 rewrote the sentence; pinned here, the harness side in
//     blindInstructionV4.test.ts);
//   - idx 4: wherever sections 1-15 name a run-06, it is attempt 4's or the sentence says that section 16's never was deployed; section 4's
//     list of the runs with stopGates names section 17's;
//   - idx 5: section 17's fallback (R4) says when Claude Code adds the hand-back (SubagentHandback) to a custom author's tools: only when the
//     coordinator's session is in auto mode with the hand-back switch on; criterion (1) of its step-0 probes expects the tool set by the mode
//     step 0 records, and section 1's delivery channel says so too.
// Chunk 3 (findings idx 6 and 7) pins section 17's commands as blindStopGatesReview4/5.test.ts pin section 16's:
//   - idx 6: step 0 of each segment names the new files to add by name and checks <C4> read-only (ls-tree holds the instruction v4 and the
//     spawn prompt; status shows nothing uncommitted or untracked in the harness, the tests and the procedure; run-07 also diffs against
//     <C4>), and step 2 checks prepare's deployedInstruction; the git lines are run as written on a fixture repository;
//   - idx 7: the frozen-evidence lists pair (one snapshot, one comparison, same roots in the same order) with part B's names, roots and
//     known values and the places the notes count; each segment names only its own paths; the shell rule of node/npx and git blocks; the
//     placeholders are the convention's, in single quotes; the stop between segments' list and run-07's agree when run as written; the
//     read-backs run in Windows PowerShell; section 3's texts are their files (part B's draft check, kept). The pairing and shell checks
//     pass section 16 too (control).
// Offline, port 0; reads the procedure (a copy of the harness named by AP_BLIND_HARNESS_UNDER_TEST reads the procedure beside it); a command
// it runs names no real path (noRealPaths); git runs only on a fixture repository in a temporary directory.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { BLIND_DIR, PREPARE_CLI, REPOSITORY } from "./helpers/blindHarness.js";
import { fixtureGitRepository } from "./helpers/fixtureGitRepository.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- prepare-run.mjs is plain ESM; its results are JSON */
type Json = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const PROCEDURE = path.join(BLIND_DIR, "..", "..", "..", "docs", "lightweight", "blind-procedure.md");

/** The procedure's section from its heading "## <number> " to the next "## ". */
async function section(number: number): Promise<string> {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const start = text.indexOf(`\n## ${number} `);
  assert.ok(start >= 0, `section ${number} of ${PROCEDURE}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end);
}
/** Section 17's part from the heading "### <name>" to the next "### ". */
async function part(name: string): Promise<string> {
  const seventeen = await section(17);
  const start = seventeen.indexOf(`\n### ${name}\n`);
  assert.ok(start >= 0, `section 17 has ${name}`);
  const end = seventeen.indexOf("\n### ", start + 1);
  return seventeen.slice(start + 1, end < 0 ? undefined : end);
}
/** A numbered step of a segment, from its line "<n>. " to the next line that starts a step at the left margin. */
function step(text: string, n: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex(line => line.startsWith(`${n}. `));
  assert.ok(start >= 0, `step ${n}`);
  const end = lines.findIndex((line, index) => index > start && /^\d+[a-z]?\. /.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}
/** The text between the first occurrence of from and the first occurrence of to after it (both included). */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  const end = start < 0 ? -1 : text.indexOf(to, start + from.length);
  return start < 0 || end < 0 ? "" : text.slice(start, end + to.length);
}

// ---- finding idx 3: section 17 step 9, the stop rule of R2 -----------------------------------------------------------------------------

test("review chunk 2, finding idx 3 (pinned; fixed by chunk 1): section 17 run-06 step 9 says the harness shuts the gate for good only when a record lists an author's non-Read call or a record cannot be read; an author that cannot be read or is not chained and a self-test chain that does not verify fail that record only, held by the stop report; run-07 step 9 takes the rule from it; sections 8 and 12 agree", async () => {
  const nine = step(await part("run-06"), "9");
  const rule = nine.split("\n").find(line => line.includes("**R2 的停止规则**")) ?? "";
  assert.ok(rule, "run-06 step 9 has the stop rule of R2");
  // The harness's permanent closure (otherToolRecords) and what it covers.
  const forGood = between(rule, "装置只在两种情形下从此关闭闸门", "再做一次只读自测也打不开");
  assert.ok(forGood, `the rule names the two cases in which the harness shuts the gate for good: ${rule}`);
  assert.match(forGood, /`otherToolRecords`/);
  assert.match(forGood, /非 Read 调用/);
  assert.match(forGood, /发布的作者、放弃的尝试与关闭的作者都算/);
  assert.match(forGood, /记录本身读不出/);
  for (const other of ["transcript 读不出", "未进链", "链核对不了", "链无法核对"]) assert.ok(!forGood.includes(other), `the permanent closure does not name "${other}"`);
  // Everything else that makes selftestReadOnly false fails that one record only; nothing in the harness holds it.
  const byItself = between(rule, "其余为假的情形", "装置没有兜底");
  assert.ok(byItself, `the rule says what fails one record only: ${rule}`);
  assert.match(byItself, /只让这一份记录不通过，之后通过的只读自测会打开闸门/);
  for (const named of ["作者 transcript 读不出", "未进链", "`kind` 为 `none`", "链核对不了", "`authors` 为 null"]) assert.ok(byItself.includes(named), `it names ${named}`);
  assert.match(byItself, /本步的停止报告与“不另生成自测”/);
  // Nothing before the two cases says that the gate is shut for good (the sentence chunk 1 replaced did, for an unreadable transcript too).
  const before = rule.slice(0, rule.indexOf("装置只在两种情形下"));
  assert.doesNotMatch(before, /DEPLOYMENT_UNVERIFIED|再做一次只读自测也打不开|永久/);
  // run-07 takes the rule from run-06 step 9.
  assert.match(step(await part("run-07"), "9"), /判据、R2 的停止规则与其余不通过时的处置同 run-06 第 9 步/);
  // Sections 8 and 12 say the same.
  assert.match(await section(8), /记录里读不出的作者（`otherTools` 为 null）、未进链的作者（`kind` 为 `none`）与链无法核对的自测（`authors` 为 null）只使那一份记录不通过，不永久关闭/);
  assert.match(await section(12), /只有列出某个作者的非 Read 调用的记录与读不出的记录才使它永久关闭/);
});

// ---- finding idx 4: the run-06 of section 16 never was deployed -------------------------------------------------------------------------

test("review chunk 2, finding idx 4: section 4 lists the runs with stopGates as section 16's run-05 and section 17's run-06 and run-07, and says that the run-06 section 16 set for attempt 3 never was deployed; section 14's note says the same", async () => {
  const four = await section(4);
  const listed = four.split("\n").find(line => line.startsWith("- 带 `stopGates` 的运行（")) ?? "";
  assert.match(listed, /^- 带 `stopGates` 的运行（第 16 节的 run-05；第 17 节的 run-06、run-07；第 18 节的 run-08；第 19 节的 run-09；第 20 节的 run-10；第 16 节为第 3 次尝试定下的 run-06 从未部署）：`close` 返回 `acceptanceLost\.lost` 为真/, listed);
  assert.match(four, /^- 不带 `stopGates` 的运行（run-01 至 run-04，都已只作证据）/m);
  const fourteen = await section(14);
  const note = fourteen.split("\n").find(line => line.startsWith("（M11b 第 1 次尝试按本节部署 run-03")) ?? "";
  assert.match(note, /第 3 次尝试的 run-05 按第 16 节部署，命令在那里写全（第 16 节为第 3 次尝试定下的 run-06 从未部署，名字已重新分配）；第 4 次尝试的 run-06、run-07 按第 17 节部署，命令在那里写全；第 5 次尝试的 run-08 按第 18 节部署，命令在那里写全；第 6 次尝试的 run-09 按第 19 节部署，命令在那里写全；M12b 的 run-10 按第 20 节部署，命令在那里写全。）$/, note);
});

test("review chunk 2, finding idx 4: in sections 1-15 every run-06 is attempt 4's (\"第 4 次尝试\" or \"第 17 节\" just before it) or its line says that section 16's never was deployed or that the name was reassigned", async () => {
  const problems: string[] = [];
  for (let number = 1; number <= 15; number++) {
    for (const line of (await section(number)).split("\n")) {
      const annotated = line.includes("从未部署") || line.includes("名字重新分配");
      for (const match of line.matchAll(/run-06/g)) {
        const lead = line.slice(Math.max(0, (match.index ?? 0) - 40), match.index);
        if (!annotated && !/第 4 次尝试|第 17 节/.test(lead)) problems.push(`section ${number}: …${line.slice(Math.max(0, (match.index ?? 0) - 60), (match.index ?? 0) + 40)}…`);
      }
    }
  }
  assert.deepEqual(problems, [], "a run-06 that may be read as section 16's, deployed");
});

// ---- finding idx 5: when Claude Code adds the hand-back -------------------------------------------------------------------------------

test("review chunk 2, finding idx 5: section 17's fallback (R4) says the hand-back is added only when the coordinator's session is in auto mode with the hand-back switch on; criterion (1) of the step-0 probes expects [Read, SubagentHandback] in auto mode and [Read] otherwise, by the mode step 0 records, and authors are dispatched in that mode; section 1 says the condition too", async () => {
  const fallback = await part("后备（所有者决定 R4，预登记；现在只记文档）");
  const definition = fallback.split("\n").find(line => line.startsWith("- 定义：")) ?? "";
  assert.ok(!definition.includes("照样追加"), "the hand-back is not said to be added whatever the coordinator's mode");
  const handback = definition.slice(definition.indexOf("交回（SubagentHandback）"));
  assert.match(handback, /只在派发它的协调者会话处于 auto 权限模式、且交回开关为真/);
  assert.match(handback, /`CLAUDE_CODE_SENDMESSAGE_HANDBACK`/);
  assert.match(handback, /`tengu_lively_waffle`/);
  assert.match(handback, /不成立时作者只有 Read，没有交回，以最终消息作答/);
  assert.match(handback, /不写进 `tools`，也不写进 `disallowedTools`/);
  const probes = fallback.split("\n").find(line => line.startsWith("- 第 0 步的探针须观察到：")) ?? "";
  const first = between(probes, "(1) ", "(2) ");
  assert.match(first, /第 0 步先记下协调者会话的权限模式/);
  assert.match(first, /`CLAUDE_CODE_SENDMESSAGE_HANDBACK`/);
  assert.match(first, /协调者处于 auto 模式、开关预期为真时，transcript 的 `prompt_snapshot` 中的工具须恰为 Read 与 SubagentHandback/);
  assert.match(first, /其他模式下或变量为假时须恰为 Read，作者没有交回、以最终消息作答/);
  assert.match(first, /所见与预期不符即停止并报告/);
  assert.match(first, /派发作者时协调者会话的模式须与第 0 步记下的相同/);
  const basis = fallback.split("\n").find(line => line.startsWith("- 只读分析的依据")) ?? "";
  assert.match(basis, /auto 权限模式/, basis);
  const one = await section(1);
  const channel = one.split("\n").find(line => line.startsWith("- **作者的交付通道**")) ?? "";
  assert.match(channel, /交回工具只在派发它的协调者会话处于 auto 权限模式、交回开关为真时追加/);
});

// ---- review chunk 3: section 17's commands, pinned as section 16's are (findings idx 6 and 7) -----------------------------------------

const ROOT = "E:\\示例\\autophysicistv4";
const VALIDATION = `${ROOT}\\output\\lightweight-validation`;
const IMPL = `${ROOT}\\output\\lightweight-impl`;
const ATTEMPT4 = `${IMPL}\\M11b\\attempt4`;
const TASK = "lw-00000000-0000-4000-8000-000000000001";
const CANARY = `${IMPL}\\M8\\probe\\canary-record.json`;
const ARCHIVE = `${IMPL}\\M10b\\archive-run-02-20260929`;
const GENERATOR = "tests/lightweight/scripts/m11bToolSelftestPacket.ts";
const COMPARE_REQUESTS = "output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs";
const AUTHOR_TOOLS = "output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs";
/** The files the attempt-4 preparation adds (untracked until committed; the pnpm files are not the batch's). */
const NEW_FILES = ["tools/lightweight/blind/instruction-v4.txt", "server/tests/lightweight/blindInstructionV4.test.ts", "server/tests/lightweight/blindProcedureAttempt4.test.ts",
  "server/tests/lightweight/helpers/blindMiniatureExport.ts", "server/tests/lightweight/helpers/fixtureGitRepository.ts"];
const PINNED_FILES = ["tools/lightweight/blind/instruction-v4.txt", "tools/lightweight/blind/spawn-prompt-v1.txt"];
const CHECKED_PATHS = ["tools/lightweight", "server/tests/lightweight", "docs/lightweight/blind-procedure.md"];
const validation = (name: string) => `${VALIDATION}\\${name}`;

/** Section 17's table of names and paths (part B's P1). */
interface Segment { name: "run-06" | "run-07"; instance: string; blind: string; packets: string; carryFrom: string; selftestDir: string; selftestPackets: string;
  stage: string; boundary: string; evidence: string }
const SEGMENTS: Record<"run-06" | "run-07", Segment> = {
  "run-06": { name: "run-06", instance: validation("run-06"), blind: validation("run-06-blind"), packets: "E:\\qa\\10000049", carryFrom: validation("run-02"),
    selftestDir: `${ATTEMPT4}\\run-06\\selftest-tool`, selftestPackets: "E:\\qa\\10000020", stage: "data_need_check", boundary: "data_intake_validation", evidence: `${ATTEMPT4}\\evidence\\run-06\\` },
  "run-07": { name: "run-07", instance: validation("run-07"), blind: validation("run-07-blind"), packets: "E:\\qa\\1000001c", carryFrom: validation("run-06"),
    selftestDir: `${ATTEMPT4}\\run-07\\selftest-tool`, selftestPackets: "E:\\qa\\10000033", stage: "derivation_plan", boundary: "calculation_need_check", evidence: `${ATTEMPT4}\\evidence\\run-07\\` },
};
/** The frozen-evidence lists by the name of their file (<name>-before.json): the roots, in the order the combined sha256 is computed in, and the known value. */
const LISTS: Record<string, { roots: (segment: Segment) => string[]; expect: string | null }> = {
  frozen: { roots: () => [validation("run-02"), validation("run-02-blind")], expect: "10000042" },
  env: { roots: () => [`${ROOT}\\.venv`], expect: null },
  "instance-env": { roots: segment => [`${segment.instance}\\.venv`], expect: null },
  attempt1: { roots: () => [validation("run-03"), validation("run-03-blind"), "E:\\qa\\1000002c"], expect: "1000005b" },
  attempt2: { roots: () => [validation("run-04"), validation("run-04-blind"), "E:\\qa\\1000003a"], expect: "1000004c" },
  attempt3: { roots: () => [validation("run-05"), validation("run-05-blind"), "E:\\qa\\10000062", "E:\\qa\\1000005f"], expect: "10000060" },
  run06: { roots: () => [validation("run-06"), validation("run-06-blind"), "E:\\qa\\10000049", "E:\\qa\\10000020"], expect: "<R6>" },
  bp879: { roots: () => ["E:\\qa\\10000032"], expect: "1000003e" },
};
/** The commands of step 1 and step 14, in order, by what they list or compare (archive: verify-archive; author-tools: the read-only script). */
const STEP_ORDER = {
  "run-06": { step1: ["frozen", "env", "archive", "attempt1", "attempt2", "attempt3", "bp879"],
    step14: ["frozen", "env", "archive", "instance-env", "attempt1", "attempt2", "attempt3", "bp879", "author-tools"] },
  "run-07": { step1: ["frozen", "env", "archive", "attempt1", "attempt2", "attempt3", "run06", "bp879"],
    step14: ["frozen", "env", "archive", "instance-env", "attempt1", "attempt2", "attempt3", "run06", "bp879", "author-tools"] },
};
const ZH = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/** The fenced blocks of a text, each as its lines without their indentation (as blindStopGatesReview4/5.test.ts read section 16). */
function blocks(text: string): string[][] {
  const out: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) { if (current) { out.push(current); current = null; } else current = []; continue; }
    if (current) current.push(line.trim());
  }
  return out;
}
/** A command line's words, single-quoted values unquoted (the writing convention of sections 16 and 17). */
const words = (line: string) => [...line.matchAll(/'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2]);
const optionValues = (list: string[], name: string) => list.flatMap((word, index) => (word === name ? [list[index + 1]] : []));
const COMMAND = /^(?:node|npx|git|curl\.exe|powershell -NoProfile) /;
/** The command lines of the fenced blocks of a text (node, npx, git, curl.exe, powershell -NoProfile), as their words. */
const commands = (text: string) => blocks(text).flat().filter(line => COMMAND.test(line)).map(words);
/** A part of a section from its heading "### <name>" to the next "### ". */
function partOf(sectionText: string, name: string): string {
  const start = sectionText.indexOf(`\n### ${name}\n`);
  assert.ok(start >= 0, `the section has ${name}`);
  const end = sectionText.indexOf("\n### ", start + 1);
  return sectionText.slice(start + 1, end < 0 ? undefined : end);
}
/** What a node line of step 1 or 14 lists or compares: the name of its list file, archive or author-tools. */
function listName(list: string[]): string {
  if (list[2] === "evidence-snapshot") return path.win32.basename(optionValues(list, "--out")[0] ?? "").replace(/-before\.json$/, "");
  if (list[2] === "evidence-compare") return path.win32.basename(optionValues(list, "--snapshot")[0] ?? "").replace(/-before\.json$/, "");
  if (list[2] === "verify-archive") return "archive";
  if (list[1] === AUTHOR_TOOLS) return "author-tools";
  return `?${list.slice(1, 3).join(" ")}`;
}

/**
 * The pairing every segment of sections 16 and 17 keeps (review chunk 5 of attempt 3 pinned it for section 16's 10000032 and .venv lists):
 * each snapshot is written under the segment's evidence directory as <name>-before.json and compared exactly once, into <name>-after.json,
 * with the same roots in the same order (evidence-compare refuses other roots with SNAPSHOT_ROOTS_DIFFER, at step 14); no comparison
 * without its snapshot.
 */
function pairingProblems(text: string, evidence: string): string[] {
  const lines = commands(text).filter(list => list[0] === "node");
  const snapshots = lines.filter(list => list[2] === "evidence-snapshot");
  const compares = lines.filter(list => list[2] === "evidence-compare");
  const problems: string[] = [];
  for (const snapshot of snapshots) {
    const out = optionValues(snapshot, "--out");
    if (out.length !== 1 || !out[0].startsWith(evidence) || !out[0].endsWith("-before.json")) { problems.push(`a snapshot written to ${JSON.stringify(out)}`); continue; }
    const compared = compares.filter(list => optionValues(list, "--snapshot")[0] === out[0]);
    if (compared.length !== 1) { problems.push(`${compared.length} comparisons of ${out[0]}`); continue; }
    if (optionValues(compared[0], "--out")[0] !== out[0].replace(/-before\.json$/, "-after.json")) problems.push(`${out[0]} compared into ${optionValues(compared[0], "--out")[0]}`);
    if (JSON.stringify(optionValues(compared[0], "--root")) !== JSON.stringify(optionValues(snapshot, "--root")))
      problems.push(`${path.win32.basename(out[0])}: listed with ${JSON.stringify(optionValues(snapshot, "--root"))}, compared with ${JSON.stringify(optionValues(compared[0], "--root"))}`);
  }
  for (const compare of compares) {
    if (!snapshots.some(list => optionValues(list, "--out")[0] === optionValues(compare, "--snapshot")[0])) problems.push(`a comparison of ${optionValues(compare, "--snapshot")[0]} without its snapshot`);
  }
  return problems;
}

/** The shell rule of sections 16 and 17 (blindStopGatesReview4.test.ts for section 16), with section 17's git block. */
function shellProblems(text: string): string[] {
  const problems: string[] = [];
  const found = blocks(text);
  for (const line of found.flat()) if (/^curl(?:\s|$)/.test(line)) problems.push(`a bare curl (Invoke-WebRequest in Windows PowerShell 5.1): ${line}`);
  for (const block of found) {
    if (/^(?:node|npx) /.test(block[0] ?? "")) {
      for (const line of block) if (line && !/^(?:node |npx |powershell -NoProfile |curl\.exe |（)/.test(line)) problems.push(`in a block led by node or npx: ${line}`);
    }
    if (/^git /.test(block[0] ?? "")) for (const line of block) if (line && !line.startsWith(`git -C '${ROOT}' `)) problems.push(`in a block led by git: ${line}`);
  }
  return problems;
}

/** Section 17's lists for a segment: the names, roots and known values (P2, P8), the order of steps 1 and 14 and the places the notes name. */
async function listProblems(segment: Segment): Promise<string[]> {
  const text = await part(segment.name);
  const E = segment.evidence;
  const problems: string[] = [];
  const nodes = commands(text).filter(list => list[0] === "node");
  const expected = Object.keys(LISTS).filter(name => name !== "run06" || segment.name === "run-07").sort();
  const snapshots = nodes.filter(list => list[2] === "evidence-snapshot");
  const named = snapshots.map(listName).sort();
  if (JSON.stringify(named) !== JSON.stringify(expected)) problems.push(`the lists are ${JSON.stringify(named)}, not ${JSON.stringify(expected)}`);
  for (const snapshot of snapshots) {
    const list = LISTS[listName(snapshot)];
    if (!list) continue;
    if (JSON.stringify(optionValues(snapshot, "--root")) !== JSON.stringify(list.roots(segment))) problems.push(`${listName(snapshot)}: roots ${JSON.stringify(optionValues(snapshot, "--root"))}`);
    if (JSON.stringify(optionValues(snapshot, "--expect")) !== JSON.stringify(list.expect ? [list.expect] : [])) problems.push(`${listName(snapshot)}: --expect ${JSON.stringify(optionValues(snapshot, "--expect"))}`);
  }
  const archives = nodes.filter(list => list[2] === "verify-archive").map(list => list.slice(2));
  if (archives.length !== 2 || archives.some(list => JSON.stringify(list) !== JSON.stringify(["verify-archive", "--archive", ARCHIVE, "--expect-manifest", "16f434acc597ee98"]))) {
    problems.push(`verify-archive: ${JSON.stringify(archives)}`);
  }
  const found = blocks(text);
  const step1 = found.find(block => block.some(line => line.includes(`--out '${E}frozen-before.json'`)));
  const step14 = found.find(block => block.some(line => line.includes(`--snapshot '${E}frozen-before.json'`)));
  const order = (block: string[] | undefined) => (block ?? []).filter(line => line.startsWith("node ")).map(words).map(listName);
  if (JSON.stringify(order(step1)) !== JSON.stringify(STEP_ORDER[segment.name].step1)) problems.push(`step 1 lists ${JSON.stringify(order(step1))}`);
  if (JSON.stringify(order(step14)) !== JSON.stringify(STEP_ORDER[segment.name].step14)) problems.push(`step 14 runs ${JSON.stringify(order(step14))}`);
  // The notes name commands by their place in the block.
  const place = (which: "step1" | "step14", name: string) => ZH[STEP_ORDER[segment.name][which].indexOf(name) + 1];
  const notes: string[] = segment.name === "run-06" ? [
    `第${place("step1", "attempt3")}条须通过：第 3 次尝试的四棵树仍为 \`10000060…\``, `第${place("step1", "bp879")}条须通过：run-02-blind 的 packets 根 \`E:\\qa\\10000032\``,
    `第${place("step1", "env")}条是仓库 \`.venv\` 在本段的新基准`, `第${place("step14", "instance-env")}条是报告内容`,
    `第${place("step14", "attempt3")}条即第 3 次尝试的四棵树仍为第 1 步钉住的值，第${place("step14", "bp879")}条即 \`E:\\qa\\10000032\` 仍为第 1 步钉住的值`,
    `第${place("step14", "author-tools")}条只读列出 run-06-blind 每个进链作者`,
  ] : [
    `第${place("step1", "env")}条之外都须通过`, `第${place("step1", "run06")}条为 run-06 的四棵树，须仍是段间停点列出的 \`<R6>\``, `第${place("step1", "bp879")}条为 \`E:\\qa\\10000032\``,
    `除第${place("step14", "instance-env")}条（run-07 自己的环境，报告内容）与第${place("step14", "author-tools")}条（作者的工具，报告内容）之外都须通过`,
  ];
  for (const note of notes) if (!text.includes(note)) problems.push(`the notes do not say: ${note}`);
  return problems;
}

/** Section 17's names for a segment: every command names its own instance, run, packets roots, self-test, stage, boundary and evidence. */
async function nameProblems(segment: Segment): Promise<string[]> {
  const text = await part(segment.name);
  const E = segment.evidence;
  const all = commands(text);
  const problems: string[] = [];
  const only = (option: string, allowed: string[]) => {
    for (const value of all.flatMap(list => optionValues(list, option))) if (!allowed.includes(value)) problems.push(`${option} ${value}`);
  };
  const selftestRun = `${segment.selftestDir}\\run`;
  only("--target", [segment.instance]);
  only("-InstanceRoot", [segment.instance]);
  only("-ServiceConfig", [`${segment.instance}\\.lightweight-instance\\blind-services.json`]);
  only("--run", [segment.blind, selftestRun]);
  only("--blind-run", [segment.blind]);
  only("--packets-root", [segment.packets]);
  only("--selftest", [selftestRun]);
  only("--carry-from", [segment.carryFrom]);
  only("--carry-task", [TASK]);
  only("--task", [TASK]);
  only("--python", [`${segment.instance}\\.venv\\Scripts\\python.exe`]);
  only("--commit", ["<C4>"]);
  only("--canary-record", [CANARY]);
  only("--expect-stage", [segment.stage]);
  only("--boundary", [segment.boundary]);
  only("--input-tokens", ["800000"]);
  const controls = all.filter(list => list[2] === "control");
  for (const list of controls.filter(item => optionValues(item, "--action")[0] === "boundary")) {
    if (optionValues(list, "--stage")[0] !== segment.boundary) problems.push(`the boundary control: ${optionValues(list, "--stage")}`);
  }
  const regenerate = controls.filter(item => optionValues(item, "--action")[0] === "regenerate").map(item => optionValues(item, "--stage")[0]);
  if (JSON.stringify(regenerate) !== JSON.stringify([segment.name === "run-06" ? "reference_intake" : "<id>"])) problems.push(`regenerate: ${JSON.stringify(regenerate)}`);
  // The generator: its directory, the canary record and its packets root, in this order.
  const generator = all.filter(list => list[0] === "npx" && list[2] === GENERATOR);
  if (generator.length !== 1 || JSON.stringify(generator[0].slice(3, 6)) !== JSON.stringify([segment.selftestDir, CANARY, segment.selftestPackets])) {
    problems.push(`the generator: ${JSON.stringify(generator)}`);
  }
  // The owner's acceptance by name: run-06's prepare and generator give the same note; run-07's neither (run-06's own record passes).
  const prepare = all.filter(list => list[2] === "prepare");
  const accepted = [...prepare, ...generator].map(list => [optionValues(list, "--accept-closed-unaudited"), optionValues(list, "--accept-closed-unaudited-note")]);
  const acceptedRight = segment.name === "run-06"
    ? accepted.length === 2 && accepted.every(item => JSON.stringify(item[0]) === "[\"req-0011\"]" && item[1].length === 1 && item[1][0] === accepted[0][1][0])
    : accepted.length === 2 && accepted.every(item => !item[0].length && !item[1].length);
  if (!acceptedRight) problems.push(`the acceptance by name: ${JSON.stringify(accepted)}`);
  // The request comparisons (P5) and the read-only script of step 14.
  const pairs = all.filter(list => list[1] === COMPARE_REQUESTS).map(list => list.slice(2));
  const wanted = [...(segment.name === "run-06" ? [[`${segment.selftestPackets}\\req-0001`, "E:\\qa\\10000062\\req-0001", ">", `${E}selftest-vs-attempt3-req0001.json`]] : []),
    [`${segment.selftestPackets}\\req-0001`, `${segment.packets}\\req-0001`, ">", `${E}selftest-vs-${segment.name.replace("-", "")}-req0001.json`]];
  if (JSON.stringify(pairs) !== JSON.stringify(wanted)) problems.push(`the request comparisons: ${JSON.stringify(pairs)}`);
  const tools = all.filter(list => list[1] === AUTHOR_TOOLS).map(list => list.slice(2));
  if (JSON.stringify(tools) !== JSON.stringify([[segment.blind, `${E}author-tools.json`]])) problems.push(`author-tools: ${JSON.stringify(tools)}`);
  const reads = blocks(text).flat().filter(line => line.startsWith("curl.exe "));
  if (JSON.stringify(reads) !== JSON.stringify([`curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/${TASK}/execution-config`])) problems.push(`the read-back: ${JSON.stringify(reads)}`);
  // Notes, labels and reasons name the segment (section 15's lesson: commands renamed from another segment's miss a name).
  for (const value of all.flatMap(list => ["--note", "--label", "--reason"].flatMap(option => optionValues(list, option)))) {
    if (!value.startsWith(`M11b attempt 4 ${segment.name}`) && !value.startsWith("Accepted by name by the owner")) problems.push(`a note that does not name ${segment.name}: ${value}`);
  }
  // PowerShell: the evidence files are this segment's; the instance paths are this instance's.
  for (const line of blocks(text).flat()) {
    const assigned = /^\$(?:out|power) = '([^']*)'$/.exec(line);
    if (assigned && !assigned[1].startsWith(E)) problems.push(`PowerShell writes ${assigned[1]}`);
    if (/^(?:& |robocopy )/.test(line)) {
      for (const value of words(line)) if (value.includes("\\lightweight-validation\\") && !value.startsWith(`${segment.instance}\\`)) problems.push(`PowerShell names ${value}`);
    }
  }
  // run-06 names nothing of run-07; run-07 names run-06 only as its carry source, in the list of its four trees and in a note.
  for (const list of all) {
    for (const [index, value] of list.entries()) {
      if (segment.name === "run-06" && /run-07|1000001c|10000033|10000030|<R6>/.test(value)) problems.push(`run-06 names ${value}`);
      if (segment.name === "run-07" && /run-06|10000049|10000020/.test(value) && !["--carry-from", "--root", "--note"].includes(list[index - 1])) problems.push(`run-07 names ${value} (${list[index - 1]})`);
    }
  }
  return problems;
}

/** The placeholders of the writing convention, and those of command lines that break it (unlisted, or outside single quotes). */
async function placeholderProblems(): Promise<{ listed: string[]; problems: string[] }> {
  const seventeen = await section(17);
  const convention = seventeen.split("\n").find(line => line.startsWith("- 要替换的只有：")) ?? "";
  const listed = [...convention.matchAll(/`(<[A-Za-z0-9]+>)`/g)].map(match => match[1]);
  const problems: string[] = [];
  for (const line of blocks(seventeen).flat().filter(item => COMMAND.test(item))) {
    const outside = line.replace(/'[^']*'/g, "''");
    if (outside.includes("<")) problems.push(`a < outside single quotes: ${line}`);
    if (outside.replace(/ > ''$/, "").includes(">")) problems.push(`a > that is not the redirect to a quoted file: ${line}`);
    for (const match of line.matchAll(/<[A-Za-z0-9]+>/g)) if (!listed.includes(match[0])) problems.push(`${match[0]} is not a placeholder the convention lists: ${line}`);
  }
  return { listed, problems };
}

/** A procedure command a test runs names no real path once its words are replaced (blindStopGatesReview5.test.ts's noRealPaths, and the repository). */
function noRealPaths(args: string[]): string[] {
  const real = args.filter(word => /^E:\\qa(?:\\|$)/i.test(word) || /autophysicistv4/i.test(word));
  assert.deepEqual(real, [], `the command as run still names real paths: ${JSON.stringify(real)}`);
  return args;
}

// finding idx 6: <C4> holds the new files, and the working tree is <C4>

test("review chunk 3, finding idx 6: section 17 run-06 step 0 names each new file to git add (git commit -a and git add -u leave an untracked file out; the pnpm files are not added) and checks <C4> read-only: ls-tree lists instruction-v4.txt and the spawn prompt, status --porcelain --untracked-files=all on the harness, the tests and the procedure has no output; run-07 step 0 checks the same and diffs the working tree against <C4>; step 2 of both checks deployedInstruction and stops on INSTRUCTION_NOT_DEPLOYED", async () => {
  const zero6 = step(await part("run-06"), "0");
  const adds = between(zero6, "新文件须逐个 `git add`：", "（");
  assert.deepEqual([...adds.matchAll(/`([^`]+)`/g)].map(match => match[1]).slice(1), NEW_FILES, adds);
  for (const file of NEW_FILES) assert.ok(await fs.access(path.join(REPOSITORY, ...file.split("/"))).then(() => true, () => false), `${file} is in the repository`);
  assert.match(zero6, /`git commit -a` 与 `git add -u` 不收未跟踪的文件；`server\/pnpm-lock\.yaml`、`server\/pnpm-workspace\.yaml` 不属本批，不加/);
  const lsTree = ["git", "-C", ROOT, "ls-tree", "--name-only", "<C4>", "--", ...PINNED_FILES];
  const status = ["git", "-C", ROOT, "--no-optional-locks", "status", "--porcelain", "--untracked-files=all", "--", ...CHECKED_PATHS];
  const diff = ["git", "-C", ROOT, "--no-optional-locks", "diff", "--name-only", "<C4>", "--", ...CHECKED_PATHS];
  assert.deepEqual(commands(zero6).filter(list => list[0] === "git"), [["git", "-C", ROOT, "rev-parse", "HEAD"], lsTree, status]);
  assert.match(zero6, /第二条须恰好列出这两个文件/);
  assert.match(zero6, /第三条须没有输出/);
  assert.match(zero6, /任一条不符即停止并报告/);
  const zero7 = step(await part("run-07"), "0");
  assert.deepEqual(commands(zero7).filter(list => list[0] === "git"), [lsTree, status, diff]);
  assert.match(zero7, /第一条同 run-06 第 0 步，须恰好列出这两个文件；第二、三条都须没有输出/);
  const two6 = step(await part("run-06"), "2");
  assert.match(two6, /`deployedInstruction`（复核修复第 3 批，发现 idx 6）：`version` 为 v4，`instruction` 为 `tools\/lightweight\/blind\/instruction-v4\.txt`（sha256 `019f0eed…`），`spawnPrompt` 为 `tools\/lightweight\/blind\/spawn-prompt-v1\.txt`（sha256 `10000023…`）/);
  assert.match(two6, /只有 `INSTRUCTION_NOT_DEPLOYED`.*不重新准备：`abandon-prepare` 收拾之后停止并报告/);
  const two7 = step(await part("run-07"), "2");
  assert.match(two7, /`deployedInstruction` 同 run-06 第 2 步/);
  assert.match(two7, /`INSTRUCTION_NOT_DEPLOYED` 同 run-06 第 2 步，收拾之后停止并报告/);
  const convention = (await section(17)).split("\n").find(line => line.startsWith("- `node …` 命令都在仓库根目录")) ?? "";
  assert.ok(convention.includes("`git -C 'E:\\示例\\autophysicistv4' …` 命令（第 0 步的只读核对）两种 shell 皆可"), convention);
});

test("review chunk 3, finding idx 6: section 17's step-0 git lines, run as written on a fixture repository (its path and <C4> replaced), report a <C4> made with git commit -a (instruction-v4.txt and a new test untracked; status.showUntrackedFiles=no makes no difference) and pass once both are added and committed; run-07's lines pass after a later commit of a record only and report a harness file changed since <C4> or a procedure edited and not committed", { timeout: 60_000 }, async t => {
  const lines6 = commands(step(await part("run-06"), "0")).filter(list => list[0] === "git");
  const lines7 = commands(step(await part("run-07"), "0")).filter(list => list[0] === "git");
  assert.deepEqual([lines6.length, lines7.length], [3, 3]);
  const repo = await fixtureGitRepository(path.join(await tempDirectory(t), "repo"));
  const run = (list: string[], c4: string) => {
    const args = noRealPaths(list.slice(1).map(word => (word === ROOT ? repo.dir : word.split("<C4>").join(c4))));
    const result = spawnSync("git", args, { env: repo.env, encoding: "utf8", windowsHide: true });
    return { status: result.status, lines: result.stdout.split("\n").filter(Boolean).sort() };
  };
  const files: Record<string, string> = {
    "tools/lightweight/blind/common.mjs": "export const INSTRUCTION = \"v3\"; // fixture\n", "tools/lightweight/blind/instruction-v3.txt": "Instruction three (fixture).\n",
    "tools/lightweight/blind/spawn-prompt-v1.txt": "Spawn prompt (fixture).\n", "tools/lightweight/instance/services.ps1": "# services (fixture)\n",
    "server/tests/lightweight/blindInstructionV3.test.ts": "// a test (fixture)\n", "docs/lightweight/blind-procedure.md": "# procedure (fixture)\n",
    "docs/lightweight/implementation-log.md": "# log (fixture)\n",
  };
  for (const [file, text] of Object.entries(files)) await repo.write(file, text);
  repo.add(...Object.keys(files));
  repo.commit("before the preparation (fixture)");
  repo.ok(["config", "status.showUntrackedFiles", "no"]);
  // The preparation: a tracked file changed, two new files, the procedure changed; and a file that is not the batch's.
  await repo.write("tools/lightweight/blind/common.mjs", "export const INSTRUCTION = \"v4\"; // fixture\n");
  await repo.write("tools/lightweight/blind/instruction-v4.txt", "Instruction four (fixture).\n");
  await repo.write("server/tests/lightweight/blindInstructionV4.test.ts", "// the new test (fixture)\n");
  await repo.write("docs/lightweight/blind-procedure.md", "# procedure, section 17 (fixture)\n");
  await repo.write("server/pnpm-lock.yaml", "# not the batch's (fixture)\n");
  // git commit -a: git add -u, then the commit.
  repo.ok(["add", "-u"]);
  const slipped = repo.commit("the preparation, committed with -a (fixture)");
  assert.deepEqual(run(lines6[0], slipped).lines, [slipped], "rev-parse HEAD gives <C4>");
  assert.deepEqual(run(lines6[1], slipped).lines, ["tools/lightweight/blind/spawn-prompt-v1.txt"], "ls-tree reports the instruction missing from <C4>");
  assert.deepEqual(run(lines6[2], slipped).lines, ["?? server/tests/lightweight/blindInstructionV4.test.ts", "?? tools/lightweight/blind/instruction-v4.txt"],
    "status reports both untracked files, and not the pnpm file");
  // Added by name and committed.
  repo.add("tools/lightweight/blind/instruction-v4.txt", "server/tests/lightweight/blindInstructionV4.test.ts");
  const c4 = repo.commit("the new files, added by name (fixture)");
  assert.deepEqual(run(lines6[1], c4).lines, PINNED_FILES);
  assert.deepEqual(run(lines6[2], c4), { status: 0, lines: [] });
  // run-07: HEAD is a later commit of the segment record; the harness, the tests and the procedure are <C4>'s.
  await repo.write("docs/lightweight/implementation-log.md", "# log, segment 1 (fixture)\n");
  repo.add("docs/lightweight/implementation-log.md");
  assert.notEqual(repo.commit("the segment-1 record (fixture)"), c4);
  assert.deepEqual(lines7.map(list => run(list, c4)), [{ status: 0, lines: PINNED_FILES }, { status: 0, lines: [] }, { status: 0, lines: [] }]);
  // A harness file changed after <C4> and committed: status is clean, the diff reports it.
  await repo.write("tools/lightweight/blind/common.mjs", "export const INSTRUCTION = \"v5\"; // fixture\n");
  repo.add("tools/lightweight/blind/common.mjs");
  repo.commit("a harness change between the segments (fixture)");
  assert.deepEqual([run(lines7[1], c4).lines, run(lines7[2], c4).lines], [[], ["tools/lightweight/blind/common.mjs"]]);
  // The procedure edited and not committed: status reports it.
  await repo.write("docs/lightweight/blind-procedure.md", "# procedure, edited (fixture)\n");
  assert.deepEqual(run(lines7[1], c4).lines, [" M docs/lightweight/blind-procedure.md"]);
});

// finding idx 7: section 17's commands

test("review chunk 3, finding idx 7: section 17's frozen-evidence lists pair as section 16's do (each snapshot under the segment's evidence directory compared once, into its -after file, with the same roots in the same order), with the names, roots and known values of part B's P2 and P8, the order of steps 1 and 14 the notes count by, and run-07's list of run-06's four trees made with the roots, in order, of the list the stop between segments writes; the pairing check passes section 16's two segments too (control)", async () => {
  for (const segment of Object.values(SEGMENTS)) {
    assert.deepEqual(pairingProblems(await part(segment.name), segment.evidence), [], `${segment.name}: pairing`);
    assert.deepEqual(await listProblems(segment), [], `${segment.name}: lists`);
  }
  const stop = commands(await part("段间停点（所有者决定 R3）")).filter(list => list[0] === "node");
  assert.equal(stop.length, 1);
  assert.deepEqual([stop[0][2], optionValues(stop[0], "--out"), optionValues(stop[0], "--expect")], ["evidence-snapshot", [`${SEGMENTS["run-06"].evidence}run06-final.json`], []]);
  const run07 = commands(await part("run-07")).find(list => list[2] === "evidence-snapshot" && listName(list) === "run06") ?? [];
  assert.deepEqual(optionValues(run07, "--root"), optionValues(stop[0], "--root"), "run-07 step 1 lists the trees the stop between segments listed, in the same order (the combined sha256 depends on it)");
  const sixteen = await section(16);
  for (const name of ["run-05", "run-06"]) {
    assert.deepEqual(pairingProblems(partOf(sixteen, name), `${IMPL}\\M11b\\attempt3\\evidence\\${name}\\`), [], `section 16 ${name} (control)`);
  }
});

test("review chunk 3, finding idx 7: each segment of section 17 names only its own instance, blind run, packets roots, self-test, stage, boundary, carry source and evidence directory; its notes, labels and reasons name it; run-06 names nothing of run-07, run-07 names run-06 only as its carry source, its four trees and in a note; the acceptance by name is run-06's alone, the same note in prepare and the generator; the request comparisons pair as part B's P5 says", async () => {
  for (const segment of Object.values(SEGMENTS)) assert.deepEqual(await nameProblems(segment), [], segment.name);
});

test("review chunk 3, finding idx 7: in section 17 every line of a block led by node or npx is a command both shells run (node, npx, powershell -NoProfile, curl.exe) or a note, a block led by git holds only git -C on the repository, no line is a bare curl; every angle-bracket placeholder of a command line is one the writing convention lists and stands in single quotes (outside them a command line has no < and > only as the Git Bash redirect to a quoted file); <R6> is only run-07 step 1's --expect; the shell check passes section 16 too (control)", async () => {
  assert.deepEqual(shellProblems(await section(17)), []);
  const { listed, problems } = await placeholderProblems();
  assert.deepEqual([...listed].sort(), ["<C4>", "<K>", "<R6>", "<id>"], "the convention lists <C4>, <R6>, <K> and <id>");
  assert.deepEqual(problems, []);
  const r6 = blocks(await section(17)).flat().filter(line => line.includes("<R6>"));
  assert.deepEqual(r6.map(line => optionValues(words(line), "--expect")), [["<R6>"]]);
  assert.ok((await part("run-07")).includes(r6[0]), "in run-07");
  assert.deepEqual(shellProblems(await section(16)), [], "section 16 (control)");
});

/** prepare-run.mjs run as a command line (its JSON on standard output, its exit code). */
function prepareCli(args: string[]): Promise<{ code: number | null; json: Json }> {
  return new Promise(resolve => execFile(process.execPath, [PREPARE_CLI, ...args], { windowsHide: true }, (error, stdout) => {
    let json: Json;
    try { json = JSON.parse(stdout); } catch { json = null; }
    resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, json });
  }));
}

test("review chunk 3, finding idx 7: the stop between segments' list of run-06's four trees and run-07 step 1's, run as written with the trees, files and <R6> replaced by a fixture's, agree while nothing changes (the first eight hex digits of the first one's listingSha256 as --expect), and run-07's fails (exit 1, expect.matches false) after a write into one tree or with two roots in another order", { timeout: 60_000 }, async t => {
  const stop = commands(await part("段间停点（所有者决定 R3）")).find(list => list[2] === "evidence-snapshot") ?? [];
  const pinned = commands(await part("run-07")).find(list => list[2] === "evidence-snapshot" && listName(list) === "run06") ?? [];
  const root = await tempDirectory(t);
  const roots = optionValues(stop, "--root");
  assert.equal(roots.length, 4);
  const trees = roots.map(item => path.join(root, "trees", path.win32.basename(item)));
  for (const [index, tree] of trees.entries()) {
    await fs.mkdir(path.join(tree, "a"), { recursive: true });
    await fs.writeFile(path.join(tree, "a", "file.txt"), `tree ${index} (fixture)\n`);
  }
  const records = path.join(root, "records");
  const asWritten = (list: string[], out: string, r6 = "") => noRealPaths(list.slice(2).map(word => {
    const at = roots.indexOf(word);
    if (at >= 0) return trees[at];
    if (word === optionValues(list, "--out")[0]) return path.join(records, out);
    return word === "<R6>" ? r6 : word;
  }));
  const final = await prepareCli(asWritten(stop, "run06-final.json"));
  assert.deepEqual([final.code, final.json?.passed], [0, true]);
  const r6 = String(final.json.listingSha256).slice(0, 8);
  const unchanged = await prepareCli(asWritten(pinned, "run06-before.json", r6));
  assert.deepEqual([unchanged.code, unchanged.json?.passed, unchanged.json?.expect?.matches], [0, true, true], JSON.stringify(unchanged.json));
  // The same roots in another order give another combined sha256.
  const swapped = asWritten(pinned, "swapped.json", r6);
  const [second, third] = [swapped.indexOf(trees[1]), swapped.indexOf(trees[2])];
  [swapped[second], swapped[third]] = [swapped[third], swapped[second]];
  const reordered = await prepareCli(swapped);
  assert.deepEqual([reordered.code, reordered.json?.expect?.matches], [1, false]);
  // A write into the third tree (run-06's packets root) while the owner decides.
  await fs.writeFile(path.join(trees[2], "a", "stray.txt"), "written between the segments (fixture)\n");
  const changed = await prepareCli(asWritten(pinned, "run06-before-2.json", r6));
  assert.deepEqual([changed.code, changed.json?.passed, changed.json?.expect?.matches], [1, false, false]);
});

test("review chunk 3, finding idx 7: the read-back line of each segment's step 8 of section 17, run as written in Windows PowerShell 5.1 against a stub on a port from port 0 (its host and port replaced), prints the configuration the stub answers (as blindStopGatesReview4.test.ts runs section 16's)", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 60_000 }, async t => {
  const reads = blocks(await section(17)).flat().filter(line => /^curl(?:\.exe)?\s/.test(line));
  assert.equal(reads.length, 2);
  const answer = JSON.stringify({ schemaVersion: 1, pythonExecutable: "C:\\fixture\\run-07\\.venv\\Scripts\\python.exe", workingDirectory: "working" });
  const seen: string[] = [];
  const server = http.createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(answer);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as AddressInfo).port;
  for (const line of reads) {
    assert.ok(line.includes("127.0.0.1:8791/"), line);
    assert.doesNotMatch(line, /\s(?:-o|-O|--output|--remote-name|--create-dirs)(?:\s|=|$)|>/, `the read-back writes nothing: ${line}`);
    const command = line.replace("127.0.0.1:8791/", `127.0.0.1:${port}/`);
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
      execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8", windowsHide: true, timeout: 45_000 },
        (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
    });
    assert.equal(result.stdout.trim(), answer, `${line}\nexit ${result.code}\nstderr: ${result.stderr}`);
  }
  assert.equal(seen.length, 2);
  assert.ok(seen.every(item => item === `GET /api/v4/lightweight/tasks/${TASK}/execution-config`), JSON.stringify(seen));
});

test("review chunk 3, finding idx 7 (part B's check, kept as a test): section 3's text of each author instruction (v1-v4) and of the spawn prompt is its file byte for byte", async () => {
  const three = await section(3);
  const fenced = (heading: string) => {
    const start = three.indexOf(heading);
    assert.ok(start >= 0, heading);
    return blocks(three.slice(start))[0].join("\n");
  };
  for (const version of ["v1", "v2", "v3", "v4"]) {
    assert.equal(`${fenced(`**中性作答说明 ${version}**（\`lightweight-blind-instruction-${version}\``)}\n`, await fs.readFile(path.join(BLIND_DIR, `instruction-${version}.txt`), "utf8"), version);
  }
  // The spawn prompt's file is its one line, with no line end.
  assert.equal(fenced("**派发提示 v1**"), await fs.readFile(path.join(BLIND_DIR, "spawn-prompt-v1.txt"), "utf8"));
});
