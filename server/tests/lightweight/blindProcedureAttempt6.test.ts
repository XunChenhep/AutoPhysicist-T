// The procedure's text for M11b attempt 6 (blind-procedure.md section 19; implementation-log "M11b 第 6 次尝试准备"). Section 19 deploys
// run-09, carried from attempt 4's run-06, for stages 13-16 (owner decisions S1-S3 and consent T1 of 2026-10-02: the subagent stall limit
// CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS=5400000 in X:\.claude\settings.local.json, after attempts 4 and 5 stopped when Claude Code's stall
// watchdog aborted a long author answer). The tests pin section 19 as blindProcedureAttempt5.test.ts pins section 18: the frozen-evidence
// lists (with attempt 5's run-08 trees, 10000001), the names, the shell rule and placeholders, new packets roots, the S2 reminder, step 0
// (with the stall limit), step 2a against attempt 5's run-08 req-0001, step 12's silences, the completion rule and the read-back.
// Offline, port 0; reads the procedure; a command it runs names no real path.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import test from "node:test";
import { BLIND_DIR } from "./helpers/blindHarness.js";

const PROCEDURE = path.join(BLIND_DIR, "..", "..", "..", "docs", "lightweight", "blind-procedure.md");

/** The procedure's section from its heading "## <number> " to the next "## ". */
async function section(number: number): Promise<string> {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const start = text.indexOf(`\n## ${number} `);
  assert.ok(start >= 0, `section ${number} of ${PROCEDURE}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end);
}
/** Section 18's part from the heading "### <name>" to the next "### ". */
async function part(name: string): Promise<string> {
  const eighteen = await section(19);
  const start = eighteen.indexOf(`\n### ${name}\n`);
  assert.ok(start >= 0, `section 18 has ${name}`);
  const end = eighteen.indexOf("\n### ", start + 1);
  return eighteen.slice(start + 1, end < 0 ? undefined : end);
}
/** A numbered step, from its line "<n>. " to the next line that starts a step at the left margin. */
function step(text: string, n: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex(line => line.startsWith(`${n}. `));
  assert.ok(start >= 0, `step ${n}`);
  const end = lines.findIndex((line, index) => index > start && /^\d+[a-z]?\. /.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

const ROOT = "E:\\示例\\autophysicistv4";
const VALIDATION = `${ROOT}\\output\\lightweight-validation`;
const IMPL = `${ROOT}\\output\\lightweight-impl`;
const ATTEMPT6 = `${IMPL}\\M11b\\attempt6`;
const TASK = "lw-00000000-0000-4000-8000-000000000001";
const CANARY = `${IMPL}\\M8\\probe\\canary-record.json`;
const ARCHIVE = `${IMPL}\\M10b\\archive-run-02-20260929`;
const GENERATOR = "tests/lightweight/scripts/m11bToolSelftestPacket.ts";
const COMPARE_REQUESTS = "output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs";
const AUTHOR_TOOLS = "output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs";
const validation = (name: string) => `${VALIDATION}\\${name}`;

/** Section 18's table of names and paths. */
const RUN = {
  instance: validation("run-09"), blind: validation("run-09-blind"), packets: "E:\\qa\\10000008", carryFrom: validation("run-06"),
  selftestDir: `${ATTEMPT6}\\run-09\\selftest-tool`, selftestPackets: "E:\\qa\\1000004b", spareSelftestPackets: "E:\\qa\\1000001e",
  stage: "derivation_plan", boundary: "calculation_need_check", evidence: `${ATTEMPT6}\\evidence\\run-09\\`,
};
/** The frozen-evidence lists by the name of their file (<name>-before.json): the roots, in the order the combined sha256 is computed in, and the known value. */
const LISTS: Record<string, { roots: string[]; expect: string | null }> = {
  frozen: { roots: [validation("run-02"), validation("run-02-blind")], expect: "10000042" },
  env: { roots: [`${ROOT}\\.venv`], expect: null },
  "instance-env": { roots: [`${RUN.instance}\\.venv`], expect: null },
  attempt1: { roots: [validation("run-03"), validation("run-03-blind"), "E:\\qa\\1000002c"], expect: "1000005b" },
  attempt2: { roots: [validation("run-04"), validation("run-04-blind"), "E:\\qa\\1000003a"], expect: "1000004c" },
  attempt3: { roots: [validation("run-05"), validation("run-05-blind"), "E:\\qa\\10000062", "E:\\qa\\1000005f"], expect: "10000060" },
  run06: { roots: [validation("run-06"), validation("run-06-blind"), "E:\\qa\\10000049", "E:\\qa\\10000020"], expect: "10000041" },
  run07: { roots: [validation("run-07"), validation("run-07-blind"), "E:\\qa\\1000001c", "E:\\qa\\10000033"], expect: "10000005" },
  run08: { roots: [validation("run-08"), validation("run-08-blind"), "E:\\qa\\10000047", "E:\\qa\\10000065"], expect: "10000001" },
  bp879: { roots: ["E:\\qa\\10000032"], expect: "1000003e" },
};
const STEP1 = ["frozen", "env", "archive", "attempt1", "attempt2", "attempt3", "run06", "run07", "run08", "bp879"];
const STEP14 = ["frozen", "env", "archive", "instance-env", "attempt1", "attempt2", "attempt3", "run06", "run07", "run08", "bp879", "author-tools"];
const ZH = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"];

/** The fenced blocks of a text, each as its lines without their indentation. */
function blocks(text: string): string[][] {
  const out: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) { if (current) { out.push(current); current = null; } else current = []; continue; }
    if (current) current.push(line.trim());
  }
  return out;
}
/** A command line's words, single-quoted values unquoted (the writing convention of sections 16-18). */
const words = (line: string) => [...line.matchAll(/'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2]);
const optionValues = (list: string[], name: string) => list.flatMap((word, index) => (word === name ? [list[index + 1]] : []));
const COMMAND = /^(?:node|npx|git|curl\.exe|powershell -NoProfile) /;
/** The node and npx commands written as code spans in the prose (the rotation's begin of step 12, abandon-prepare of step 2). */
const inline = (text: string) => [...text.matchAll(/`((?:node|npx) [^`]+)`/g)].map(match => match[1]);
const commands = (text: string) => [...blocks(text).flat(), ...inline(text)].filter(line => COMMAND.test(line)).map(words);
/** What a node line of step 1 or 14 lists or compares: the name of its list file, archive or author-tools. */
function listName(list: string[]): string {
  if (list[2] === "evidence-snapshot") return path.win32.basename(optionValues(list, "--out")[0] ?? "").replace(/-before\.json$/, "");
  if (list[2] === "evidence-compare") return path.win32.basename(optionValues(list, "--snapshot")[0] ?? "").replace(/-before\.json$/, "");
  if (list[2] === "verify-archive") return "archive";
  if (list[1] === AUTHOR_TOOLS) return "author-tools";
  return `?${list.slice(1, 3).join(" ")}`;
}

test("M11b attempt 6: section 19's frozen-evidence lists pair (each snapshot under run-09's evidence directory compared once, into its -after file, with the same roots in the same order), with the names, roots and known values of the lists (run-06's four trees 10000041, attempt 4's run-07 trees 10000005, attempt 5's run-08 trees 10000001), in the order of steps 1 and 14 the notes count by", async () => {
  const text = await part("run-09");
  const all = await section(19);
  const nodes = commands(all).filter(list => list[0] === "node");
  const snapshots = nodes.filter(list => list[2] === "evidence-snapshot");
  const compares = nodes.filter(list => list[2] === "evidence-compare");
  const problems: string[] = [];
  for (const snapshot of snapshots) {
    const out = optionValues(snapshot, "--out");
    if (out.length !== 1 || !out[0].startsWith(RUN.evidence) || !out[0].endsWith("-before.json")) { problems.push(`a snapshot written to ${JSON.stringify(out)}`); continue; }
    const compared = compares.filter(list => optionValues(list, "--snapshot")[0] === out[0]);
    if (compared.length !== 1) { problems.push(`${compared.length} comparisons of ${out[0]}`); continue; }
    if (optionValues(compared[0], "--out")[0] !== out[0].replace(/-before\.json$/, "-after.json")) problems.push(`${out[0]} compared into ${optionValues(compared[0], "--out")[0]}`);
    if (JSON.stringify(optionValues(compared[0], "--root")) !== JSON.stringify(optionValues(snapshot, "--root"))) problems.push(`${listName(snapshot)}: other roots at step 14`);
    const list = LISTS[listName(snapshot)];
    if (!list) { problems.push(`an unknown list ${listName(snapshot)}`); continue; }
    if (JSON.stringify(optionValues(snapshot, "--root")) !== JSON.stringify(list.roots)) problems.push(`${listName(snapshot)}: roots ${JSON.stringify(optionValues(snapshot, "--root"))}`);
    if (JSON.stringify(optionValues(snapshot, "--expect")) !== JSON.stringify(list.expect ? [list.expect] : [])) problems.push(`${listName(snapshot)}: --expect ${JSON.stringify(optionValues(snapshot, "--expect"))}`);
  }
  for (const compare of compares) if (!snapshots.some(list => optionValues(list, "--out")[0] === optionValues(compare, "--snapshot")[0])) problems.push(`a comparison without its snapshot`);
  assert.deepEqual(problems, []);
  assert.deepEqual(snapshots.map(listName).sort(), Object.keys(LISTS).sort());
  const archives = nodes.filter(list => list[2] === "verify-archive").map(list => list.slice(2));
  assert.deepEqual(archives, [1, 2].map(() => ["verify-archive", "--archive", ARCHIVE, "--expect-manifest", "16f434acc597ee98"]));
  const found = blocks(text);
  const order = (block: string[] | undefined) => (block ?? []).filter(line => line.startsWith("node ")).map(words).map(listName);
  assert.deepEqual(order(found.find(block => block.some(line => line.includes(`--out '${RUN.evidence}frozen-before.json'`)))), STEP1, "step 1");
  assert.deepEqual(order(found.find(block => block.some(line => line.includes(`--snapshot '${RUN.evidence}frozen-before.json'`)))), STEP14, "step 14");
  const place1 = (name: string) => ZH[STEP1.indexOf(name) + 1];
  const place14 = (name: string) => ZH[STEP14.indexOf(name) + 1];
  for (const note of [
    `第${place1("env")}条之外都须通过`, `第${place1("run06")}条为 run-06 的四棵树，须仍是 \`10000041…\``, `第${place1("run07")}条为第 4 次尝试 run-07 的四棵树，须仍是 \`10000005…\``, `第${place1("run08")}条为第 5 次尝试 run-08 的四棵树，须仍是 \`10000001…\``,
    `第${place1("bp879")}条为 \`E:\\qa\\10000032\``, `第${place1("env")}条是仓库 \`.venv\` 在本节的新基准`,
    `除第${place14("instance-env")}条（run-09 自己的环境，报告内容）与第${place14("author-tools")}条（作者的工具，报告内容）之外都须通过`,
  ]) assert.ok(text.includes(note), `the notes say: ${note}`);
  // The introduction names the new pinned value, its saved listing, and the two kept from section 18.
  const intro = all.slice(0, all.indexOf("\n### run-09\n"));
  assert.match(intro, /`10000001…` 作 `--expect`/);
  assert.match(intro, /run-06（`10000041…`）与第 4 次尝试 run-07（`10000005…`）照第 18 节钉住/);
  assert.ok(intro.includes("`E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M11b\\attempt6\\evidence\\run08-pin.json`"), "the saved listing of 10000001");
  for (const value of ["`10000011…` 22,485 项", "`1000003c…` 127 项", "`10000026…` 145 项", "`1000001f…` 24 项"]) assert.ok(intro.includes(value), value);
});

test("M11b attempt 6: every command of section 19 names run-09's own instance, blind run, packets roots, self-test, stage, boundary and evidence; run-06 only as the carry source, its four trees and in a note; run-07 only as its four trees; run-08 only as its four trees and the request step 2a compares with; no acceptance by name (run-06's own record passes); notes, labels and reasons name attempt 6's run-09", async () => {
  const all = commands(await section(19));
  const problems: string[] = [];
  const only = (option: string, allowed: string[]) => {
    for (const value of all.flatMap(list => optionValues(list, option))) if (!allowed.includes(value)) problems.push(`${option} ${value}`);
  };
  const selftestRun = `${RUN.selftestDir}\\run`;
  only("--target", [RUN.instance]);
  only("-InstanceRoot", [RUN.instance]);
  only("-ServiceConfig", [`${RUN.instance}\\.lightweight-instance\\blind-services.json`]);
  only("--run", [RUN.blind, selftestRun]);
  only("--blind-run", [RUN.blind]);
  only("--packets-root", [RUN.packets]);
  only("--selftest", [selftestRun]);
  only("--carry-from", [RUN.carryFrom]);
  only("--carry-task", [TASK]);
  only("--task", [TASK]);
  only("--python", [`${RUN.instance}\\.venv\\Scripts\\python.exe`]);
  only("--commit", ["<C6>"]);
  only("--canary-record", [CANARY]);
  only("--expect-stage", [RUN.stage]);
  only("--boundary", [RUN.boundary]);
  only("--input-tokens", ["800000"]);
  assert.deepEqual(problems, []);
  const controls = all.filter(list => list[2] === "control");
  assert.deepEqual(controls.filter(item => optionValues(item, "--action")[0] === "boundary").map(item => optionValues(item, "--stage")), [[RUN.boundary]]);
  assert.deepEqual(controls.filter(item => optionValues(item, "--action")[0] === "regenerate").map(item => optionValues(item, "--stage")), [["<id>"]]);
  const generator = all.filter(list => list[0] === "npx" && list[2] === GENERATOR);
  assert.equal(generator.length, 1);
  assert.deepEqual(generator[0].slice(2), [GENERATOR, RUN.selftestDir, CANARY, RUN.selftestPackets, "--carry-from", RUN.carryFrom, "--carry-task", TASK,
    "--expect-stage", RUN.stage, "--input-tokens", "800000", "--boundary", RUN.boundary], "the generator, whole");
  const prepares = all.filter(item => item[2] === "prepare");
  assert.equal(prepares.length, 1, "step 2 has exactly one prepare");
  assert.deepEqual(prepares[0].slice(2), ["prepare", "--target", RUN.instance, "--commit", "<C6>", "--blind-run", RUN.blind, "--packets-root", RUN.packets,
    "--canary-record", CANARY, "--carry-from", RUN.carryFrom, "--carry-task", TASK], "the prepare, whole (no acceptance by name: run-06's own record passes)");
  // The commands the deployment cannot do without, by what they do and where.
  const did = (sub: string, option: string, value: string) => all.filter(list => list[2] === sub && optionValues(list, option)[0] === value).length;
  const action = (name: string) => controls.filter(item => optionValues(item, "--action")[0] === name).length;
  assert.deepEqual({
    abandonPrepare: did("abandon-prepare", "--target", RUN.instance), servicesCommand: did("services-command", "--target", RUN.instance),
    verifyInstance: did("verify-instance", "--target", RUN.instance), declareLimit: did("declare-limit", "--target", RUN.instance),
    probeInspire: did("probe-inspire", "--target", RUN.instance), verifyFirstCall: did("verify-first-call", "--target", RUN.instance),
    verifyProbes: did("verify-probes", "--run", RUN.blind), verifySelftest: did("verify-author-selftest", "--run", RUN.blind),
    beginRun: did("begin", "--run", RUN.blind), beginSelftest: did("begin", "--run", selftestRun),
    auditFinalRun: did("audit-final", "--run", RUN.blind), auditFinalSelftest: did("audit-final", "--run", selftestRun),
    claimSelftest: did("claim", "--run", selftestRun), close: did("close", "--run", RUN.blind),
    executionConfig: action("execution-config"), autoOn: action("auto-on"), stop: action("stop"),
  }, {
    abandonPrepare: 1, servicesCommand: 1, verifyInstance: 1, declareLimit: 1, probeInspire: 1, verifyFirstCall: 1, verifyProbes: 1, verifySelftest: 1,
    beginRun: 2, beginSelftest: 1, auditFinalRun: 2, auditFinalSelftest: 1, claimSelftest: 1, close: 1, executionConfig: 1, autoOn: 1, stop: 1,
  });
  const labels = all.filter(list => list[2] === "begin" && optionValues(list, "--run")[0] === RUN.blind).map(list => optionValues(list, "--label")[0]).sort();
  assert.deepEqual(labels, ["M11b attempt 6 run-09 coordinator, epoch 1", "M11b attempt 6 run-09 coordinator, epoch <K>"], "step 10's begin and the rotation's");
  const lifecycle = blocks(await section(19)).flat().filter(line => line.startsWith("powershell -NoProfile ")).map(words).map(list => optionValues(list, "-Action")[0]);
  assert.deepEqual(lifecycle, ["start", "stop", "status"]);
  const pairs = all.filter(list => list[1] === COMPARE_REQUESTS).map(list => list.slice(2));
  assert.deepEqual(pairs, [
    [`${RUN.selftestPackets}\\req-0001`, "E:\\qa\\10000047\\req-0001", ">", `${RUN.evidence}selftest-vs-run08-req0001.json`],
    [`${RUN.selftestPackets}\\req-0001`, `${RUN.packets}\\req-0001`, ">", `${RUN.evidence}selftest-vs-run09-req0001.json`],
  ]);
  assert.deepEqual(all.filter(list => list[1] === AUTHOR_TOOLS).map(list => list.slice(2)), [[RUN.blind, `${RUN.evidence}author-tools.json`]]);
  assert.deepEqual(blocks(await section(19)).flat().filter(line => line.startsWith("curl.exe ")), [`curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/${TASK}/execution-config`]);
  for (const value of all.flatMap(list => ["--note", "--label", "--reason"].flatMap(option => optionValues(list, option)))) {
    assert.ok(value.startsWith("M11b attempt 6 run-09"), `a note that does not name attempt 6's run-09: ${value}`);
  }
  // PowerShell writes only run-09's evidence and names only run-09's instance.
  for (const line of blocks(await section(19)).flat()) {
    const assigned = /^\$(?:out|power) = '([^']*)'$/.exec(line);
    if (assigned) assert.ok(assigned[1].startsWith(RUN.evidence), `PowerShell writes ${assigned[1]}`);
    if (/^(?:& |robocopy )/.test(line)) {
      for (const value of words(line)) if (value.includes("\\lightweight-validation\\")) assert.ok(value.startsWith(`${RUN.instance}\\`), `PowerShell names ${value}`);
    }
  }
  for (const list of all) {
    for (const [index, value] of list.entries()) {
      const before = list[index - 1];
      if (/run-06|10000049|10000020/.test(value)) assert.ok(["--carry-from", "--root", "--note"].includes(before), `run-06 named by ${before}: ${value}`);
      if (/run-07|1000001c|10000033/.test(value)) assert.ok(before === "--root", `run-07 named by ${before}: ${value}`);
      if (/run-08|10000047|10000065/.test(value)) assert.ok(before === "--root" || value === "E:\\qa\\10000047\\req-0001", `run-08 named by ${before}: ${value}`);
      if (/run-0[1-5]-blind|run-0[3-5](?:\\|$)|1000002c|1000003a|10000062|1000005f|10000032/.test(value)) assert.ok(before === "--root", `an earlier run named by ${before}: ${value}`);
      if (/10000030|10000014|<C4>|<C5>|<R6>/.test(value)) assert.fail(`section 19 names ${value}`);
    }
  }
});

test("M11b attempt 6: in section 19 every line of a block led by node or npx is a command both shells run or a note, a block led by git holds only git -C on the repository, no line is a bare curl; the convention lists <C6>, <K> and <id>, and every angle-bracket placeholder of a command line is one of them in single quotes", async () => {
  const eighteen = await section(19);
  const found = blocks(eighteen);
  const problems: string[] = [];
  for (const line of found.flat()) if (/^curl(?:\s|$)/.test(line)) problems.push(`a bare curl: ${line}`);
  for (const block of found) {
    if (/^(?:node|npx) /.test(block[0] ?? "")) for (const line of block) if (line && !/^(?:node |npx |powershell -NoProfile |curl\.exe |（)/.test(line)) problems.push(`in a block led by node or npx: ${line}`);
    if (/^git /.test(block[0] ?? "")) for (const line of block) if (line && !line.startsWith(`git -C '${ROOT}' `)) problems.push(`in a block led by git: ${line}`);
  }
  const convention = eighteen.split("\n").find(line => line.startsWith("**写法约定。**")) ?? "";
  const listed = [...convention.matchAll(/`(<[A-Za-z0-9]+>)`/g)].map(match => match[1]);
  assert.deepEqual([...listed].sort(), ["<C6>", "<K>", "<id>"]);
  for (const line of [...found.flat(), ...inline(eighteen)].filter(item => COMMAND.test(item))) {
    const outside = line.replace(/'[^']*'/g, "''");
    if (outside.includes("<")) problems.push(`a < outside single quotes: ${line}`);
    if (outside.replace(/ > ''$/, "").includes(">")) problems.push(`a > that is not the redirect to a quoted file: ${line}`);
    for (const match of line.matchAll(/<[A-Za-z0-9]+>/g)) if (!listed.includes(match[0])) problems.push(`${match[0]} is not listed: ${line}`);
  }
  assert.deepEqual(problems, []);
});

test("M11b attempt 6: section 19's packets roots (run-09, its self-test and the spare) are three different names that nothing before section 19 names; the table, the commands and the spare sentence agree", async () => {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const before = text.slice(0, text.indexOf("\n## 19 "));
  const roots = [RUN.packets, RUN.selftestPackets, RUN.spareSelftestPackets];
  assert.equal(new Set(roots).size, 3);
  for (const root of roots) assert.ok(!before.includes(path.win32.basename(root)), `${root} is named before section 19`);
  const eighteen = await section(19);
  assert.ok(eighteen.includes(`| packets 根 | \`${RUN.packets}\` |`));
  assert.ok(eighteen.includes(`| 自测的 packets 根 | \`${RUN.selftestPackets}\` |`));
  assert.ok(eighteen.includes(`\`${RUN.selftestDir}-2\` 与 \`${RUN.spareSelftestPackets}\``));
});

test("M11b attempt 6 (S2, T1): step 12 of section 19 keeps the reminder before each dispatch and records each author's longest silence; step 9 names the reminder; step 0 checks <C6> read-only, names the one new file to add, and checks the subagent stall limit (5400000 in the session's environment, the settings file by its sha256)", async () => {
  const text = await part("run-09");
  const twelve = text.slice(text.indexOf("**第 12 步：运行**"), text.indexOf("**停止时**"));
  assert.match(twelve, /\*\*派发之前的提醒（S2）。\*\* 每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可），协调者先在对话中写一行：请求名、阶段、预计耗时/);
  assert.match(twelve, /作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问/);
  assert.match(twelve, /不到达应用或作者，不是操作者输入/);
  assert.match(twelve, /含第 9 步的三个探针、自测作者与补派/);
  const nine = step(text, "9");
  assert.match(nine, /3 个新的探针（同第 17 节 run-06 第 9 步；派发之前先写 S2 的一行提醒：探针 ×3/);
  assert.match(nine, /派发之前先写 S2 的一行提醒）/);
  const zero = step(text, "0");
  assert.match(zero, /新文件须逐个 `git add`：`server\/tests\/lightweight\/blindProcedureAttempt6\.test\.ts`/);
  // T1: the stall limit, read from the session's environment, and the settings file by its sha256.
  const stall = blocks(zero).find(block => block[0]?.startsWith("$env:")) ?? [];
  assert.deepEqual(stall, ["$env:CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS", "(Get-FileHash -Algorithm SHA256 -LiteralPath 'X:\\.claude\\settings.local.json').Hash.ToLower()"]);
  assert.ok(zero.includes("依次须输出 `5400000` 与 `f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`"), "the expected values");
  assert.match(zero, /协调者会话须在该文件写入（2026-10-02T04:33Z）之后启动。任一条不符即停止/);
  // Step 12 records each author's longest silence (report content).
  assert.match(twelve, /相邻两条记录之间的最长间隔，写进 `E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M11b\\attempt6\\run-09\\logs\\silences\.txt`/);
  const git = blocks(zero).find(block => block[0]?.startsWith("git ")) ?? [];
  assert.deepEqual(git, [
    `git -C '${ROOT}' rev-parse HEAD`,
    `git -C '${ROOT}' ls-tree --name-only '<C6>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt`,
    `git -C '${ROOT}' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md`,
    `git -C '${ROOT}' --no-optional-locks diff --name-only 4a65a2c88939135a88864ce082f59ca1076779fc '<C6>' -- tools/lightweight server/src shared/lightweight-flow server/tests/lightweight/scripts server/tests/lightweight/helpers`,
  ]);
  assert.match(zero, /第四条须没有输出：`<C6>` 的装置、引擎、流程定义、自测生成器及其辅助都与 `<C4>`（`5c5245f…`）相同/);
  assert.match(zero, /第 2a 步预期与第 5 次尝试 run-08 的请求相同/);
});

test("M11b attempt 6: step 2a's comparison with attempt 5's run-08 req-0001 binds before any dispatch (the known values, then 不符即停止), step 11's does not and says why; M11b is complete only through step 13's boundary, step 14 (but its fourth and twelfth items) and the plan's acceptance, never by a stop", async () => {
  const text = await part("run-09");
  const twoA = step(text, "2a");
  for (const value of ["`differingLines` 为 [5]", "`eachIsTheCallLine` 为 [true]", "`equalWithCallIdMasked` 为真", "`maskedSha256` 两者都为 `1000004d…`",
    "`bytes` 都为 267,085", "`lines` 都为 2,424", "`parts` 都为 17", "`instructionSha256` 两者都是 v4（`019f0eed…`）"]) assert.ok(twoA.includes(value), `step 2a requires ${value}`);
  assert.match(twoA, /不符即停止并报告：不能确认自测就是 run-09 将要回答的那个请求/);
  assert.match(twoA, /然后与第 5 次尝试 run-08 的 req-0001 逐行比对/);
  assert.match(twoA, /不做“停止时”的 close、stop 与 audit-final/);
  assert.doesNotMatch(twoA, /不是停止条件/);
  const eleven = step(text, "11");
  assert.match(eleven, /`maskedSha256` 两者都为 `1000004d…`/);
  assert.match(eleven, /不是停止条件（派发之前的比对在第 2a 步）/);
  const intro = (await section(19)).split("\n### run-09\n")[0];
  assert.match(intro, /第 2a 步的比对对象改为第 5 次尝试 run-08 的 req-0001\*\*（`E:\\qa\\10000047\\req-0001`）/);
  assert.match(intro, /钉值与第 18 节相同（masked `1000004d…`，第 4、5 次尝试的两次比对都是这个值），不符即停止/);
  const fifteen = await part("第 15 步：报告");
  const done = fifteen.slice(fifteen.indexOf("M11b 完成的条件："));
  assert.ok(done.length > "M11b 完成的条件：".length, "step 15 says what completes M11b");
  for (const piece of ["`waiting_user(stop_boundary)`", "第 13 步的 audit-final", "36/36", "第 14 步须通过的各条（除第四、第十二条之外）", "8/8 阶段交付", "第 13–16 段由 run-09", "按“停止时”结束的 run-09（D7、D8 或所有者叫停），无论其 audit-final 如何，都不算 M11b 完成"]) {
    assert.ok(done.includes(piece), `the completion sentence says ${piece}`);
  }
  assert.match(fifteen, /未通过的尝试 run-03、run-04、run-05、run-07、run-08；/);
  assert.match(fifteen, /与每个作者的最长静默/);
  // Review wf_612a33c0-a7c: no other wording anywhere in section 19 declares M11b complete (attempt 5's guard, widened).
  assert.doesNotMatch(fifteen, /run-09 的 audit-final 通过[^。]*即 M11b 完成/);
  assert.doesNotMatch(await section(19), /即 M11b 完成/);
  // Review wf_612a33c0-a7c: any later session checks the stall limit again before it begins an epoch on run-09-blind.
  const twelve = text.slice(text.indexOf("**第 12 步：运行**"), text.indexOf("**停止时**"));
  assert.match(twelve, /\*\*停滞时限的再核对（T1）。\*\* 第 0 步核对过的协调者会话之外的任何会话（会话重启、接管，或轮换时另开的会话），在它对 run-09-blind 做 `begin` 之前，先在本会话中重跑第 0 步停滞时限的两条 PowerShell（须依次输出 `5400000` 与 `f82de3d4…`），并核对 Claude Code 为 2\.1\.284/);
  assert.match(twelve, /任一条不符就不做 `begin`，结束这个会话/);
});

test("M11b attempt 6: the read-back line of section 19's step 8, run as written in Windows PowerShell 5.1 against a stub on a port from port 0 (its host and port replaced), prints the configuration the stub answers", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 60_000 }, async t => {
  const reads = blocks(await section(19)).flat().filter(line => /^curl(?:\.exe)?\s/.test(line));
  assert.equal(reads.length, 1);
  const answer = JSON.stringify({ schemaVersion: 1, pythonExecutable: "C:\\fixture\\run-08\\.venv\\Scripts\\python.exe", workingDirectory: "working" });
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
  const line = reads[0];
  assert.ok(line.includes("127.0.0.1:8791/"), line);
  assert.doesNotMatch(line, /\s(?:-o|-O|--output|--remote-name|--create-dirs)(?:\s|=|$)|>/, `the read-back writes nothing: ${line}`);
  const command = line.replace("127.0.0.1:8791/", `127.0.0.1:${port}/`);
  const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
    execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", command], { encoding: "utf8", windowsHide: true, timeout: 45_000 },
      (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
  });
  assert.equal(result.stdout.trim(), answer, `${line}\nexit ${result.code}\nstderr: ${result.stderr}`);
  assert.deepEqual(seen, [`GET /api/v4/lightweight/tasks/${TASK}/execution-config`]);
});
