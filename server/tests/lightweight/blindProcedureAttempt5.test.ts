// The procedure's text for M11b attempt 5 (blind-procedure.md section 18; implementation-log "M11b 第 5 次尝试准备"). Section 18 deploys
// run-08, carried from attempt 4's run-06, for stages 13-16 (owner decisions S1-S3 of 2026-10-01, after attempt 4's run-07 stopped under
// rule D8 when its req-0003 author was interrupted). The harness, the author instruction (v4), the audit rules (v13) and the author type
// (Plan) do not change; the tests pin section 18's commands as blindProcedureAttempt4.test.ts pins section 17's:
//   - the frozen-evidence lists pair (one snapshot, one comparison, same roots in the same order) with their names, roots and known values,
//     among them run-06's four trees (b90b23eb, the carry source) and attempt 4's run-07 trees (0c29a1e6, evidence only), in the order the
//     notes count by;
//   - every command names run-08's own instance, blind run, packets roots, self-test, stage, boundary and evidence directory; run-06 only as
//     the carry source, its four trees and in a note; run-07 only as its four trees and as the request step 2a compares with;
//   - the shell rule of node/npx and git blocks; the placeholders are the convention's (<C5>, <K>, <id>), in single quotes;
//   - the packets roots are new: not named anywhere before section 18;
//   - step 12 and step 9 hold the reminder before each dispatch (S2); step 0 checks <C5> read-only;
//   - the read-back of step 8 runs in Windows PowerShell 5.1 against a stub.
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
  const eighteen = await section(18);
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
const ATTEMPT5 = `${IMPL}\\M11b\\attempt5`;
const TASK = "lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7";
const CANARY = `${IMPL}\\M8\\probe\\canary-record.json`;
const ARCHIVE = `${IMPL}\\M10b\\archive-run-02-20260929`;
const GENERATOR = "tests/lightweight/scripts/m11bToolSelftestPacket.ts";
const COMPARE_REQUESTS = "output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs";
const AUTHOR_TOOLS = "output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs";
const validation = (name: string) => `${VALIDATION}\\${name}`;

/** Section 18's table of names and paths. */
const RUN = {
  instance: validation("run-08"), blind: validation("run-08-blind"), packets: "E:\\qa\\c22bc495", carryFrom: validation("run-06"),
  selftestDir: `${ATTEMPT5}\\run-08\\selftest-tool`, selftestPackets: "E:\\qa\\fff6d615", spareSelftestPackets: "E:\\qa\\27692979",
  stage: "derivation_plan", boundary: "calculation_need_check", evidence: `${ATTEMPT5}\\evidence\\run-08\\`,
};
/** The frozen-evidence lists by the name of their file (<name>-before.json): the roots, in the order the combined sha256 is computed in, and the known value. */
const LISTS: Record<string, { roots: string[]; expect: string | null }> = {
  frozen: { roots: [validation("run-02"), validation("run-02-blind")], expect: "b9cbe2b5" },
  env: { roots: [`${ROOT}\\.venv`], expect: null },
  "instance-env": { roots: [`${RUN.instance}\\.venv`], expect: null },
  attempt1: { roots: [validation("run-03"), validation("run-03-blind"), "E:\\qa\\7bcb9346"], expect: "f33776ca" },
  attempt2: { roots: [validation("run-04"), validation("run-04-blind"), "E:\\qa\\a533c9b8"], expect: "cab41ce8" },
  attempt3: { roots: [validation("run-05"), validation("run-05-blind"), "E:\\qa\\fe91abe4", "E:\\qa\\fa70cec1"], expect: "fbb77e97" },
  run06: { roots: [validation("run-06"), validation("run-06-blind"), "E:\\qa\\c767dbec", "E:\\qa\\50545512"], expect: "b90b23eb" },
  run07: { roots: [validation("run-07"), validation("run-07-blind"), "E:\\qa\\447902fd", "E:\\qa\\911416da"], expect: "0c29a1e6" },
  bp879: { roots: ["E:\\qa\\879cb561"], expect: "a9d8e235" },
};
const STEP1 = ["frozen", "env", "archive", "attempt1", "attempt2", "attempt3", "run06", "run07", "bp879"];
const STEP14 = ["frozen", "env", "archive", "instance-env", "attempt1", "attempt2", "attempt3", "run06", "run07", "bp879", "author-tools"];
const ZH = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一"];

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

test("M11b attempt 5: section 18's frozen-evidence lists pair (each snapshot under run-08's evidence directory compared once, into its -after file, with the same roots in the same order), with the names, roots and known values of the lists (run-06's four trees b90b23eb, attempt 4's run-07 trees 0c29a1e6), in the order of steps 1 and 14 the notes count by", async () => {
  const text = await part("run-08");
  const all = await section(18);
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
    `第${place1("env")}条之外都须通过`, `第${place1("run06")}条为 run-06 的四棵树，须仍是 \`b90b23eb…\``, `第${place1("run07")}条为第 4 次尝试 run-07 的四棵树，须仍是 \`0c29a1e6…\``,
    `第${place1("bp879")}条为 \`E:\\qa\\879cb561\``, `第${place1("env")}条是仓库 \`.venv\` 在本节的新基准`,
    `除第${place14("instance-env")}条（run-08 自己的环境，报告内容）与第${place14("author-tools")}条（作者的工具，报告内容）之外都须通过`,
  ]) assert.ok(text.includes(note), `the notes say: ${note}`);
  // The introduction names the two pinned values the commands use.
  const intro = all.slice(0, all.indexOf("\n### run-08\n"));
  assert.match(intro, /`0c29a1e6…` 作 `--expect`/);
  assert.match(intro, /`b90b23eb…` 作 `--expect`/);
});

test("M11b attempt 5: every command of section 18 names run-08's own instance, blind run, packets roots, self-test, stage, boundary and evidence; run-06 only as the carry source, its four trees and in a note; run-07 only as its four trees and the request step 2a compares with; no acceptance by name (run-06's own record passes); notes, labels and reasons name attempt 5's run-08", async () => {
  const all = commands(await section(18));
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
  only("--commit", ["<C5>"]);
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
  assert.deepEqual(prepares[0].slice(2), ["prepare", "--target", RUN.instance, "--commit", "<C5>", "--blind-run", RUN.blind, "--packets-root", RUN.packets,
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
  assert.deepEqual(labels, ["M11b attempt 5 run-08 coordinator, epoch 1", "M11b attempt 5 run-08 coordinator, epoch <K>"], "step 10's begin and the rotation's");
  const lifecycle = blocks(await section(18)).flat().filter(line => line.startsWith("powershell -NoProfile ")).map(words).map(list => optionValues(list, "-Action")[0]);
  assert.deepEqual(lifecycle, ["start", "stop", "status"]);
  const pairs = all.filter(list => list[1] === COMPARE_REQUESTS).map(list => list.slice(2));
  assert.deepEqual(pairs, [
    [`${RUN.selftestPackets}\\req-0001`, "E:\\qa\\447902fd\\req-0001", ">", `${RUN.evidence}selftest-vs-run07-req0001.json`],
    [`${RUN.selftestPackets}\\req-0001`, `${RUN.packets}\\req-0001`, ">", `${RUN.evidence}selftest-vs-run08-req0001.json`],
  ]);
  assert.deepEqual(all.filter(list => list[1] === AUTHOR_TOOLS).map(list => list.slice(2)), [[RUN.blind, `${RUN.evidence}author-tools.json`]]);
  assert.deepEqual(blocks(await section(18)).flat().filter(line => line.startsWith("curl.exe ")), [`curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/${TASK}/execution-config`]);
  for (const value of all.flatMap(list => ["--note", "--label", "--reason"].flatMap(option => optionValues(list, option)))) {
    assert.ok(value.startsWith("M11b attempt 5 run-08"), `a note that does not name attempt 5's run-08: ${value}`);
  }
  // PowerShell writes only run-08's evidence and names only run-08's instance.
  for (const line of blocks(await section(18)).flat()) {
    const assigned = /^\$(?:out|power) = '([^']*)'$/.exec(line);
    if (assigned) assert.ok(assigned[1].startsWith(RUN.evidence), `PowerShell writes ${assigned[1]}`);
    if (/^(?:& |robocopy )/.test(line)) {
      for (const value of words(line)) if (value.includes("\\lightweight-validation\\")) assert.ok(value.startsWith(`${RUN.instance}\\`), `PowerShell names ${value}`);
    }
  }
  for (const list of all) {
    for (const [index, value] of list.entries()) {
      const before = list[index - 1];
      if (/run-06|c767dbec|50545512/.test(value)) assert.ok(["--carry-from", "--root", "--note"].includes(before), `run-06 named by ${before}: ${value}`);
      if (/run-07|447902fd|911416da/.test(value)) assert.ok(before === "--root" || value === "E:\\qa\\447902fd\\req-0001", `run-07 named by ${before}: ${value}`);
      if (/run-0[1-5]-blind|run-0[3-5](?:\\|$)|7bcb9346|a533c9b8|fe91abe4|fa70cec1|879cb561/.test(value)) assert.ok(before === "--root", `an earlier run named by ${before}: ${value}`);
      if (/84556340|<C4>|<R6>/.test(value)) assert.fail(`section 18 names ${value}`);
    }
  }
});

test("M11b attempt 5: in section 18 every line of a block led by node or npx is a command both shells run or a note, a block led by git holds only git -C on the repository, no line is a bare curl; the convention lists <C5>, <K> and <id>, and every angle-bracket placeholder of a command line is one of them in single quotes", async () => {
  const eighteen = await section(18);
  const found = blocks(eighteen);
  const problems: string[] = [];
  for (const line of found.flat()) if (/^curl(?:\s|$)/.test(line)) problems.push(`a bare curl: ${line}`);
  for (const block of found) {
    if (/^(?:node|npx) /.test(block[0] ?? "")) for (const line of block) if (line && !/^(?:node |npx |powershell -NoProfile |curl\.exe |（)/.test(line)) problems.push(`in a block led by node or npx: ${line}`);
    if (/^git /.test(block[0] ?? "")) for (const line of block) if (line && !line.startsWith(`git -C '${ROOT}' `)) problems.push(`in a block led by git: ${line}`);
  }
  const convention = eighteen.split("\n").find(line => line.startsWith("**写法约定。**")) ?? "";
  const listed = [...convention.matchAll(/`(<[A-Za-z0-9]+>)`/g)].map(match => match[1]);
  assert.deepEqual([...listed].sort(), ["<C5>", "<K>", "<id>"]);
  for (const line of [...found.flat(), ...inline(eighteen)].filter(item => COMMAND.test(item))) {
    const outside = line.replace(/'[^']*'/g, "''");
    if (outside.includes("<")) problems.push(`a < outside single quotes: ${line}`);
    if (outside.replace(/ > ''$/, "").includes(">")) problems.push(`a > that is not the redirect to a quoted file: ${line}`);
    for (const match of line.matchAll(/<[A-Za-z0-9]+>/g)) if (!listed.includes(match[0])) problems.push(`${match[0]} is not listed: ${line}`);
  }
  assert.deepEqual(problems, []);
});

test("M11b attempt 5: section 18's packets roots (run-08, its self-test and the spare) are three different names that nothing before section 18 names; the table, the commands and the spare sentence agree", async () => {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const before = text.slice(0, text.indexOf("\n## 18 "));
  const roots = [RUN.packets, RUN.selftestPackets, RUN.spareSelftestPackets];
  assert.equal(new Set(roots).size, 3);
  for (const root of roots) assert.ok(!before.includes(path.win32.basename(root)), `${root} is named before section 18`);
  const eighteen = await section(18);
  assert.ok(eighteen.includes(`| packets 根 | \`${RUN.packets}\` |`));
  assert.ok(eighteen.includes(`| 自测的 packets 根 | \`${RUN.selftestPackets}\` |`));
  assert.ok(eighteen.includes(`\`${RUN.selftestDir}-2\` 与 \`${RUN.spareSelftestPackets}\``));
});

test("M11b attempt 5 (S2): step 12 of section 18 has the reminder before each dispatch (request, stage, expected time; do not write or stop in this session, ask in another), step 9 names it for the self-test author, and the reminder is not operator input; step 0 checks <C5> read-only and names the one new file to add", async () => {
  const text = await part("run-08");
  const twelve = text.slice(text.indexOf("**第 12 步：运行**"), text.indexOf("**停止时**"));
  assert.match(twelve, /\*\*派发之前的提醒（S2）。\*\* 每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可），协调者先在对话中写一行：请求名、阶段、预计耗时/);
  assert.match(twelve, /作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问/);
  assert.match(twelve, /不到达应用或作者，不是操作者输入/);
  assert.match(twelve, /含第 9 步的三个探针、自测作者与补派/);
  const nine = step(text, "9");
  assert.match(nine, /3 个新的探针（同第 17 节 run-06 第 9 步；派发之前先写 S2 的一行提醒：探针 ×3/);
  assert.match(nine, /派发之前先写 S2 的一行提醒）/);
  const zero = step(text, "0");
  assert.match(zero, /新文件须逐个 `git add`：`server\/tests\/lightweight\/blindProcedureAttempt5\.test\.ts`/);
  const git = blocks(zero).find(block => block[0]?.startsWith("git ")) ?? [];
  assert.deepEqual(git, [
    `git -C '${ROOT}' rev-parse HEAD`,
    `git -C '${ROOT}' ls-tree --name-only '<C5>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt`,
    `git -C '${ROOT}' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md`,
    `git -C '${ROOT}' --no-optional-locks diff --name-only 5c5245f91fd98876f9da0f46ffc44918aef0bbc0 '<C5>' -- tools/lightweight server/src shared/lightweight-flow server/tests/lightweight/scripts server/tests/lightweight/helpers`,
  ]);
  assert.match(zero, /第四条须没有输出：`<C5>` 的装置、引擎、流程定义、自测生成器及其辅助都与 `<C4>`（`5c5245f…`）相同/);
});

test("M11b attempt 5 (review wf_86d2e739-6bf): step 2a's comparison with attempt 4's run-07 req-0001 binds before any dispatch (the known values, then 不符即停止, as section 17 run-06 step 2a), step 11's does not and says why; the run-07 pin names its saved listing; M11b is complete only through step 13's boundary, step 14 and the plan's acceptance, never by a stop", async () => {
  const text = await part("run-08");
  const twoA = step(text, "2a");
  for (const value of ["`differingLines` 为 [5]", "`eachIsTheCallLine` 为 [true]", "`equalWithCallIdMasked` 为真", "`maskedSha256` 两者都为 `cd8828fe…`",
    "`bytes` 都为 267,085", "`lines` 都为 2,424", "`parts` 都为 17", "`instructionSha256` 两者都是 v4（`019f0eed…`）"]) assert.ok(twoA.includes(value), `step 2a requires ${value}`);
  assert.match(twoA, /不符即停止并报告：不能确认自测就是 run-08 将要回答的那个请求/);
  assert.match(twoA, /不做“停止时”的 close、stop 与 audit-final/);
  assert.doesNotMatch(twoA, /不是停止条件/);
  const eleven = step(text, "11");
  assert.match(eleven, /`maskedSha256` 两者都为 `cd8828fe…`/);
  assert.match(eleven, /不是停止条件（派发之前的比对在第 2a 步）/);
  const intro = (await section(18)).split("\n### run-08\n")[0];
  assert.match(intro, /不符即停止（第 2a 步，同第 17 节 run-06 第 2a 步）/);
  assert.ok(intro.includes("`E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M11b\\attempt5\\evidence\\run07-pin.json`"), "the saved listing of 0c29a1e6");
  for (const value of ["`e70b85fe…` 22,370 项", "`7683ee15…` 93 项", "`c3599c97…` 71 项", "`d84051d8…` 24 项"]) assert.ok(intro.includes(value), value);
  const fifteen = await part("第 15 步：报告");
  const done = fifteen.slice(fifteen.indexOf("M11b 完成的条件："));
  assert.ok(done.length > "M11b 完成的条件：".length, "step 15 says what completes M11b");
  for (const piece of ["`waiting_user(stop_boundary)`", "第 13 步的 audit-final", "36/36", "第 14 步须通过的各条", "8/8 阶段交付", "按“停止时”结束的 run-08（D7、D8 或所有者叫停），无论其 audit-final 如何，都不算 M11b 完成"]) {
    assert.ok(done.includes(piece), `the completion sentence says ${piece}`);
  }
  assert.doesNotMatch(fifteen, /run-08 的 audit-final 通过（`passed`，或有被接受的关闭时 `passedExceptClosed`）即 M11b 完成/);
});

test("M11b attempt 5: the read-back line of section 18's step 8, run as written in Windows PowerShell 5.1 against a stub on a port from port 0 (its host and port replaced), prints the configuration the stub answers", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 60_000 }, async t => {
  const reads = blocks(await section(18)).flat().filter(line => /^curl(?:\.exe)?\s/.test(line));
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
