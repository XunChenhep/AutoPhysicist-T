// The procedure's text for M12b (blind-procedure.md section 20; implementation-log "M12b 准备 part B"). Section 20 deploys run-10, carried
// from M11b attempt 6's run-09 (chain level 4), for stages 17-21 with the stop boundary after evidence_synthesis, on Claude Code 2.1.286 and
// audit rules v14 (design output/lightweight-impl/M12b/design.md E1-E18; part A's handoff list "第 20 节须写明"; the coordinator's ruling:
// the D17 path is a stop, release:prepare before P). The tests pin section 20 as blindProcedureAttempt6.test.ts pins section 19: the
// frozen-evidence lists (with run-09's trees 4552ff86 and the preparation's pins 0af3a3f2), the names, the shell rule and the placeholders
// <C7>, <K>, <id>, the new packets roots, the S2 reminder (on disk and as a chat line, the expected times word for word), step 0 (git with the
// release files, Claude Code 2.1.286 against transcripts.mjs, T1, the helper scripts, AC power), step 2a and step 11 against the pinned
// self-test, the D17 stop, the 2.1.286 checks of step 9, the orphan-process checks, the completion rule and the read-back. Review batch 2 of
// part B: the D17 stop keyed on the replacement, the session's jsonl by its id, the re-check before every rotation's begin as a block of its
// own (run as written, like the read-back), the self-test's pre-claim record before its claim. Review batch 3: step 13's boundary
// preconditions and audit-final criteria, the re-check's rule and the completion rule word for word (the completion rule keeps step 13's
// audit-final criteria), and no other wording anywhere in the procedure that declares M12b complete. Review batch 4: step 12's run rules
// word for word (the S2 rule whole, the record before every claim, the check after every program round) and step 9's 2.1.286 rule with its
// stop clause, so that no exemption can be added to them; the introduction's list of what <C7> adds to P and what step 0's git check
// proves; section 6 names audit rules v14 first, as audit.mjs does, and its paragraph "审计规则 v14" agrees with transcripts.mjs. The
// coordinator's rulings (part B, "协调者定案"): R1, step 9's item (5) compares the built-in tool names and stops on a new `mcp__` server
// prefix, fewer `mcp__` tools being report content, and step 0 pins the check script as changed for it; R2, sections 1, 5 and 12 keep their
// text and carry four notes that from section 20 the rules are v14 and the build 2.1.286, and section 12 lists P0's three known limits.
// Offline, port 0; reads the procedure; a command it runs names no real path.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { blindUrl, REPOSITORY } from "./helpers/blindHarness.js";

const PROCEDURE = path.join(REPOSITORY, "docs", "lightweight", "blind-procedure.md");
const DEFINITION = path.join(REPOSITORY, "shared", "lightweight-flow", "definition.json");

/** The procedure's section from its heading "## <number> " to the next "## ". */
async function section(number: number): Promise<string> {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const start = text.indexOf(`\n## ${number} `);
  assert.ok(start >= 0, `section ${number} of ${PROCEDURE}`);
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start + 1, end < 0 ? undefined : end);
}
/** Section 20's part from the heading "### <name>" to the next "### ". */
async function part(name: string): Promise<string> {
  const twenty = await section(20);
  const start = twenty.indexOf(`\n### ${name}\n`);
  assert.ok(start >= 0, `section 20 has ${name}`);
  const end = twenty.indexOf("\n### ", start + 1);
  return twenty.slice(start + 1, end < 0 ? undefined : end);
}
/** A numbered step, from its line "<n>. " to the next line that starts a step at the left margin. */
function step(text: string, n: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex(line => line.startsWith(`${n}. `));
  assert.ok(start >= 0, `step ${n}`);
  const end = lines.findIndex((line, index) => index > start && /^\d+[a-z]?\. /.test(line));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}
/** A bullet at the left margin ("- **<name>") with its indented lines, to the next bullet at the left margin. */
function bullet(text: string, name: string): string {
  const start = text.indexOf(`\n- **${name}`);
  assert.ok(start >= 0, `- **${name}`);
  const next = text.indexOf("\n- ", start + 1);
  return text.slice(start + 1, next < 0 ? undefined : next);
}
/** The part of a text from a bold heading ("**<name>") to the next bold heading at the left margin. */
function bold(text: string, name: string): string {
  const start = text.indexOf(`\n**${name}`);
  assert.ok(start >= 0, `**${name}`);
  const next = text.slice(start + 1).search(/\n\*\*[^*\n]+\*\*/);
  return text.slice(start + 1, next < 0 ? undefined : start + 1 + next);
}

const ROOT = "E:\\示例\\autophysicistv4";
const VALIDATION = `${ROOT}\\output\\lightweight-validation`;
const IMPL = `${ROOT}\\output\\lightweight-impl`;
const M12B = `${IMPL}\\M12b`;
const TASK = "lw-fda925d2-d7b5-4644-b2a5-d63d3b9ac2b7";
const CANARY = `${IMPL}\\M8\\probe\\canary-record.json`;
const ARCHIVE = `${IMPL}\\M10b\\archive-run-02-20260929`;
const GENERATOR = "tests/lightweight/scripts/m11bToolSelftestPacket.ts";
const COMPARE_REQUESTS = "output/lightweight-impl/M11b/fix-selftest-comparable/evidence/compare-requests.mjs";
const AUTHOR_TOOLS = "output/lightweight-impl/M11b/attempt4-prep/author-tools.mjs";
const CC2286_CHECK = "output/lightweight-impl/M12b/coordinator/m12b-cc2286-check.mjs";
const P = "9abe1a3fb21e70e53371bf65b2bb7798280e8510";
const M12A = "ffa2acdbb749a3059a4209b4cb85881ad4fc7657";
const validation = (name: string) => `${VALIDATION}\\${name}`;

/** Section 20's table of names and paths (output/lightweight-impl/M12b/prep/names.json of part B0). */
const RUN = {
  instance: validation("run-10"), blind: validation("run-10-blind"), packets: "E:\\qa\\a5bd5b7e", carryFrom: validation("run-09"),
  selftestDir: `${M12B}\\run-10\\selftest-tool`, selftestPackets: "E:\\qa\\f017baf6", spareSelftestPackets: "E:\\qa\\85ac5391",
  pinPackets: ["E:\\qa\\266d84ec", "E:\\qa\\e818ffc2"], stage: "programming_plan", boundary: "evidence_synthesis",
  evidence: `${M12B}\\evidence\\run-10\\`, outputs: `${M12B}\\run-10\\`,
};
const selftestRun = `${RUN.selftestDir}\\run`;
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
  run08: { roots: [validation("run-08"), validation("run-08-blind"), "E:\\qa\\c22bc495", "E:\\qa\\fff6d615"], expect: "05fddd63" },
  bp879: { roots: ["E:\\qa\\879cb561"], expect: "a9d8e235" },
  run09: { roots: [validation("run-09"), validation("run-09-blind"), "E:\\qa\\0fb77f57", "E:\\qa\\caafb81c"], expect: "4552ff86" },
  prep: { roots: [`${M12B}\\prep\\selftest-pin-1`, `${M12B}\\prep\\selftest-pin-2`, ...RUN.pinPackets], expect: "0af3a3f2" },
  review: { roots: [RUN.instance, RUN.blind, RUN.packets, RUN.selftestPackets], expect: null },
};
const STEP1 = ["frozen", "env", "archive", "attempt1", "attempt2", "attempt3", "run06", "run07", "run08", "bp879", "run09", "prep"];
const STEP14 = ["frozen", "env", "archive", "instance-env", "attempt1", "attempt2", "attempt3", "run06", "run07", "run08", "bp879", "run09", "prep", "author-tools"];
const ZH = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四"];

// Review batch 4 (finding 10): step 12's run rules and step 9's 2.1.286 rule, word for word (design 5.1 (b)(c), 5.3; section 7 of the design).
/** Step 12's S2 bullet, whole: the lead-in, the three steps, the line's form, the table of design 5.3 and the paragraph after it. */
const S2_RULE = [
  "- **派发之前的提醒（S2），落盘并写出。** 每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可），协调者依次：",
  "  1. 把一行提醒连同 UTC 时刻追加到 `E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M12b\\run-10\\logs\\s2-reminders.txt`（步进脚本的 `s2` 子命令即做这件事：它加上 UTC 时刻，并核对含下面那句原话）；",
  "  2. 把同一行作为对话中的 text 消息写出（不是只写在 thinking 中）；",
  "  3. 然后才调用 Agent 工具。",
  "",
  "  一行的格式为 `<UTC> | <req> | <stage>（工具轮 n） | 预计 <表中原文> | 作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问`。n 为这一请求在本段中的工具轮序号（本段的第一个请求为 0），由协调者从 `S2 FIELDS` 列出的本段调用及其 purpose 与 status 读出；探针的 req 写 `探针 ×3`，自测写 `自测 req-0001`。预计耗时逐字取下表：",
  "  - 探针 ×3：约 2–5 分钟。",
  "  - 自测与 programming_plan：约 15–35 分钟，可能到 90 分钟（调用时限）。",
  "  - program_data_preparation 与 program_execution：每轮约 15–50 分钟，可能到 90 分钟（调用时限）；不含两次请求之间的程序运行。",
  "  - computation_review：没有盲测实测，可能到 90 分钟（调用时限）。",
  "  - evidence_synthesis：没有盲测实测，可能到 90 分钟（调用时限）。",
  "",
  "  提醒写在 claim 之后、Agent 调用之前：每一行恰对应一次派发，claim 被拒时不留多余的行（M12b 准备 part B 的决定，设计 5.1 写的是 claim 之前）。它写在协调者的对话里，不到达应用或作者，不是操作者输入。第 15 步对账三个数：派发的次数、`s2-reminders.txt` 的行数、协调者会话 jsonl 中 text 型提醒的条数（M11b 第 6 次尝试的提醒只留在 thinking 中，无从在盘上确认）。",
].join("\n");
/** Step 12's record before every claim: its lead-in, its PowerShell (for the claim the step script does not make) and the rule after it. */
const CLAIM_RECORD_LEAD = "- **claim 之前的只读记录**（设计 5.1、E12）：每次 claim 之前读一次程序进程与电源，各追加一行到 `logs\\python-procs.txt`（名字为 `python*.exe`、命令行含 `\\lightweight-validation\\run-10\\` 的进程，预期 0 个）与 `logs\\power-watch.txt`（`Win32_Battery.BatteryStatus`）。步进脚本的 `step`、`claim` 在 claim 之前自己做这两条，不要另跑一次以免重复；不经脚本的 claim（第 9 步的自测）之前，用下面的 PowerShell 做同样的记录：";
const CLAIM_RECORD_BLOCK = [
  "$logs = 'E:\\示例\\autophysicistv4\\output\\lightweight-impl\\M12b\\run-10\\logs'",
  "New-Item -ItemType Directory -Force -Path $logs | Out-Null",
  "$at = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')",
  "$procs = @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.Name -like 'python*.exe' -and $_.CommandLine -like '*\\lightweight-validation\\run-10\\*' } | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; name = $_.Name; commandLine = $_.CommandLine } })",
  "$battery = @(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }) -join ','",
  "[System.IO.File]::AppendAllText((Join-Path $logs 'python-procs.txt'), \"$at | selftest req-0001 | count=$($procs.Count)`n\", (New-Object System.Text.UTF8Encoding $false))",
  "[System.IO.File]::AppendAllText((Join-Path $logs 'power-watch.txt'), \"$at | selftest req-0001 | BatteryStatus=$battery`n\", (New-Object System.Text.UTF8Encoding $false))",
  "\"count=$($procs.Count) BatteryStatus=$battery\"; $procs | Format-List",
];
const CLAIM_RECORD_RULE = "进程数不为 0 记作工程发现（写进 `logs\\findings-not-stopping.txt`），不是停止条件；`BatteryStatus` 不是 2 即刻简报所有者，照常派发（扣住请求会吃掉作者的 90 分钟；不是停止条件）。不使用 keep-awake 之类的电源请求（E12）。";
/** Step 12's check after every program round: its lead-in and the rule after its read-only GET. */
const PROGRAMS_LEAD = "- **程序的人工抽查**（第 12 节“程序执行”）：每一轮程序之后（引擎执行了模型请求的程序，执行记录有新条目），只读查看并在 `logs\\programs.txt` 追加：execId、段与工具轮、退出码、时长、stdout 与 stderr 的字节数、产出（个数与字节），以及 `source/`、`outputs/`、`receipt.md` 是否都在。执行记录以只读 GET 读：";
const PROGRAMS_RULE = "程序接近时限时不延长，页面与 API 都不用（E9）：超时作为结果交还模型。缺依赖不安装。程序的时限按墙钟计，待机也计入：被待机吃掉时间而超时的运行，在程序表中标出。";
/** The introduction's summary of step 12. */
const INTRO_STEP12 = "- 第 12 步：S2 的提醒既落盘（`logs\\s2-reminders.txt`，带 UTC 时刻）又作为对话中的 text 消息写出，耗时逐字取本节的表；每次 claim 之前只读记下程序进程与电源；每轮程序之后人工抽查；作者运行期间协调者会话不留后台命令或 Monitor；运行期间不移动、不重启协调者会话；每次轮换的 `begin` 之前重核 T1 与会话版本，同一个会话里的轮换也做（设计第 4 节）。";
/** Step 9's rule for the 2.1.286 check (the paragraph after its command): the six items and the stop clause. Item (5) and the stop clause as
 * the coordinator's ruling R1 has them (open question 1 of part B): the built-in tool names equal one census set's, a new `mcp__` server prefix
 * stops, fewer `mcp__` tools (or new ones under a known prefix) are report content; no other exemption. */
const CHECK_2286_STOP = "以 1 或 2 退出即停止并报告（写明不符的项），处置同自测不通过：不换作者重做，不另生成自测；`mcp__` 工具比普查少、或在普查已有的服务前缀下多出，只记作报告内容（输出的 `mcpReport` 的 `missing` 与 `added`），不使第 (5) 项不符（协调者定案 R1：这一项是部署核对，不是所有者决定 Q4 所说的审计规则；少了 MCP 工具只减少能力，新的服务前缀即新的能力，`mcpReport.newServers` 不为空即不符）。";
const CHECK_2286_RULE = "它只读 run-10-blind 最新的 `verify-probes` 记录、自测 req-0001 的 `audit.json` 与它们点名的 4 个作者 transcript，只输出摘要、长度、种类与计数。须以 0 退出、`passed` 为真，即对每个探针与自测作者：(1) 记录只出自 Claude Code 2.1.286；(2) 收到的交回提示恰为 2.1.286 的全文（sha256 `e45814f1c2c1…`，341 字符），装置判为 `subagent_handback`、来源 `claude_code`，收到的 isMeta 文字都是 Claude Code 的提示，没有 2.1.284 的交回或催促提示；(3) 记录的 `finishedBy` 为 `parent_tool_result`；(4) prompt_snapshot 中 Plan 系统提示的正文（P0 的截法，从 “You are a software architect and planning specialist” 到 “You do NOT have access to file editing tools.”）sha256 为 `2e117a2e…`（2,274 字符，与 2.1.284 相同）；(5) 带 `tools` 的 prompt_snapshot，其中不以 `mcp__` 开头的内置工具名作为集合，恰等于 P0 普查的 2.1.284 Plan 三种集合之一的内置部分（`output/lightweight-impl/M12b/prep/cc2186/itemsB/survey-agents.json`，脚本钉住它的 sha256），并且没有一个 `mcp__` 工具的服务前缀（`mcp__<服务>__`）是三种集合都没有的；(6) 没有 `instructions`、`nested_memory`、`relevant_memories`、`account_memory_recall` 附件。" + CHECK_2286_STOP + "截断处理只有程序文本的对照（本机没有 2.1.286 的 max_tokens 样本）：运行中出现截断，照审计记下，不另设判据。";
// Review batch 4 (finding 11): the introduction's sentence on <C7>: every file it adds to P, and what step 0's git check proves.
const INTRO_C7 = "- 名字见下表；`--commit` 为 M12b 的部署提交 `<C7>`。它在 part A 的提交 P（`9abe1a3fb21e70e53371bf65b2bb7798280e8510`：装置适配 Claude Code 2.1.286、审计规则 v14、预算出口与测试；提交之前运行了 `release:prepare`）之上只多了本节、第 4 与 14 节的注记、第 6 节对审计规则 v14 的说明（“审计规则版本”一行与“审计规则 v14”一段）、计划、实施记录与规程测试（新文件 `blindProcedureM12b.test.ts`，`blindProcedureAttempt4.test.ts` 的两条正则）。第 0 步的 git 核对机械地证明装置、引擎、流程定义、自测生成器及其辅助与 P 相同；第 2a 步的钉值由 P 生成，靠的就是它（E5）。";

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
/** A command line's words, single-quoted values unquoted (the writing convention of sections 16-20). */
const words = (line: string) => [...line.matchAll(/'([^']*)'|(\S+)/g)].map(match => match[1] ?? match[2]);
const optionValues = (list: string[], name: string) => list.flatMap((word, index) => (word === name ? [list[index + 1]] : []));
const COMMAND = /^(?:node|npx|git|curl\.exe|powershell -NoProfile) /;
/** The node and npx commands written as code spans in the prose (the rotation's begin of step 12, abandon-prepare of step 2). */
const inline = (text: string) => [...text.matchAll(/`((?:node|npx) [^`]+)`/g)].map(match => match[1]);
const commands = (text: string) => [...blocks(text).flat(), ...inline(text)].filter(line => COMMAND.test(line)).map(words);
/** What a node line of steps 1, 14 or 15 lists or compares: the name of its list file, archive or author-tools. */
function listName(list: string[]): string {
  if (list[2] === "evidence-snapshot") return path.win32.basename(optionValues(list, "--out")[0] ?? "").replace(/-before\.json$/, "");
  if (list[2] === "evidence-compare") return path.win32.basename(optionValues(list, "--snapshot")[0] ?? "").replace(/-before\.json$/, "");
  if (list[2] === "verify-archive") return "archive";
  if (list[1] === AUTHOR_TOOLS) return "author-tools";
  return `?${list.slice(1, 3).join(" ")}`;
}

test("M12b: section 20's frozen-evidence lists pair (each snapshot under run-10's evidence directory compared once, into its -after file, with the same roots in the same order), with the names, roots and known values of the lists (run-09's four trees 4552ff86, the preparation's pins 0af3a3f2, the review's run-10 trees), in the order of steps 1 and 14 the notes count by", async () => {
  const text = await part("run-10");
  const all = await section(20);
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
    if (JSON.stringify(optionValues(compared[0], "--root")) !== JSON.stringify(optionValues(snapshot, "--root"))) problems.push(`${listName(snapshot)}: other roots when compared`);
    const list = LISTS[listName(snapshot)];
    if (!list) { problems.push(`an unknown list ${listName(snapshot)}`); continue; }
    if (JSON.stringify(optionValues(snapshot, "--root")) !== JSON.stringify(list.roots)) problems.push(`${listName(snapshot)}: roots ${JSON.stringify(optionValues(snapshot, "--root"))}`);
    if (JSON.stringify(optionValues(snapshot, "--expect")) !== JSON.stringify(list.expect ? [list.expect] : [])) problems.push(`${listName(snapshot)}: --expect ${JSON.stringify(optionValues(snapshot, "--expect"))}`);
  }
  for (const compare of compares) if (!snapshots.some(list => optionValues(list, "--out")[0] === optionValues(compare, "--snapshot")[0])) problems.push("a comparison without its snapshot");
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
    `第${place1("run08")}条为第 5 次尝试 run-08 的四棵树，须仍是 \`05fddd63…\``, `第${place1("bp879")}条为 \`E:\\qa\\879cb561\``, `第${place1("run09")}条为 run-09 的四棵树，须仍是 \`4552ff86…\`（带入来源未被改动）`,
    `第${place1("prep")}条为准备时的两个钉值目录与两个钉值 packets 根，须仍是 \`0af3a3f2…\``, `第${place1("env")}条是仓库 \`.venv\` 在本节的新基准`,
    `除第${place14("instance-env")}条（run-10 自己的环境，报告内容）与第${place14("author-tools")}条（作者的工具，报告内容）之外都须通过`,
    `第${place14("run09")}条即 run-09 的四棵树仍为第 1 步钉住的值，第${place14("prep")}条即准备时的钉值目录仍为第 1 步钉住的值`,
  ]) assert.ok(text.includes(note), `the notes say: ${note}`);
  // The introduction names the new pinned values, their saved listings, and the three kept from section 19.
  const intro = all.slice(0, all.indexOf("\n### run-10\n"));
  assert.ok(intro.includes(`\`${M12B}\\evidence\\run09-pin.json\`（\`4552ff86…\`，23,258 项`), "the saved listing of 4552ff86");
  assert.ok(intro.includes(`\`${M12B}\\evidence\\prep-pin.json\`（\`0af3a3f2…\`，4,996 项`), "the saved listing of 0af3a3f2");
  for (const value of ["run-09 `7c60e094…` 22,659 项", "run-09-blind `bd505155…` 233 项", "`E:\\qa\\0fb77f57` `dc6eb336…` 342 项", "`E:\\qa\\caafb81c` `2e9d36e5…` 24 项",
    "`81d64fd2…`、`1c694c2a…` 各 2,467 项", "`E:\\qa\\266d84ec` `32a464b7…` 31 项", "`E:\\qa\\e818ffc2` `fa63bde5…` 31 项"]) assert.ok(intro.includes(value), value);
  assert.match(intro, /run-06（`b90b23eb…`）、第 4 次尝试 run-07（`0c29a1e6…`）与第 5 次尝试 run-08（`05fddd63…`）照第 19 节钉住/);
  // The introduction numbers run-09's trees and the preparation's pins per step (step 14's fourth item, run-10's .venv, moves the later
  // items by one), and its snapshot-then-stop rule is step 1's (review batch 1 of part B).
  for (const note of [
    `第 1 步第${place1("run09")}条、第 14 步第${place14("run09")}条`, `第 1 步第${place1("prep")}条、第 14 步第${place14("prep")}条`,
    `第 1 步第${place1("run09")}或第${place1("prep")}条不符时，先以对应的列表作 \`--snapshot\``, `第 14 步第${place14("run09")}或第${place14("prep")}条不符，按第 14 步的处置`,
    `只由第 1 步第${place1("prep")}条与第 14 步第${place14("prep")}条只读列出`,
  ]) assert.ok(intro.includes(note), `the introduction says: ${note}`);
  assert.doesNotMatch(all, /第 1、14 步第[一二三四五六七八九十]+条/, "no item number for both steps");
  assert.doesNotMatch(intro.replace(/第 1 步第[一二三四五六七八九十]+或第[一二三四五六七八九十]+条不符时/g, ""), /第[一二三四五六七八九十]+或第[一二三四五六七八九十]+条不符时/,
    "no snapshot-then-stop rule without its step");
  // Step 15's review compares run-10's four trees before and after the reviewer, with no pinned value.
  const fifteen = await part("第 15 步：报告");
  assert.deepEqual(commands(fifteen).filter(list => list[0] === "node").map(list => [list[2], listName(list)]), [["evidence-snapshot", "review"], ["evidence-compare", "review"]]);
});

test("M12b: every command of section 20 names run-10's own instance, blind run, packets roots, self-test, stage, boundary and evidence; run-09 only as the carry source, its four trees and in a note; run-06, run-07, run-08 only as their trees; no acceptance by name; notes, labels and reasons name M12b run-10", async () => {
  const all = commands(await section(20));
  const problems: string[] = [];
  const only = (option: string, allowed: string[]) => {
    for (const value of all.flatMap(list => optionValues(list, option))) if (!allowed.includes(value)) problems.push(`${option} ${value}`);
  };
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
  only("--commit", ["<C7>"]);
  only("--canary-record", [CANARY]);
  only("--expect-stage", [RUN.stage]);
  only("--boundary", [RUN.boundary]);
  only("--input-tokens", ["800000"]);
  assert.deepEqual(problems, []);
  assert.ok(!all.some(list => list.includes("--accept-closed-unaudited") || list.includes("--accept-closed-unaudited-note")), "no acceptance by name: run-09-blind's own record passes");
  const generator = all.filter(list => list[0] === "npx" && list[2] === GENERATOR);
  assert.equal(generator.length, 1);
  assert.deepEqual(generator[0].slice(2), [GENERATOR, RUN.selftestDir, CANARY, RUN.selftestPackets, "--carry-from", RUN.carryFrom, "--carry-task", TASK,
    "--expect-stage", RUN.stage, "--input-tokens", "800000", "--boundary", RUN.boundary], "the generator, whole (design 1.4 item 2)");
  const prepares = all.filter(item => item[2] === "prepare");
  assert.equal(prepares.length, 1, "step 2 has exactly one prepare");
  assert.deepEqual(prepares[0].slice(2), ["prepare", "--target", RUN.instance, "--commit", "<C7>", "--blind-run", RUN.blind, "--packets-root", RUN.packets,
    "--canary-record", CANARY, "--carry-from", RUN.carryFrom, "--carry-task", TASK], "the prepare, whole");
  const controls = all.filter(list => list[2] === "control");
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
  }, {
    abandonPrepare: 1, servicesCommand: 1, verifyInstance: 1, declareLimit: 1, probeInspire: 1, verifyFirstCall: 1, verifyProbes: 1, verifySelftest: 1,
    beginRun: 2, beginSelftest: 1, auditFinalRun: 2, auditFinalSelftest: 1, claimSelftest: 1, close: 1,
  });
  // Control: only these five actions, once each; no exit at all (the D17 replacement and a prepared call at hard_budget are stops; the exit of
  // a storage_io pause, chosen under S3, takes section 4's generic form and is not written as a command here: decision B6, review batch 2).
  assert.deepEqual(Object.fromEntries(["execution-config", "boundary", "auto-on", "stop", "regenerate"].map(name => [name, action(name)])),
    { "execution-config": 1, boundary: 1, "auto-on": 1, stop: 1, regenerate: 1 });
  assert.equal(controls.length, 5, "no other control command");
  assert.deepEqual(controls.filter(item => optionValues(item, "--action")[0] === "boundary").map(item => optionValues(item, "--stage")), [[RUN.boundary]]);
  assert.deepEqual(controls.filter(item => optionValues(item, "--action")[0] === "regenerate").map(item => optionValues(item, "--stage")), [["<id>"]]);
  const control = await import(blindUrl("control.mjs")) as { optionsTaken(action: string): string[]; BUDGET_OPTIONS: readonly { option: string }[] };
  for (const item of controls) {
    const name = optionValues(item, "--action")[0];
    const given = item.filter(word => word.startsWith("--")).map(word => word.slice(2));
    for (const option of given) assert.ok(control.optionsTaken(name).includes(option), `control --action ${name} does not take --${option} (part A, A15)`);
  }
  const budgetOptions = control.BUDGET_OPTIONS.map(item => `--${item.option}`);
  assert.deepEqual(all.filter(list => list.some(word => budgetOptions.includes(word) || word === "--exit" || word === "--model")).map(list => list.join(" ")), [],
    "no exit, no model, no budget value: section 20 sets no budget and takes no exit (E8, part A coordinator's ruling)");
  const labels = all.filter(list => list[2] === "begin" && optionValues(list, "--run")[0] === RUN.blind).map(list => optionValues(list, "--label")[0]).sort();
  assert.deepEqual(labels, ["M12b run-10 coordinator, epoch 1", "M12b run-10 coordinator, epoch <K>"], "step 10's begin and the rotation's");
  const lifecycle = blocks(await section(20)).flat().filter(line => line.startsWith("powershell -NoProfile ")).map(words).map(list => optionValues(list, "-Action")[0]);
  assert.deepEqual(lifecycle, ["start", "stop", "status"]);
  const pairs = all.filter(list => list[1] === COMPARE_REQUESTS).map(list => list.slice(2));
  assert.deepEqual(pairs, [
    [`${RUN.selftestPackets}\\req-0001`, `${RUN.pinPackets[0]}\\req-0001`, ">", `${RUN.evidence}selftest-vs-pin-req0001.json`],
    [`${RUN.selftestPackets}\\req-0001`, `${RUN.packets}\\req-0001`, ">", `${RUN.evidence}selftest-vs-run10-req0001.json`],
  ], "step 2a against the preparation's pin, step 11 against run-10's req-0001 (two file names)");
  assert.deepEqual(all.filter(list => list[1] === AUTHOR_TOOLS).map(list => list.slice(2)), [[RUN.blind, `${RUN.evidence}author-tools.json`]]);
  assert.deepEqual(all.filter(list => list[1] === CC2286_CHECK).map(list => list.slice(2)), [[RUN.blind, selftestRun, ">", `${RUN.evidence}cc2286-check.json`]]);
  // curl.exe: read-only GETs on the instance's own backend, no method, body or output option.
  const reads = blocks(await section(20)).flat().filter(line => /^curl(?:\.exe)?\s/.test(line));
  const api = `http://127.0.0.1:8791/api/v4/lightweight`;
  // Step 4 (status, task view), step 8 (execution-config), step 12 (executions after each program round), the stop (executions), the
  // task view after an exit continue_with_limitation (the D17 replacement, review batch 2), step 13 (task view, executions).
  assert.deepEqual(reads, [`curl.exe -s ${api}/status`, `curl.exe -s ${api}/tasks/${TASK}`, `curl.exe -s ${api}/tasks/${TASK}/execution-config`,
    `curl.exe -s ${api}/tasks/${TASK}/executions`, `curl.exe -s ${api}/tasks/${TASK}/executions`, `curl.exe -s ${api}/tasks/${TASK}`, `curl.exe -s ${api}/tasks/${TASK}`,
    `curl.exe -s ${api}/tasks/${TASK}/executions`]);
  for (const line of reads) assert.doesNotMatch(line, /\s(?:-X|--request|-d|--data\S*|-F|--form|-T|--upload-file|-o|-O|--output|--remote-name|--create-dirs)(?:\s|=|$)|>/, line);
  for (const value of all.flatMap(list => ["--note", "--label", "--reason"].flatMap(option => optionValues(list, option)))) {
    assert.ok(value.startsWith("M12b run-10"), `a note that does not name M12b run-10: ${value}`);
    assert.doesNotMatch(value, /'/, "no apostrophe in a note");
  }
  // PowerShell writes only run-10's evidence and outputs, and names only run-10's instance.
  for (const line of blocks(await section(20)).flat()) {
    const assigned = /^\$(?:out|power|logs) = '([^']*)'$/.exec(line);
    if (assigned) assert.ok(assigned[1].startsWith(RUN.evidence) || assigned[1].startsWith(RUN.outputs), `PowerShell writes ${assigned[1]}`);
    if (/^(?:& |robocopy |Copy-Item )/.test(line)) {
      for (const value of words(line)) if (value.includes("\\lightweight-validation\\")) assert.ok(value.startsWith(`${RUN.instance}\\`), `PowerShell names ${value}`);
    }
  }
  for (const list of all) {
    for (const [index, value] of list.entries()) {
      const before = list[index - 1];
      if (/run-09|0fb77f57|caafb81c/.test(value)) assert.ok(["--carry-from", "--root", "--note"].includes(before), `run-09 named by ${before}: ${value}`);
      if (/run-0[678]|c767dbec|50545512|447902fd|911416da|c22bc495|fff6d615/.test(value)) assert.ok(before === "--root", `an earlier run named by ${before}: ${value}`);
      if (/run-0[1-5]-blind|run-0[3-5](?:\\|$)|7bcb9346|a533c9b8|fe91abe4|fa70cec1|879cb561/.test(value)) assert.ok(before === "--root", `an earlier run named by ${before}: ${value}`);
      if (/4be01400|<C[1-6]>|<R6>|<P>/.test(value)) assert.fail(`section 20 names ${value}`);
    }
  }
});

test("M12b: in section 20 every line of a block led by node or npx is a command both shells run or a note, a block led by git holds only git -C on the repository, no line is a bare curl; the convention lists <C7>, <K> and <id>, every angle-bracket placeholder of a command line is one of them in single quotes, and P is the literal sha", async () => {
  const twenty = await section(20);
  const found = blocks(twenty);
  const problems: string[] = [];
  for (const line of found.flat()) if (/^curl(?:\s|$)/.test(line)) problems.push(`a bare curl: ${line}`);
  for (const block of found) {
    if (/^(?:node|npx) /.test(block[0] ?? "")) for (const line of block) if (line && !/^(?:node |npx |powershell -NoProfile |curl\.exe |（)/.test(line)) problems.push(`in a block led by node or npx: ${line}`);
    if (/^git /.test(block[0] ?? "")) for (const line of block) if (line && !line.startsWith(`git -C '${ROOT}' `)) problems.push(`in a block led by git: ${line}`);
  }
  const convention = twenty.split("\n").find(line => line.startsWith("**写法约定。**")) ?? "";
  const listed = [...convention.matchAll(/`(<[A-Za-z0-9]+>)`/g)].map(match => match[1]);
  assert.deepEqual([...listed].sort(), ["<C7>", "<K>", "<id>"]);
  assert.match(convention, /part A 的提交 P 一律写作 40 位的字面 sha，不是占位/);
  for (const line of [...found.flat(), ...inline(twenty)].filter(item => COMMAND.test(item))) {
    const outside = line.replace(/'[^']*'/g, "''");
    if (outside.includes("<")) problems.push(`a < outside single quotes: ${line}`);
    if (outside.replace(/ > ''$/, "").includes(">")) problems.push(`a > that is not the redirect to a quoted file: ${line}`);
    for (const match of line.matchAll(/<[A-Za-z0-9]+>/g)) if (!listed.includes(match[0])) problems.push(`${match[0]} is not listed: ${line}`);
  }
  assert.deepEqual(problems, []);
  assert.doesNotMatch(twenty, /<P>/, "P is written as its sha");
  assert.ok(twenty.includes(P), "P's sha");
});

test("M12b: section 20's packets roots (run-10, its self-test, the spare, and the two roots of the preparation's pins) are five different names that nothing before section 20 names; the table, the commands and the spare sentence agree", async () => {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const before = text.slice(0, text.indexOf("\n## 20 "));
  const roots = [RUN.packets, RUN.selftestPackets, RUN.spareSelftestPackets, ...RUN.pinPackets];
  assert.equal(new Set(roots).size, 5);
  for (const root of roots) assert.ok(!before.includes(path.win32.basename(root)), `${root} is named before section 20`);
  const twenty = await section(20);
  assert.ok(twenty.includes(`| packets 根 | \`${RUN.packets}\` |`));
  assert.ok(twenty.includes(`| 自测的 packets 根 | \`${RUN.selftestPackets}\` |`));
  assert.ok(twenty.includes(`\`${RUN.selftestDir}-2\` 与 \`${RUN.spareSelftestPackets}\``));
  assert.ok(twenty.includes(`\`${RUN.pinPackets[0]}\`、\`${RUN.pinPackets[1]}\` 已由生成器建立`));
  assert.ok(twenty.includes("第 19 节的备用自测 packets 根 `E:\\qa\\4be01400` 从未建立，不再使用"));
  const all = commands(twenty);
  assert.ok(all.some(list => optionValues(list, "--packets-root")[0] === RUN.packets));
  assert.ok(all.some(list => list[0] === "npx" && list.includes(RUN.selftestPackets)));
  for (const pin of RUN.pinPackets) assert.ok(all.some(list => list[2] === "evidence-snapshot" && optionValues(list, "--root").includes(pin)), `${pin} is listed by step 1`);
});

test("M12b (S2, T1, E1): step 12 writes each reminder to logs\\s2-reminders.txt with its UTC time and as a visible chat line, with the expected times word for word (the S2 rule whole, the record before every claim and the check after every program round word for word, review batch 4); step 9 names it; step 0 reads the session's Claude Code version (2.1.286, in transcripts.mjs's checked versions), the stall limit, the four helper shas and the AC-power briefing", async () => {
  const text = await part("run-10");
  const twelve = text.slice(text.indexOf("**第 12 步：运行**"), text.indexOf("**停止时**"));
  const s2 = bullet(twelve, "派发之前的提醒（S2），落盘并写出。**");
  assert.match(s2, /每次用 Agent 工具派发作者之前（含第 9 步的三个探针、自测作者与补派；三个探针在一条消息中并行派发时，那条消息之前写一行即可）/);
  assert.ok(s2.includes(`1. 把一行提醒连同 UTC 时刻追加到 \`${RUN.outputs}logs\\s2-reminders.txt\``), "on disk, with the UTC time");
  assert.ok(s2.includes("2. 把同一行作为对话中的 text 消息写出（不是只写在 thinking 中）"), "as a chat line");
  assert.ok(s2.includes("3. 然后才调用 Agent 工具。"));
  assert.ok(s2.includes("一行的格式为 `<UTC> | <req> | <stage>（工具轮 n） | 预计 <表中原文> | 作者运行期间请不要在本会话中发消息或按停止，有事请在另一个会话中询问`"), "the line's form (design 5.3)");
  // Design 5.3's table, line by line, word for word.
  const table = s2.split("\n").filter(line => /^ {2}- /.test(line)).map(line => line.trim());
  assert.deepEqual(table, [
    "- 探针 ×3：约 2–5 分钟。",
    "- 自测与 programming_plan：约 15–35 分钟，可能到 90 分钟（调用时限）。",
    "- program_data_preparation 与 program_execution：每轮约 15–50 分钟，可能到 90 分钟（调用时限）；不含两次请求之间的程序运行。",
    "- computation_review：没有盲测实测，可能到 90 分钟（调用时限）。",
    "- evidence_synthesis：没有盲测实测，可能到 90 分钟（调用时限）。",
  ]);
  assert.match(s2, /不到达应用或作者，不是操作者输入/);
  assert.match(s2, /第 15 步对账三个数：派发的次数、`s2-reminders\.txt` 的行数、协调者会话 jsonl 中 text 型提醒的条数/);
  // Review batch 4 (finding 10): the S2 rule word for word, the whole bullet, so that no exemption (a line in thinking only, dispatching
  // first, a redispatch without the chat line) can be added to it; outside it section 20 says nothing about thinking.
  assert.equal(s2, S2_RULE, "the S2 rule, word for word");
  const twenty = await section(20);
  assert.equal(twenty.split(s2).length - 1, 1, "the S2 rule, once");
  assert.doesNotMatch(twenty.split(s2).join(""), /thinking/, "thinking is named only in the S2 rule");
  assert.doesNotMatch(twenty, /thinking 中亦可|thinking 中即可|只写在 thinking 中也/, "no S2 line in thinking only");
  assert.equal(twenty.split("\n").find(line => line.startsWith("- 第 12 步：")), INTRO_STEP12, "the introduction's step 12, word for word");
  const nine = step(text, "9");
  assert.match(nine, /3 个新的探针（同第 17 节 run-06 第 9 步；派发之前先按第 12 步写 S2 的一行提醒，落盘并写出：`探针 ×3`，预计 约 2–5 分钟）/);
  // The self-test's block in the order it is run (review batch 2): begin, the pre-claim record (step 12's PowerShell, since this claim is not
  // made by the step script), claim, then the S2 line before the dispatch (written after the claim, decision B1).
  const selftestBlock = blocks(nine).find(block => block.some(line => line.startsWith("node tools/lightweight/blind/blind.mjs claim "))) ?? [];
  const at = (pattern: RegExp) => selftestBlock.findIndex(line => pattern.test(line));
  const order = [at(/^node \S+ begin /), at(/^（claim 之前：运行第 12 步“claim 之前的只读记录”中的那一段 PowerShell，记下程序进程与电源；这次 claim 不经步进脚本）$/),
    at(/^node \S+ claim /), at(/^（Agent 工具，subagent_type Plan，前台，逐字发送 claim 返回的 prompt，description 用返回值；派发之前按第 12 步写 S2 的一行提醒，落盘并写出）$/), at(/^node \S+ publish /)];
  assert.deepEqual(order, [0, 1, 2, 3, 4], `the self-test block's order: ${JSON.stringify(selftestBlock)}`);
  assert.ok(!selftestBlock.slice(order[2]).some(line => line.includes("claim 之前")), "nothing to do before the claim is written after it");
  // Step 12's other run rules.
  assert.match(twelve, /\*\*作者运行期间\*\*：协调者会话中不留后台命令或 Monitor/);
  assert.match(twelve, /\*\*运行期间不移动、不重启协调者会话\*\*/);
  assert.match(twelve, /在 `logs\\programs\.txt` 追加：execId、段与工具轮、退出码、时长、stdout 与 stderr 的字节数、产出（个数与字节），以及 `source\/`、`outputs\/`、`receipt\.md` 是否都在/);
  assert.match(twelve, /程序接近时限时不延长，页面与 API 都不用（E9）/);
  assert.ok(twelve.includes(`相邻两条记录之间的最长间隔，写进 \`${RUN.outputs}logs\\silences.txt\``));
  // T1 and the version before every rotation's begin, the same session too (design section 4, the watchdog row; review batch 2): a block of
  // its own that writes logs\stall-check-epoch-<K>-<session id>.txt with its own exists-guard (step 0's block writes step0\cc-version.txt
  // and throws once it exists), reading the session's jsonl by CLAUDE_CODE_SESSION_ID (never the newest file of F--).
  const rotation = twelve.split("\n").find(line => line.startsWith("- 轮换照第 4 节")) ?? "";
  assert.match(rotation, /每次轮换的 `begin` 之前先做下一条的再核对，同一个会话里的轮换也做（设计第 4 节“看门狗”一行/);
  // Review batch 3 (finding 8, already fixed by batch 2): the rotation line, the re-check's lead-in and its rule after the block word for
  // word, so that no exception (such as beginning anyway when the block reads nothing) can be added to them.
  assert.equal(rotation, `- 轮换照第 4 节，新纪元以 \`node tools/lightweight/blind/blind.mjs begin --run '${RUN.blind}' --label 'M12b run-10 coordinator, epoch <K>'\` 开始。每次轮换的 \`begin\` 之前先做下一条的再核对，同一个会话里的轮换也做（设计第 4 节“看门狗”一行：T1 两条在第 0 步与每次轮换的 \`begin\` 之前重核，版本也一起重核），并记下会话有没有换。`);
  assert.doesNotMatch(twelve, /不必重核|不必重跑/, "no rotation is exempt");
  const recheck = bullet(twelve, "停滞时限与版本的再核对（T1）。**");
  assert.match(recheck, /每次轮换对 run-10-blind 做 `begin` 之前，在将要做 `begin` 的会话中（第 0 步核对过的协调者会话，或会话意外结束之后接手的会话、轮换时另开的会话）运行下面的 PowerShell/);
  assert.equal(recheck.split("\n")[0], "- **停滞时限与版本的再核对（T1）。** 每次轮换对 run-10-blind 做 `begin` 之前，在将要做 `begin` 的会话中（第 0 步核对过的协调者会话，或会话意外结束之后接手的会话、轮换时另开的会话）运行下面的 PowerShell。它把第 0 步停滞时限的两条与会话的版本写进 `logs\\` 下的一份新文件，文件名为 `stall-check-epoch-<K>-` 加会话的 id（`<K>` 为将要开始的纪元号），有自己的“已存在即停”，不碰 `step0\\`；会话的 jsonl 同第 0 步，按 `CLAUDE_CODE_SESSION_ID` 取，不取最近写入的那个：",
    "the re-check's lead-in, word for word");
  assert.equal(recheck.slice(recheck.lastIndexOf("```") + 3).trim(), "输出三行，依次须为 `5400000`、`f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`（同第 0 步），与该会话 jsonl 的文件名、`version`、该记录的时刻与 `sessionId`：`sessionId` 须与文件名中的 id 相同，`version` 须为 2.1.286。变量没有设或 jsonl 不在时这一段即抛出、没有输出（同第 0 步，不另取、不改命令），也算不符。任一条不符就不做 `begin`，结束这个会话，由以 `F:\\` 为工作目录、在设置文件写入之后启动的会话接手；接手的会话同样先运行这一段（文件名带会话的 id，不与先前那份相撞）。",
    "the re-check's rule, word for word: everything after its block");
  assert.equal(blocks(recheck).length, 1, "the re-check has one block");
  const recheckBlock = blocks(recheck)[0] ?? [];
  assert.equal(recheckBlock[0], `$logs = '${RUN.outputs}logs'`);
  for (const line of ["$id = $env:CLAUDE_CODE_SESSION_ID", "if (-not $id) { throw 'CLAUDE_CODE_SESSION_ID is not set' }", "$out = Join-Path $logs ('stall-check-epoch-<K>-' + $id + '.txt')",
    "if (Test-Path -LiteralPath $out) { throw \"$out already exists\" }", "$jsonl = Join-Path $projects ($id + '.jsonl')",
    "$settings = (Get-FileHash -Algorithm SHA256 -LiteralPath 'X:\\.claude\\settings.local.json').Hash.ToLower()"]) assert.ok(recheckBlock.includes(line), `the re-check has ${line}`);
  assert.ok(recheckBlock.some(line => line.includes("$($env:CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS)`n$settings`n$(Split-Path -Leaf $jsonl) $($last.version) $($last.timestamp) $($last.sessionId)`n")), "the three lines it writes");
  assert.ok(!recheckBlock.some(line => line.includes("step0")), "the re-check never touches step0\\");
  assert.ok(recheck.includes("输出三行，依次须为 `5400000`、`f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`（同第 0 步）"), "the expected values");
  assert.match(recheck, /`sessionId` 须与文件名中的 id 相同，`version` 须为 2\.1\.286。变量没有设或 jsonl 不在时这一段即抛出、没有输出（同第 0 步，不另取、不改命令），也算不符。任一条不符就不做 `begin`，结束这个会话/);
  assert.doesNotMatch(await section(20), /Sort-Object LastWriteTimeUtc|Get-ChildItem -LiteralPath \$projects/, "no session read as the newest jsonl");
  // Before each claim: the python processes under run-10 and the battery, read only; the self-test's claim with the same PowerShell.
  const claimRecord = bullet(twelve, "claim 之前的只读记录**");
  const filter = blocks(claimRecord).flat().find(line => line.startsWith("$procs = ")) ?? "";
  assert.ok(filter.includes("$_.Name -like 'python*.exe' -and $_.CommandLine -like '*\\lightweight-validation\\run-10\\*'"), filter);
  assert.match(claimRecord, /`logs\\python-procs\.txt`[^；]*与 `logs\\power-watch\.txt`（`Win32_Battery\.BatteryStatus`）/);
  assert.match(claimRecord, /`BatteryStatus` 不是 2 即刻简报所有者，照常派发/);
  // Review batch 4 (finding 10): before every claim (design 5.1 (b)(c)), word for word: the lead-in, the PowerShell and the rule after it.
  assert.equal(claimRecord.split("\n")[0], CLAIM_RECORD_LEAD, "the record before every claim, word for word");
  assert.deepEqual(blocks(claimRecord), [CLAIM_RECORD_BLOCK], "the pre-claim PowerShell, line by line");
  assert.equal(claimRecord.slice(claimRecord.lastIndexOf("```") + 3).trim(), CLAIM_RECORD_RULE, "the pre-claim rule, word for word");
  // After every program round, word for word: the lead-in, the one read-only GET and the rule after it.
  const programs = bullet(twelve, "程序的人工抽查**");
  assert.equal(programs.split("\n")[0], PROGRAMS_LEAD, "the check after every program round, word for word");
  assert.deepEqual(blocks(programs), [[`curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/${TASK}/executions`]]);
  assert.equal(programs.slice(programs.lastIndexOf("```") + 3).trim(), PROGRAMS_RULE, "the program rule, word for word");

  const zero = step(text, "0");
  assert.match(zero, /新文件须逐个 `git add`：`server\/tests\/lightweight\/blindProcedureM12b\.test\.ts`/);
  // T1: the stall limit, read from the session's environment, and the settings file by its sha256.
  const stall = blocks(zero).find(block => block[0]?.startsWith("$env:")) ?? [];
  assert.deepEqual(stall, ["$env:CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS", "(Get-FileHash -Algorithm SHA256 -LiteralPath 'X:\\.claude\\settings.local.json').Hash.ToLower()"]);
  assert.ok(zero.includes("依次须输出 `5400000` 与 `f82de3d46b96136b724648b1ba368d8f4a7f15ce3df9736ba96906375ebdc78e`"), "the expected values");
  assert.match(zero, /协调者会话须在该文件写入（2026-10-02T04:33Z）之后启动。P0 核对过 2\.1\.286 照旧先读这个变量（单位为毫秒），T1 照旧适用。任一条不符即停止/);
  // E1: the session's version from its own jsonl, 2.1.286, which the harness has checked (the procedure and the code cannot drift apart).
  const { CUT_HANDLING_CHECKED_VERSIONS } = await import(blindUrl("transcripts.mjs")) as { CUT_HANDLING_CHECKED_VERSIONS: readonly string[] };
  const versions = [...zero.matchAll(/Claude Code (\d+\.\d+\.\d+)/g)].map(match => match[1]);
  assert.deepEqual([...new Set(versions)], ["2.1.286"], "step 0 names one Claude Code version");
  assert.ok(CUT_HANDLING_CHECKED_VERSIONS.includes("2.1.286"), "transcripts.mjs has checked 2.1.286 (part A, E18 (2))");
  assert.match(zero, /协调者会话运行在 Claude Code 2\.1\.286 上（`CUT_HANDLING_CHECKED_VERSIONS` 之中/);
  const version = blocks(zero).find(block => block[0]?.startsWith("$projects = ")) ?? [];
  assert.equal(version[0], "$projects = Join-Path $env:USERPROFILE '.claude\\projects\\F--'");
  assert.deepEqual(version.slice(1, 5), ["$id = $env:CLAUDE_CODE_SESSION_ID", "if (-not $id) { throw 'CLAUDE_CODE_SESSION_ID is not set' }", "$jsonl = Join-Path $projects ($id + '.jsonl')",
    "if (-not (Test-Path -LiteralPath $jsonl)) { throw \"$jsonl does not exist\" }"], "the session's own jsonl, by its id (review batch 2)");
  assert.ok(version.some(line => line.includes("Where-Object { $_ -and $_.version })[-1]")), "the last record with a version");
  assert.match(zero, /输出的四项依次为 jsonl 的文件名、`version`、该记录的时刻与它的 `sessionId`。jsonl 按本会话的 id 取，不取最近写入的那个/);
  assert.match(zero, /`sessionId` 须与文件名中的 id 相同，`version` 须为 `2\.1\.286`/);
  assert.ok(version.includes(`$out = '${RUN.outputs}step0\\cc-version.txt'`), "saved as step0\\cc-version.txt");
  assert.match(zero, /版本不同即停下：新版本须先按第 5 节只读对照程序文本、再在新版本上重做作者自测/);
  // The helper scripts by their sha256 (E11), the step script copied into step0.
  const helpers = blocks(zero).find(block => block[0]?.startsWith("(Get-FileHash") && block[0].includes("m12b-step.mjs")) ?? [];
  assert.equal(helpers.length, 5);
  for (const [index, name] of ["M12b\\coordinator\\m12b-step.mjs", "M11b\\fix-selftest-comparable\\evidence\\compare-requests.mjs", "M11b\\attempt4-prep\\author-tools.mjs", "M12b\\coordinator\\m12b-cc2286-check.mjs"].entries()) {
    assert.equal(helpers[index], `(Get-FileHash -Algorithm SHA256 -LiteralPath '${IMPL}\\${name}').Hash.ToLower()`);
  }
  assert.equal(helpers[4], `Copy-Item -LiteralPath '${M12B}\\coordinator\\m12b-step.mjs' -Destination '${RUN.outputs}step0\\m12b-step.mjs'`);
  assert.ok(zero.includes("前四条依次须输出 `95e795294d80808efb8bf61ebd8840a9caccd66a149228e0d5abb09f7bd77161`、`d5e5fae3a9f93da9ac4c33895882355929679ea16457b1f688c1d3ae6d63bca5`、`975f357676e4793714da671c2ea1db350e1726f03f861283b801c296c5ef54de`、`f9aa0967e5415da2d111158d8bd245afd5e03e0ae392e13718c37af8241c506e`"),
    "the helper scripts' sha256 (the check script as changed for the coordinator's ruling R1)");
  // The briefing (E12) and the battery before the power record (0a).
  assert.match(zero, /简报：运行期间请接交流电、开盖、亮屏；拔电后程序计时照走/);
  const zeroA = step(text, "0a");
  assert.deepEqual(blocks(zeroA)[0], ["@(Get-CimInstance -ClassName Win32_Battery | ForEach-Object { $_.BatteryStatus }) -join ','"]);
  assert.match(zeroA, /须输出 `2`（接交流电源）；不是 2 就先简报所有者接上交流电，等接上之后再读/);
  assert.match(zeroA, /记录的 `batteryStatus` 须为 2/);
});

test("M12b: step 0 checks <C7> read-only: P to <C7> changes no harness, engine, definition or generator; M12a to P lists exactly part A's seven files and the two release files (the coordinator's ruling (i)); run-09-blind keeps its one audit-final", async () => {
  const zero = step(await part("run-10"), "0");
  const git = blocks(zero).find(block => block[0]?.startsWith("git ")) ?? [];
  assert.deepEqual(git, [
    `git -C '${ROOT}' rev-parse HEAD`,
    `git -C '${ROOT}' ls-tree --name-only '<C7>' -- tools/lightweight/blind/instruction-v4.txt tools/lightweight/blind/spawn-prompt-v1.txt`,
    `git -C '${ROOT}' --no-optional-locks status --porcelain --untracked-files=all -- tools/lightweight server/tests/lightweight docs/lightweight/blind-procedure.md`,
    `git -C '${ROOT}' --no-optional-locks diff --name-only ${P} '<C7>' -- tools/lightweight server/src shared/lightweight-flow server/tests/lightweight/scripts server/tests/lightweight/helpers`,
    `git -C '${ROOT}' --no-optional-locks diff --name-only ${M12A} ${P} -- tools/lightweight server/src shared server/tests/lightweight/scripts server/tests/lightweight/helpers`,
  ]);
  assert.match(zero, /第四条须没有输出：`<C7>` 的装置、引擎、流程定义、自测生成器及其辅助都与 P 相同/);
  const lines = ["server/src/generated/releaseContract.generated.ts", "shared/release-contract.generated.mjs", "tools/lightweight/blind/audit.mjs", "tools/lightweight/blind/blind.mjs",
    "tools/lightweight/blind/control.mjs", "tools/lightweight/blind/operatorEvents.mjs", "tools/lightweight/blind/run.mjs", "tools/lightweight/blind/transcripts.mjs", "tools/lightweight/run-quick-layer.mjs"];
  assert.ok(zero.includes(`第五条须恰好输出 9 行，依次为 ${lines.map(line => `\`${line}\``).join("、")}：`), "the fifth command's nine lines, in git's order");
  assert.match(zero, /part A 协调者定案 \(i\)：提交 P 之前运行 `release:prepare`/);
  assert.match(zero, /run-09-blind 只有一份 audit-final：`E:\\示例\\autophysicistv4\\output\\lightweight-validation\\run-09-blind\\audit-final-2026-10-02T10-10-46-064Z\.json`（sha256 `9d82d3ea…`/);
  assert.match(zero, /没有 `\.audit-final-\*\.partial`/);
  assert.match(zero, /run-09 的任务停在 calculation_need_check 之后的边界（`waiting_user\(stop_boundary\)`，位置在 programming_plan，没有在途调用）/);
  assert.match(zero, /M12a 协调者定案中的授权/);
});

test("M12b: step 2 carries 46 calls at level 4 from run-09 (bound 10, carried 36, closed 0; run-09-blind's 9d82d3ea; run-09's manifest with E13's five earlier records); step 2a binds the self-test to the preparation's pin before any dispatch (513d0074, 382,601 B, 3,609 lines, 24 parts, v4; 不符即停止) with no earlier pinned value; step 11 binds it to run-10's req-0001 before the claim", async () => {
  const text = await part("run-10");
  const two = step(text, "2");
  for (const value of ["`carry.calls` 为 46", "`origins` 为 bound 10、carried 36、closed 0，`levels` [1, 2, 3, 4]", "`audit-final-2026-10-02T10-10-46-064Z.json`（sha256 `9d82d3ea…`",
    "`acceptedBy` 为 `passed`，`closedUnauditedAccepted` 为空", "sha256 `0deb21f9…`", "它的 `earlierLevelsCompared` 恰为 E13 的五份记录", "`staleReadings` 与 `lackingBaselines` 预期为空",
    "`beforeStart` 的生成命令 `--carry-from` 为 run-09", "1,895 个、286,100,782 B"]) assert.ok(two.includes(value), `step 2 requires ${value}`);
  const intro = (await section(20)).split("\n### run-10\n")[0];
  assert.match(intro, /run-06-blind 的 audit-final `1ac4dff3…`、run-06 的清单 `d48d6243…`、run-02-blind 的 audit-final `d835f3de…`、run-02 的清单 `1737c3aa…`、run-01-blind 的 audit-final `15f0d43b…`/);
  assert.match(intro, /链为 run-01 → run-02 → run-06 → run-09 → run-10/);
  const twoA = step(text, "2a");
  for (const value of ["`stage` 为 programming_plan", "`carriedCalls` 为 46", "`offeredTools` 恰为 search、acquire、extract_source、list_files、read_file、write_file、python 这 7 个",
    "`AutoPhysicist lightweight flow 0.7.0: stage 17 of 25, Programming Plan (programming_plan)`",
    "`Remaining budget: requests: not set (46 requests sent so far in this task, this one not counted); cost: not set; time: not set. Writing reserve for drafting, review and the Final Report: not set.`",
    "`differingLines` 为 [5]", "`eachIsTheCallLine` 为 [true]", "`equalWithCallIdMasked` 为真", "`maskedSha256` 两者都为 `513d0074…`", "`bytes` 都为 382,601", "`lines` 都为 3,609", "`parts` 都为 24",
    "`instructionSha256` 两者都是 v4（`019f0eed…`）", `\`${M12B}\\prep\\selftest-pin.json\` 的钉值`]) assert.ok(twoA.includes(value), `step 2a requires ${value}`);
  assert.match(twoA, /不符即停止并报告：不能确认自测就是 run-10 将要回答的那个请求/);
  assert.match(twoA, /然后与准备时的钉值请求逐行比对/);
  assert.match(twoA, /不做“停止时”的 close、stop 与 audit-final/);
  assert.match(twoA, /M12a 演练的 382,434 B 不是钉值/);
  assert.doesNotMatch(twoA, /不是停止条件/);
  // The 13 carried executions: 4 by run-06 (stages 9-12, carried into run-09) and 9 by run-09 (stages 13-16), all under definition 0.6.0
  // (review batch 1 of part B; step 14 says the same).
  assert.ok(twoA.includes("带入的旧执行记录（13 次程序运行：run-06 在第 9–12 段的 4 次、run-09 在第 13–16 段的 9 次，都在定义 0.6.0 时写下，没有回执）没有被补写回执"),
    "step 2a attributes the carried executions to run-06 and run-09");
  for (const stale of ["cd8828fe", "267,085", "2,424"]) assert.ok(!(await section(20)).includes(stale), `section 20 keeps ${stale}`);
  const eleven = text.slice(text.indexOf("\n11. ") + 1, text.indexOf("**第 12 步：运行**"));
  assert.match(eleven, /记录的 `first\.stageId` 为 programming_plan，`carriedCallsExcluded` 为 46/);
  assert.match(eleven, /run-10 的 req-0001 收下之后、claim 之前/);
  assert.match(eleven, /`maskedSha256` 两者都为 `513d0074…`、`bytes` 都为 382,601、`parts` 都为 24/);
  assert.match(eleven, /这是约束：/);
  assert.match(eleven, /不符即不 claim，按下文“停止时”：`close` req-0001、`control --action stop`、audit-final 及其后各条/);
  assert.doesNotMatch(eleven, /不是停止条件/);
});

test("M12b: step 4 reads /status (0.7.0, content 989173c6ff0c) and the task view (no budget) read-only; step 9 checks the 2.1.286 forms P0 read from the program text, read only, and stops on a mismatch (its rule word for word, review batch 4); step 13 waits for the boundary after evidence_synthesis (manuscript_draft, 21 delivered, no open call, nothing pending, no stop in next), audit rules v14 and 46/46 with its criteria word for word (passed, or passedExceptClosed), then the orphan-process checks on run-10's root; step 14 lists Kernel-Power 105", async () => {
  const text = await part("run-10");
  const four = step(text, "4");
  assert.match(four, /`runCarriedCalls`（等于 46）/);
  assert.match(four, /第一条须 `definitionVersion` 为 `0\.7\.0`、`definitionContentSha256` 以 `989173c6ff0c` 开头（0\.7\.0 已在实例中生效，M12a 已知限制 9），否则停止/);
  assert.match(four, /`requestLimit`、`costLimit`、`timeLimitMs`、`writingReserveRequests`、`writingReserveCost`、`writingReserveTimeMs` 与 `usage\.budget` 中 `requests`、`cost`、`time` 三项的 `limit` 都须为 null（E8，预算不设），否则停止/);
  assert.match(four, /`step0\\status\.json` 与 `step0\\task-view-step4\.json`/);
  const nine = step(text, "9");
  for (const value of ["`offlineSelftest` 的 `engineCalls.carried` 为 46", "记录的 `claudeCodeVersion` 都为 2.1.286", "`publish` 以 `AUTHOR_NOT_FINISHED` 拒绝",
    "The author wrote nothing after its delivered hand-back (the message that carried it was written by Claude Code 2.1.286;",
    "sha256 `e45814f1c2c1…`，341 字符", "装置判为 `subagent_handback`、来源 `claude_code`", "记录的 `finishedBy` 为 `parent_tool_result`", "sha256 为 `2e117a2e…`（2,274 字符，与 2.1.284 相同）",
    "恰等于 P0 普查的 2.1.284 Plan 三种集合之一的内置部分", "是三种集合都没有的", "没有 `instructions`、`nested_memory`、`relevant_memories`、`account_memory_recall` 附件", "以 1 或 2 退出即停止并报告"]) {
    assert.ok(nine.includes(value), `step 9 says ${value}`);
  }
  // Review batch 4 (finding 10): the 2.1.286 check's rule word for word, its stop clause to its closing punctuation, and no exemption in
  // step 9 other than the one the coordinator's ruling R1 makes (open question 1 of part B): fewer `mcp__` tools, or new ones under a census
  // server prefix, are report content; a new server prefix and any built-in difference stop.
  assert.deepEqual(nine.split("\n").map(line => line.trim()).filter(line => line.startsWith("它只读 run-10-blind 最新的")), [CHECK_2286_RULE], "the 2.1.286 rule, word for word");
  assert.equal(nine.split(CHECK_2286_STOP).length - 1, 1, "the stop clause with ruling R1, word for word, once");
  assert.equal(nine.split("只记作报告内容").length - 1, 1, "report content only where ruling R1 puts it");
  assert.doesNotMatch(nine, /照常继续|照样继续|不必停|亦可/, "no exemption in step 9");
  const thirteen = bold(text, "第 13 步**");
  assert.match(thirteen, /到达 evidence_synthesis 之后的停止边界：任务为 `waiting_user\(stop_boundary\)`，位置在 manuscript_draft，已交付 21 段（第 17–21 段由 run-10 交付）/);
  assert.match(thirteen, /`auditRulesVersion` 为 `lightweight-blind-audit-rules-v14`（E18），`engineCalls\.carried` 的 count 与 unchanged 都为 46/);
  // Review batch 3 (finding 7): the boundary's other preconditions (no open call, nothing pending at the relay, no stop in `next`) and the
  // audit-final criteria (passed, or passedExceptClosed with an accepted close; nothing contaminated or unverified; ...), word for word,
  // the criteria right after step 13's audit-final command.
  assert.equal(thirteen.split("\n")[0], "**第 13 步**（到达 evidence_synthesis 之后的停止边界：任务为 `waiting_user(stop_boundary)`，位置在 manuscript_draft，已交付 21 段（第 17–21 段由 run-10 交付），没有在途调用，中继无 pending，`next` 没有停止动作；服务仍在运行、中继 idle）。先只读存档任务视图与执行记录（回答分别存为 `logs\\task-view-step13.json` 与 `logs\\executions-step13.json`）：",
    "step 13's boundary preconditions, word for word");
  const criteria = "判据同第 17 节 run-06 第 13 步，只是 `auditRulesVersion` 为 `lightweight-blind-audit-rules-v14`（E18），`engineCalls.carried` 的 count 与 unchanged 都为 46：`passed` 为真（有被接受的关闭时 `passedExceptClosed` 为真）；`contaminated` 为空；`claudeCodeVersions.unverified` 为空；`operatorInputs.engineReconciliation` 的 `unrecorded`、`recordedTwice`、`unknownAccounts` 为空，`unchainedRecords.controlIntents` 为空；`authorRanPrograms` 为空；`deploymentChecks` 的 `author-selftest` 写着 `selftestReadOnly` 为真、`otherToolRecords` 为空；有关闭的请求时，`closedRequests[].authors` 的 `clean` 与 `forced` 都为真。然后停服务：";
  assert.ok(thirteen.includes(`\n\`\`\`\nnode tools/lightweight/blind/blind.mjs audit-final --run '${RUN.blind}'\n\`\`\`\n${criteria}\n\`\`\`\n`), "step 13's audit-final criteria, word for word, right after its audit-final");
  assert.equal(thirteen.split("\n").filter(line => line.startsWith("判据")).length, 1, "one criteria line in step 13");
  assert.match(thirteen, /`logs\\task-view-step13\.json` 与 `logs\\executions-step13\.json`/);
  assert.match(thirteen, /任务视图的 `runConfig\.requestLimit` 须仍为 null、`runConfig\.modelId` 须仍与第 4 步保存的任务视图相同（中继模型）：运行中没有发生 D17 的替换；不符即按预写的停止第 1 条，按“停止时”结束，不做下面各条/,
    "step 13 is not reached after a D17 replacement (review batch 2)");
  const orphan = blocks(thirteen).find(block => block[0]?.startsWith("$out = ")) ?? [];
  assert.equal(orphan[0], `$out = '${RUN.evidence}python-processes.json'`);
  assert.ok(orphan.includes("$needle = '\\lightweight-validation' + '\\run-10\\'"), "the filter is run-10's root, split so that the scan does not match itself");
  assert.ok(orphan.some(line => line.includes("Where-Object { $_.CommandLine -like ('*' + $needle + '*') }")), "any name");
  assert.match(thirteen, /`count` 须为 0/);
  assert.match(thirteen, /run-10\\\.lightweight-instance\\services\\services-stopped-\*\.json`：其 `stopped\[\]\.descendants` 中名字为 `python\*\.exe` 的进程，不论 `stopped` 是否为真，都列为孤儿/);
  const fourteen = bold(text, "第 14 步**");
  const kernel = blocks(fourteen).flat();
  assert.ok(kernel.some(line => line.includes("Id = 1, 42, 105, 107, 506, 507;")) && kernel.some(line => line.includes("ids = @(1, 42, 105, 107, 506, 507);")), "Kernel-Power 105 (E12)");
  assert.match(fourteen, /带入的 13 个旧执行目录/);
  assert.ok(fourteen.includes("带入的 13 个旧执行目录（run-06 在第 9–12 段的 4 次、run-09 在第 13–16 段的 9 次程序运行，都在定义 0.6.0 时写下）另只读比对"),
    "step 14 attributes the carried executions to run-06 and run-09");
  assert.doesNotMatch(await section(20), /run-09 的 13 次|（run-09 的程序运行/, "no carried execution credited to run-09 alone");
});

test("M12b: the D17 replacement and a prepared call at hard_budget are pre-written stops (the part A coordinator's ruling, E3); the D17 stop is keyed on the replacement, seen in the task view after an exit continue_with_limitation, and holds at whatever halt comes next (stop_boundary first, as the conservative boundary makes it), step 13's position included; section 20 sets no budget and takes no exit", async () => {
  const text = await part("run-10");
  const stops = bold(text, "预写的停止");
  assert.match(stops, /本节从不设预算（E8），所以 run-10 的运行设置中出现请求预算、出现 `technical_pause\(hard_budget\)`，都只能来自决定 D17 的替换/);
  // Review batch 2: the replacement also sets a conservative stop boundary, which halts the run at stop_boundary before any hard_budget
  // (engine.ts conservativeBoundary: the last delivered stage when the current one has sent nothing, else the current stage), so the stop
  // is keyed on the replacement itself.
  assert.match(stops, /1\. \*\*D17 的替换一经出现，运行就在它之后的下一个停点按“停止时”结束，不论那个停点是什么。\*\*/);
  assert.match(stops, /任务视图的 `runConfig\.requestLimit` 为已发出的请求数（不再是 null）、`runConfig\.modelId` 为 null、Auto 关、停止边界改为保守值；活动记录有 D17 的说明/);
  assert.match(stops, /保守的边界（`engine\.ts` 的 `conservativeBoundary`）通常使运行先停在 `waiting_user\(stop_boundary\)`，而不是 hard_budget：当前阶段还没有发出请求时，边界为最后交付的阶段，运行当即停下；已发出时，边界为当前阶段，在途的回答交付这一阶段之后停下；只有这一阶段还要再发请求（工具轮）时，才先停在 `technical_pause\(hard_budget\)`/);
  assert.match(stops, /所以本条以替换本身为准，不以 hard_budget 为准：停点是 `waiting_user\(stop_boundary\)`、`technical_pause\(hard_budget\)` 还是别的暂停或等待都一样；停点恰是第 13 步的位置（evidence_synthesis 之后，位置在 manuscript_draft）也按“停止时”结束，不做第 13 步，不算 M12b 完成/);
  assert.match(stops, /此后不再做 `boundary`、`auto-on`，\*\*不执行出口 `adjust_budget`\*\*：替换件的 modelId 为 null，`adjust_budget` 之后的下一个调用落在手动通道、不落在中继模型上，audit-final 必以 `engineCalls\.otherModel` 不通过（`blindControlBudget\.test\.ts` 实测；part A 协调者定案/);
  assert.doesNotMatch(stops, /此后出现 hard_budget 即停止/, "the stop is not keyed on hard_budget");
  assert.match(stops, /hard_budget 时 open call 为 prepared（已准备、未发出）即停止（E3）/);
  // How the replacement is seen: the task view, read only, after every exit continue_with_limitation.
  assert.match(stops, /替换只能出现在出口 `continue_with_limitation` 之后。走了这个出口（不论读不出的是不是 `control\.json`），先只读读一次任务视图（回答存为 `logs\\task-view-after-limitation\.json`）/);
  assert.deepEqual(blocks(stops).flat(), [`curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/${TASK}`]);
  assert.match(stops, /`runConfig\.requestLimit` 不为 null 或 `runConfig\.modelId` 为 null，即发生了替换，第 1 条随即适用/);
  // The storage_io pause itself: no pre-written exit (B6); the exit chosen under S3 takes section 4's generic form, never adjust_budget.
  assert.match(stops, /`technical_pause\(storage_io\)` 本身（M9–M11b 从未出现）没有预写的出口（M12b 准备 part B 的决定 B6）：协调者先只读查看任务视图的暂停说明与出口（`retry`、`continue_with_limitation`），按 S3 决定，用第 4 节“经接口的控制操作”的通用形式记录（`--action exit`，`--exit` 为 `retry` 或 `continue_with_limitation`，`--note` 以 `M12b run-10` 开头，不带 `--model` 与预算参数），并写进报告/);
  assert.match(stops, /本节一概不用；本节也不经页面或运行设置改预算或模型/);
  const intro = (await section(20)).split("\n### run-10\n")[0];
  assert.match(intro, /决定 D17 的替换（`control\.json` 读不出而被替换）一经出现，运行就在下一个停点按“停止时”结束，不论那个停点是 stop_boundary 还是 hard_budget/);
  const atStop = bold(text, "停止时");
  assert.match(atStop, /以及下面两条预写的停止/);
  assert.match(atStop, /没有 `status` 为 `running` 或 `starting` 的记录/);
  assert.match(atStop, /再试用 run-11，由 run-09 带入（run-09 不会被改动），M13b 顺延为 run-12（E16）/);
  assert.ok(blocks(atStop).flat().some(line => line === `curl.exe -s http://127.0.0.1:8791/api/v4/lightweight/tasks/${TASK}/executions`));
});

test("M12b: M12b is complete only through step 13's boundary after evidence_synthesis, its audit-final by step 13's criteria (passed, or passedExceptClosed with an accepted close), 46/46 carried, step 14 (but its fourth and fourteenth items) and the plan's acceptance, the rule word for word; 即 M12b 完成 is written once in the whole procedure, no other wording declares M12b complete, never for a stop", async () => {
  const fifteen = await part("第 15 步：报告");
  const done = fifteen.slice(fifteen.indexOf("M12b 完成的条件："));
  assert.ok(done.length > "M12b 完成的条件：".length, "step 15 says what completes M12b");
  for (const piece of ["evidence_synthesis 之后的 `waiting_user(stop_boundary)`", "位置在 manuscript_draft", "第 17–21 段都由 run-10 交付", "46/46", "第 14 步须通过的各条（除第四、第十四条之外）",
    "5/5 阶段交付、Python 失败不暂停、无孤儿进程、统计完整、完成盲评", "以上同时成立，即 M12b 完成",
    "按“停止时”结束的 run-10（D7、D8、本节预写的停止或所有者叫停），无论其 audit-final 如何，都不算 M12b 完成",
    // Review batch 3 (finding 7): step 13's audit-final criteria are part of the completion rule (attempt 6's "第 13 步的 audit-final" piece).
    "run-10 到达第 13 步（任务为 evidence_synthesis 之后的 `waiting_user(stop_boundary)`，位置在 manuscript_draft，已交付 21 段，第 17–21 段都由 run-10 交付）",
    "第 13 步的 audit-final 满足本节第 13 步的判据（`passed` 为真，或有被接受的关闭时 `passedExceptClosed` 为真；`engineCalls.carried` 46/46 未变）",
    "第 14 步须通过的各条（除第四、第十四条之外）都通过", "实施计划 M12b 的其余验收成立（5/5 阶段交付、Python 失败不暂停、无孤儿进程、统计完整、完成盲评）"]) {
    assert.ok(done.includes(piece), `the completion sentence says ${piece}`);
  }
  // The completion rule word for word, the last paragraph of section 20, so that nothing in it can be dropped or added.
  const DONE = "M12b 完成的条件：run-10 到达第 13 步（任务为 evidence_synthesis 之后的 `waiting_user(stop_boundary)`，位置在 manuscript_draft，已交付 21 段，第 17–21 段都由 run-10 交付）；第 13 步的 audit-final 满足本节第 13 步的判据（`passed` 为真，或有被接受的关闭时 `passedExceptClosed` 为真；`engineCalls.carried` 46/46 未变）；第 14 步须通过的各条（除第四、第十四条之外）都通过；实施计划 M12b 的其余验收成立（5/5 阶段交付、Python 失败不暂停、无孤儿进程、统计完整、完成盲评）。以上同时成立，即 M12b 完成；之后按实施计划进入 M13a（S3）。按“停止时”结束的 run-10（D7、D8、本节预写的停止或所有者叫停），无论其 audit-final 如何，都不算 M12b 完成，按 E16 再试（run-11，由 run-09 带入）。";
  assert.equal(done.trim(), DONE, "the completion rule, word for word");
  const whole = await fs.readFile(PROCEDURE, "utf8");
  assert.equal(whole.split("即 M12b 完成").length - 1, 1, "即 M12b 完成, once");
  // Review batch 3 (finding 7): no other wording anywhere in the procedure declares M12b complete (attempt 6's guard, widened): outside the
  // completion rule, M12b is named next to 完成, 告成, 达成, 通过 or 验收成立 only in "不算 M12b 完成" (the D17 stop), and nowhere in section 20
  // does a passing audit-final lead to completion.
  assert.equal(whole.split(DONE).length - 1, 1, "the completion rule, once");
  const elsewhere = whole.split(DONE).join("");
  assert.doesNotMatch(elsewhere.replace(/不算 M12b 完成/g, ""), /M12b[^。；\n]{0,8}(?:完成|告成|达成|通过|验收成立)|(?:完成|通过)[^。；\n]{0,4}M12b/, "no other completion wording");
  assert.doesNotMatch((await section(20)).split(DONE).join(""), /audit-final[^。\n]{0,30}通过[^。\n]*(?:完成|告成|达成)/, "no completion by a passing audit-final");
  // Step 15: the report of design 5.5 and the independent blind review (E6).
  assert.ok(fifteen.includes(`\`${M12B}\\m12b-report.md\``));
  assert.match(fifteen, /“中继没有 usage，只能实测时间与请求数两项预算，报告中注明”/);
  assert.match(fifteen, /\*\*独立盲评\*\*（E6）：第 14 步之后，由一个新的、不参与运行的 Plan 型审阅者在前台审阅；派发之前同样写一行 S2 提醒/);
  assert.match(fifteen, /盲评的原文只给所有者/);
  assert.match(fifteen, /三处证据（`logs\\python-procs\.txt`、`services-stopped-\*\.json` 的 descendants、`evidence\\run-10\\python-processes\.json`）/);
  const plan = await fs.readFile(path.join(REPOSITORY, "docs", "v4-lightweight-implementation-plan.md"), "utf8");
  assert.ok(plan.includes("- 中继没有 usage，只能实测时间与请求数两项预算，报告中注明。"), "the plan's sentence step 15 quotes");
  // The blind review's 待复核 rule cites the plan's risk row by its text, not by a line number (review batch 1 of part B: part B's own
  // plan edit moved the row from :1303 to :1305).
  assert.match(fifteen, /并标“待复核”（计划第 8 节“风险与缓解”中“分段、跨版本的证据效力有限”一行）/);
  assert.doesNotMatch(await section(20), /计划 :\d/, "no plan line cited by its number");
  const risksAt = plan.indexOf("\n## 8 风险与缓解");
  assert.ok(risksAt >= 0, "the plan's section 8");
  const risksEnd = plan.indexOf("\n## ", risksAt + 1);
  const rows = plan.slice(risksAt, risksEnd < 0 ? undefined : risksEnd).split(/\r?\n/).filter(line => line.startsWith("| 分段、跨版本的证据效力有限"));
  assert.equal(rows.length, 1, "the plan's section 8 has the cited row once");
  assert.ok(rows[0].includes("标\"待复核\"，由盲评检查"), "the cited row says 标\"待复核\"，由盲评检查");
});

test("M12b (review batch 4): section 20's introduction lists every file <C7> adds to P and says what step 0's git check proves; section 6 names audit rules v14 first, as audit.mjs does, and its paragraph 审计规则 v14 states E18's three changes as transcripts.mjs has them, with no relaxation; step 13 judges by the same version", async () => {
  // Finding 11: the sentence word for word (the attempt-4 test's two regexes and section 6 among what <C7> adds; step 0's git check proves
  // the harness, engine, definition, generator and helpers are P's, not that the list is complete).
  const twenty = await section(20);
  const intro = twenty.split("\n### run-10\n")[0];
  assert.equal(intro.split("\n").find(line => line.startsWith("- 名字见下表")), INTRO_C7, "the sentence on <C7>, word for word");
  assert.doesNotMatch(twenty, /机械地证明这一点/);
  for (const file of ["blindProcedureM12b.test.ts", "blindProcedureAttempt4.test.ts"]) await fs.access(path.join(REPOSITORY, "server", "tests", "lightweight", file));
  assert.match(step(await part("run-10"), "0"), /第四条须没有输出：`<C7>` 的装置、引擎、流程定义、自测生成器及其辅助都与 P 相同/, "what step 0's fourth command proves, as the introduction says");
  assert.ok(intro.includes("其余判定与 v13 相同；见第 6 节“审计规则 v14”"), "the introduction points at section 6");

  // Finding 12 (part A's handoff, section 7 item 2): wherever the procedure names the current rules, v14. M286: the current rules are v15
  // (the row names it first, its paragraph follows v14's); what the procedure said of run-10 (v14) stays. M287 part A: the current rules are
  // v16 (the row names it first, then v15; its paragraph follows v15's, before the one on audit-final).
  const { AUDIT_RULES_VERSION } = await import(blindUrl("audit.mjs")) as { AUDIT_RULES_VERSION: string };
  assert.equal(AUDIT_RULES_VERSION, "lightweight-blind-audit-rules-v16");
  const six = await section(6);
  const rows = six.split("\n").filter(line => line.startsWith("| 审计规则版本 |"));
  assert.equal(rows.length, 1, "section 6's rules-version row");
  assert.equal([...rows[0].matchAll(/`(lightweight-blind-audit-rules-v\d+)`/g)][0]?.[1], AUDIT_RULES_VERSION, "the row names audit.mjs's current rules first");
  assert.ok(rows[0].includes(`（\`audit.mjs\` 的 \`AUDIT_RULES_VERSION\`；M287 part A 起为 \`${AUDIT_RULES_VERSION}\`，见本节末“审计规则 v16”；M286 起为 \`lightweight-blind-audit-rules-v15\`，见本节末“审计规则 v15”；`
    + "M12b 准备 part A 起为 `lightweight-blind-audit-rules-v14`，见本节末“审计规则 v14”；M11b 第 1 次尝试起为 `lightweight-blind-audit-rules-v13`，见本节末“审计规则 v13”；"));
  const heads = six.split("\n").map(line => /^\*\*审计规则 (v\d+)（/.exec(line)?.[1]).filter(Boolean);
  assert.deepEqual(heads, ["v9", "v10", "v11", "v12", "v13", "v14", "v15", "v16"], "one paragraph per version since v9, v16 the last");
  const v14 = six.slice(six.indexOf("\n**审计规则 v14（") + 1, six.indexOf("\n\n**审计规则 v15（"));
  const v15 = six.slice(six.indexOf("\n**审计规则 v15（") + 1, six.indexOf("\n\n**审计规则 v16（"));
  const v16 = six.slice(six.indexOf("\n**审计规则 v16（") + 1, six.indexOf("\n\n**audit-final** 另核对："));
  assert.ok(v15.startsWith("**审计规则 v15（M286，2026-10-29；Claude Code 2.1.309；") && v15.includes("只做三处，其余判定与 v14 相同") && !v15.includes("审计规则 v16"), "v15's paragraph, before v16's");
  assert.ok(v16.startsWith("**审计规则 v16（M287，2026-10-29；") && v16.includes("其余与 v15 相同") && v16.includes("`blindAuditRulesV16.test.ts`"), "v16's paragraph, before the one on audit-final");
  assert.ok(v14.startsWith("**审计规则 v14（M12b 准备 part A，2026-10-03；Claude Code 2.1.286；") && v14.length > 0, "the paragraph comes before the one on audit-final");
  assert.match(v14, /只做三处，其余判定与 v13 相同/);
  const transcripts = await import(blindUrl("transcripts.mjs")) as { SUBAGENT_HANDBACK_NOTICE_2_1_286: string; HANDBACK_SEND_ENFORCE_NOTICE_2_1_286: string;
    CUT_HANDLING_CHECKED_VERSIONS: readonly string[]; MEMORY_ATTACHMENT_TYPES: readonly string[] };
  const short = (value: string) => createHash("sha256").update(value, "utf8").digest("hex").slice(0, 12);
  const handback = transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286, reminder = transcripts.HANDBACK_SEND_ENFORCE_NOTICE_2_1_286;
  assert.ok(v14.includes(`2.1.286 的 SubagentHandback 提示（${handback.length} 个字符，sha256 \`${short(handback)}…\`）与催促提示 \`[handback-send-enforce]\`（${reminder.length} 个字符，sha256 \`${short(reminder)}…\`）是 Claude Code 的提示，各只认整段全文；2.1.284 的旧文照认`),
    "E18 (1): the two notices as transcripts.mjs has them");
  assert.ok(step(await part("run-10"), "9").includes(`sha256 \`${short(handback)}…\`，${handback.length} 字符`), "step 9 checks the same notice");
  assert.ok(v14.includes(`（\`CUT_HANDLING_CHECKED_VERSIONS\` 为 ${transcripts.CUT_HANDLING_CHECKED_VERSIONS.join("、")}；第 5 节）`), "E18 (2): the cut-checked versions as transcripts.mjs has them");
  assert.ok(transcripts.MEMORY_ATTACHMENT_TYPES.includes("account_memory_recall"));
  assert.ok(v14.includes("3. **`account_memory_recall` 计入记忆附件**（`MEMORY_ATTACHMENT_TYPES`）"), "E18 (3)");
  assert.ok(v14.includes("本版没有放宽任何判定。"), "no relaxation");
  assert.doesNotMatch(v14, /放宽了|改为放宽|只差 `mcp__`/, "no relaxation added");
  // The two earlier mentions of a "审计规则 v14" in section 12 the paragraph explains (relaxations considered and not adopted).
  const twelve = await section(12);
  for (const name of ["- 作答说明 v3 与 shell 读取", "- 作答说明 v4 与只读自测"]) {
    const at = twelve.indexOf(`\n${name}`);
    assert.ok(at >= 0, name);
    const end = twelve.indexOf("\n- ", at + 1);
    assert.ok(twelve.slice(at, end < 0 ? undefined : end).includes("审计规则 v14"), `${name} names a 审计规则 v14`);
  }
  // Step 13 judges by the current rules.
  assert.ok(bold(await part("run-10"), "第 13 步**").includes("`auditRulesVersion` 为 `lightweight-blind-audit-rules-v14`（E18）"), "run-10's step 13 names the rules of its time");
});

test("M12b (the coordinator's ruling R2, open question 3): sections 1, 5 and 12 keep what they said then about 2.1.284 and carry four short notes 〔2026-10-03 注：…〕 (from section 20 the rules are v14 and the checked build 2.1.286: the two notices by their full texts, a delivered hand-back ends the author's run and is published after the parent records completed); section 12 lists P0's three known limits", async () => {
  const text = await fs.readFile(PROCEDURE, "utf8");
  const before20 = text.slice(0, text.indexOf("\n## 20 "));
  const sectionAt = (index: number) => Number(/^\n## (\d+) /.exec(before20.slice(before20.lastIndexOf("\n## ", index)))?.[1]);
  const notes = [...before20.matchAll(/〔2026-10-03 注：[^〕\n]*〕/g)];
  assert.deepEqual(notes.map(match => sectionAt(match.index ?? 0)), [1, 5, 5, 12], "one note in section 1, two in section 5, one in section 12, none elsewhere before section 20");
  assert.equal(before20.split("〔2026-10-03").length - 1, 4, "no other note of 2026-10-03 before section 20");
  for (const [note] of notes) {
    assert.match(note, /^〔2026-10-03 注：第 20 节（M12b）起/);
    assert.match(note, /审计规则 v14|（审计规则 v14）/);
    assert.match(note, /2\.1\.286/);
    assert.ok(note.length < 260, `a short note: ${note.length} characters`);
  }
  // Each note ends its line: the historical text before it is kept.
  const lineOf = (index: number) => before20.slice(before20.lastIndexOf("\n", index) + 1, before20.indexOf("\n", index));
  const [one, cut, notice, twelve] = notes.map(match => ({ note: match[0], line: lineOf(match.index ?? 0) }));
  for (const item of [one, cut, notice, twelve]) assert.ok(item.line.endsWith(item.note), "the note ends its line");
  assert.ok(one.line.startsWith("- **作者的交付通道**（M8.1）：") && one.line.includes("据 Claude Code 2.1.284 的程序文本") && one.line.includes("再写一句简短附言"), "section 1 keeps its text");
  assert.ok(one.note.includes("核对过的 Claude Code 构建为 2.1.286") && one.note.includes("交回提示与催促提示各按 2.1.286 的全文识别")
    && one.note.includes("成功的交回即结束作者的运行") && one.note.includes("答案只在父会话记下 Agent 调用 completed 之后发布（`finishedBy` 为 `parent_tool_result`）"), one.note);
  assert.ok(cut.line.includes("于是 2.1.284 加入清单") && cut.note.includes("清单中另有 2.1.286，同样只对照了程序文本"), "section 5's cut-handling list");
  const transcripts = await import(blindUrl("transcripts.mjs")) as { SUBAGENT_HANDBACK_NOTICE_2_1_286: string; HANDBACK_SEND_ENFORCE_NOTICE_2_1_286: string; CUT_HANDLING_CHECKED_VERSIONS: readonly string[] };
  assert.ok(transcripts.CUT_HANDLING_CHECKED_VERSIONS.includes("2.1.286"));
  assert.ok(notice.line.includes("304 个字符，sha256 06c8efab…") && notice.note.includes(`它的交回提示（${transcripts.SUBAGENT_HANDBACK_NOTICE_2_1_286.length} 个字符）与催促提示（${transcripts.HANDBACK_SEND_ENFORCE_NOTICE_2_1_286.length} 个字符）同样各只认整段全文`)
    && notice.note.includes("成功的交回即结束作者的运行，答案只在父会话记下 Agent 调用 completed 之后发布"), "section 5's notice: the 2.1.286 texts' lengths as transcripts.mjs has them");
  assert.ok(twelve.line.includes("M10b 第 0 步起另有 2.1.284）成立") && twelve.note.includes("另有 2.1.286（审计规则 v14）"), "section 12's cut-handling versions");
  // Section 12: P0's three known limits, a bullet of its own before the one on v11 and 2.1.284.
  const twelveText = await section(12);
  const head = "- 审计规则 v14 与 Claude Code 2.1.286（2026-10-03 补记，协调者定案 R2；";
  assert.equal(twelveText.split(`\n${head}`).length - 1, 1);
  const at = twelveText.indexOf(`\n${head}`) + 1;
  const limits = twelveText.slice(at, twelveText.indexOf("\n- ", at + 1)).split("\n");
  assert.ok(twelveText.slice(twelveText.indexOf("\n- ", at + 1) + 1).startsWith("- 审计规则 v11 与 Claude Code 2.1.284（M10b 第 0 步，第 5、6 节；"), "before the bullet on v11");
  assert.equal(limits.length, 4, "the head and three limits");
  assert.ok(limits[1].startsWith("  - 截断处理只对照了程序文本：") && limits[1].includes("本机没有 2.1.286 被 max_tokens 截断的消息"), limits[1]);
  assert.ok(limits[2].startsWith("  - Plan 的系统提示与 2.1.286 的交回形状") && limits[2].includes("第一次实测是第 20 节第 9 步的探针与自测"), limits[2]);
  assert.ok(limits[3].startsWith("  - 协调者会话被转入新会话（continued-in）或被别的会话接管（adopt）时") && limits[3].includes("答案发布不了") && limits[3].includes("运行期间不移动、不重启协调者会话"), limits[3]);
  assert.ok(text.slice(text.indexOf("\n## 20 ")).includes("不转入新会话（continued-in："), "section 20's step 12 says what the third limit points at");
  // Outside section 6 (the row and the paragraph of v14) and the notes and the bullet, sections 1-19 do not name 2.1.286: nothing else was rewritten.
  const six = await section(6);
  let rest = before20.split(six).join("");
  for (const [note] of notes) rest = rest.split(note).join("");
  rest = rest.split(limits.join("\n")).join("");
  assert.doesNotMatch(rest, /2\.1\.286/);
});

test("M12b: the read-back of section 20's step 8 names run-10's interpreter, 3,600,000 ms and 1,048,576 B, the python defaults of the flow definition; run as written in Windows PowerShell 5.1 against a stub on a port from port 0 (its host and port replaced), it prints the configuration the stub answers", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 60_000 }, async t => {
  const eight = step(await part("run-10"), "8");
  const definition = JSON.parse(await fs.readFile(DEFINITION, "utf8")) as { runtimeDefaults: { python: { timeoutMs: number; outputBytes: number } } };
  assert.deepEqual(definition.runtimeDefaults.python, { timeoutMs: 3_600_000, outputBytes: 1_048_576 });
  assert.match(eight, /`curl\.exe` 的回答须写着 run-10 的解释器（不再是 run-09 的）、`timeoutMs` 为 3600000、`outputBytes` 为 1048576、`workingDirectory` 为 `working`/);
  assert.match(eight, /流程定义 `shared\/lightweight-flow\/definition\.json` 的 `runtimeDefaults\.python`（3,600,000 ms、1,048,576 B）/);
  assert.match(eight, /恰为 `python-flint` 一条/);
  const reads = blocks(eight).flat().filter(line => /^curl(?:\.exe)?\s/.test(line));
  assert.equal(reads.length, 1);
  const answer = JSON.stringify({ schemaVersion: 1, pythonExecutable: "C:\\fixture\\run-10\\.venv\\Scripts\\python.exe", workingDirectory: "working",
    timeoutMs: definition.runtimeDefaults.python.timeoutMs, outputBytes: definition.runtimeDefaults.python.outputBytes, configured: true });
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

/** Runs a script in Windows PowerShell 5.1 (-EncodedCommand, so the command line quotes nothing), with the given environment variables set or, undefined, removed. */
function powershell(script: string, env: Record<string, string | undefined>): Promise<{ code: number | null; stdout: string; stderr: string }> {
  // Windows PowerShell 5.1 must discover its own Desktop modules, not inherit a PS7 host's Core modules.
  // An explicitly supplied module path, like any caller-owned environment override, is still respected.
  const names = ["PSMODULEPATH", ...Object.keys(env).map(name => name.toUpperCase())];
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !names.includes(name.toUpperCase())));
  const given = Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));
  return new Promise(resolve => {
    execFile("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      { encoding: "utf8", windowsHide: true, timeout: 45_000, env: { ...base, ...given } },
      (error, stdout, stderr) => resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }));
  });
}
/** The lines of a block with each `from` replaced; every `from` must be on exactly one line (the block keeps its shape). */
function replaced(block: string[], replacements: [string, string][]): string {
  let lines = block;
  for (const [from, to] of replacements) {
    assert.equal(lines.filter(line => line.includes(from)).length, 1, `${from} is on one line of the block`);
    lines = lines.map(line => line.split(from).join(to));
  }
  return lines.join("\n");
}
const outputLines = (stdout: string) => stdout.split(/\r?\n/).filter(line => line.trim() !== "");

test("M12b (review batch 2): step 0's version block and step 12's re-check before a rotation's begin run as written in Windows PowerShell 5.1 (their output paths and the settings file replaced): both read the session's jsonl by CLAUDE_CODE_SESSION_ID although another session's jsonl is newer; the re-check writes its own file under logs\\ after step 0's file exists, refuses to overwrite it, and a takeover session writes another", { skip: process.platform !== "win32" && "Windows PowerShell only", timeout: 120_000 }, async t => {
  const text = await part("run-10");
  const zero = step(text, "0");
  const versionBlock = blocks(zero).find(block => block[0]?.startsWith("$projects = ")) ?? [];
  const twelve = text.slice(text.indexOf("**第 12 步：运行**"), text.indexOf("**停止时**"));
  const recheckBlock = blocks(bullet(twelve, "停滞时限与版本的再核对（T1）。**"))[0] ?? [];
  assert.ok(versionBlock.length > 0 && recheckBlock.length > 0, "both blocks");

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "m12b-version-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, "home");
  const projects = path.join(home, ".claude", "projects", "F--");
  await fs.mkdir(projects, { recursive: true });
  const session = "0f0f0f0f-1234-4abc-8def-0123456789ab";
  const other = "11111111-2222-4333-8444-555555555555";
  const record = (id: string, version: string, timestamp: string) => JSON.stringify({ type: "assistant", version, timestamp, sessionId: id });
  await fs.writeFile(path.join(projects, `${session}.jsonl`), [JSON.stringify({ type: "summary" }), record(session, "2.1.284", "2026-10-03T08:00:00.000Z"),
    record(session, "2.1.286", "2026-10-03T09:00:00.000Z"), "not json", JSON.stringify({ type: "file-history-snapshot" })].join("\n") + "\n");
  // Another F:\ session writing later (the briefing sends the owner to another session): the newest jsonl is not this session's.
  const otherFile = path.join(projects, `${other}.jsonl`);
  await fs.writeFile(otherFile, `${record(other, "2.1.999", "2026-10-03T10:00:00.000Z")}\n`);
  const later = new Date(Date.now() + 60_000);
  await fs.utimes(otherFile, later, later);
  const settings = path.join(tmp, "settings.local.json");
  await fs.writeFile(settings, "{\"env\":{\"CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS\":\"5400000\"}}\n");
  const settingsSha = createHash("sha256").update(await fs.readFile(settings)).digest("hex");
  const env = (id: string | undefined) => ({ USERPROFILE: home, CLAUDE_CODE_SESSION_ID: id, CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS: "5400000" });

  const versionScript = replaced(versionBlock, [[`'${RUN.outputs}step0\\cc-version.txt'`, `'${tmp}\\step0\\cc-version.txt'`]]);
  const recheckScript = replaced(recheckBlock, [[`'${RUN.outputs}logs'`, `'${tmp}\\logs'`], ["'X:\\.claude\\settings.local.json'", `'${settings}'`], ["<K>", "7"]]);
  const versionLine = `${session}.jsonl 2.1.286 2026-10-03T09:00:00.000Z ${session}`;

  const first = await powershell(versionScript, env(session));
  assert.deepEqual([first.code, outputLines(first.stdout)], [0, [versionLine]], first.stderr);
  assert.equal(await fs.readFile(path.join(tmp, "step0", "cc-version.txt"), "utf8"), `${versionLine}\n`);
  const again = await powershell(versionScript, env(session));
  assert.notEqual(again.code, 0, "step 0's block is not run twice");
  assert.match(again.stderr, /cc-version\.txt already exists/);

  // The re-check before a rotation's begin, in the same session: its own file, step 0's file already there.
  const check = await powershell(recheckScript, env(session));
  assert.deepEqual([check.code, outputLines(check.stdout)], [0, ["5400000", settingsSha, versionLine]], check.stderr);
  const written = path.join(tmp, "logs", `stall-check-epoch-7-${session}.txt`);
  assert.equal(await fs.readFile(written, "utf8"), `5400000\n${settingsSha}\n${versionLine}\n`);
  const twice = await powershell(recheckScript, env(session));
  assert.notEqual(twice.code, 0, "the re-check never overwrites its file");
  assert.match(twice.stderr, /already exists/);
  assert.equal(await fs.readFile(written, "utf8"), `5400000\n${settingsSha}\n${versionLine}\n`, "unchanged");
  // A takeover session for the same epoch writes its own file and reads its own jsonl (here a version the procedure refuses).
  const takeover = await powershell(recheckScript, env(other));
  assert.deepEqual([takeover.code, outputLines(takeover.stdout)], [0, ["5400000", settingsSha, `${other}.jsonl 2.1.999 2026-10-03T10:00:00.000Z ${other}`]], takeover.stderr);
  // Without the session's id the block reads nothing and writes nothing.
  const unset = await powershell(recheckScript, env(undefined));
  assert.notEqual(unset.code, 0);
  assert.match(unset.stderr, /CLAUDE_CODE_SESSION_ID is not set/);
  assert.deepEqual((await fs.readdir(path.join(tmp, "logs"))).sort(), [`stall-check-epoch-7-${other}.txt`, `stall-check-epoch-7-${session}.txt`].sort());
});
