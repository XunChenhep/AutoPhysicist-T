// M11b attempt 1 (2026-09-30): run-03-blind's first request (Data Need Check) offered the python tool, and its Plan author ran about
// 28 Python programs on the host through its own Bash tool; the audit judged the request contaminated with the general reason "Bash is
// not a packet reading tool". The fix (implementation-log "M11b 第 1 次尝试与作者执行修复"; blind-procedure.md sections 3, 6, 10, 14):
//   - the author instruction v2 (instruction-v2.txt) keeps v1's three statements and adds that the author works from the directory's
//     files only and runs no program of its own; a tool the request offers is run by the application. New runs used v2 (v3 since M11b
//     attempt 3, blindInstructionV3.test.ts; v4 since attempt 4, blindInstructionV4.test.ts); a run made with
//     v1 keeps v1 (its packets and audits);
//   - audit rules v13: a Bash or PowerShell call that runs a program is contamination with its own rule author_ran_program, naming the
//     programs and the command's first line (audit.mjs shellProgramRun); what passes is unchanged; audit-final lists authorRanPrograms;
//   - run.json programToolSelftest, kept by reinit-blind-run and compared by verify-instance (blindDeployment.test.ts), set by prepare.
// The tool-offering self-test and verify-author-selftest's new checks are in blindToolSelftestPacket.test.ts. Offline; no model is called.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  BLIND_DIR, BLIND_MODEL, cleanAuthor, loadBlind, offlineRun, oneClaimed, packetOf, PREPARE_CLI, readAllParts, subagentsOf, writeTranscript,
  type BlindAuditModule, type BlindPrepareModule, type FixtureToolCall, type OfflineRun,
} from "./helpers/blindHarness.js";
import { tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- harness results are JSON of many shapes */
type Json = any;
const blind = await loadBlind();
const { run: harness } = blind;
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const V1 = "lightweight-blind-instruction-v1";
const V2 = "lightweight-blind-instruction-v2";
const V3 = "lightweight-blind-instruction-v3";
const V4 = "lightweight-blind-instruction-v4";
const readJson = async (file: string) => JSON.parse(await fs.readFile(file, "utf8")) as Json;

/** A copy of the harness under test with one text replaced exactly once (a mutant; the copy lies in the test's temporary directory). */
async function harnessCopy(root: string, name: string, edits: [string, string, string][]) {
  const copy = path.join(root, name);
  await fs.mkdir(copy);
  for (const entry of await fs.readdir(BLIND_DIR)) if (/\.(mjs|txt)$/.test(entry)) await fs.copyFile(path.join(BLIND_DIR, entry), path.join(copy, entry));
  for (const [file, from, to] of edits) {
    const source = await fs.readFile(path.join(copy, file), "utf8");
    assert.equal(source.split(from).length, 2, `${file} has ${from} once`);
    await fs.writeFile(path.join(copy, file), source.replace(from, to));
  }
  return copy;
}

// ---- the author instruction v2 -----------------------------------------------------------------------------------------------

test("M11b attempt 1: instruction v2 is pinned, keeps v1's three statements word for word and adds only that the author runs no program of its own; loadInstruction refuses a changed text", async t => {
  const v1 = await fs.readFile(path.join(BLIND_DIR, "instruction-v1.txt"), "utf8");
  const v2 = await fs.readFile(path.join(BLIND_DIR, "instruction-v2.txt"), "utf8");
  const { INSTRUCTIONS, INSTRUCTION } = blind.common;
  // M11b attempt 3 (owner decision Q2): v3 is added (blindInstructionV3.test.ts); attempt 4 (owner decision R1): v4 is added and new runs are made
  // with it (blindInstructionV4.test.ts); v1, v2 and v3 stay as they are.
  assert.deepEqual(Object.keys(INSTRUCTIONS).sort(), [V1, V2, V3, V4]);
  assert.equal(INSTRUCTION.version, V4, "new runs are made with v4 since M11b attempt 4");
  assert.equal(sha256(v1), INSTRUCTIONS[V1].sha256, "v1 is unchanged");
  assert.equal(sha256(v2), INSTRUCTIONS[V2].sha256);
  assert.equal(INSTRUCTIONS[V2].sha256, "bc84fa3360dbbf4eb57414f3685d6cbff722baa5aad6bea1c0cd62403773ebeb");
  assert.equal(INSTRUCTIONS[V1].spawnSha256, INSTRUCTIONS[V2].spawnSha256, "both use spawn prompt v1");
  assert.ok(!v2.includes("\r") && v2.endsWith("\n") && !v2.endsWith("\n\n"), "LF, one final line break");
  const paragraphs = (text: string) => text.trimEnd().split("\n\n");
  const [first, second, final] = paragraphs(v1);
  assert.equal(paragraphs(v1).length, 3);
  const added = paragraphs(v2);
  assert.equal(added.length, 4);
  assert.deepEqual([added[0], added[1], added[3]], [first, second, final], "v1's three statements, word for word and in order");
  assert.equal(added[2], "You work from the files of this directory only, and you do not run programs, scripts or commands of your own (Python or any other). "
    + "When the request offers tools, the application runs them: you request them in your answer as the request describes, and their results come back with a later request of the application.");
  // Neutral: no format, markup, section or research guidance, and nothing about the answer's content.
  assert.doesNotMatch(added[2], /format|markdown|section|heading|research|physics|check|verify|careful|should/i);
  assert.equal(added[2].split("\n").length, 1);
  assert.ok(v2.split("\n").every(line => line.length <= blind.common.READ_SAFE_WIDTH), "every line fits the reading width");

  const loaded = await blind.common.loadInstruction(V2);
  assert.deepEqual([loaded.version, loaded.text.toString("utf8"), loaded.sha256], [V2, v2, INSTRUCTIONS[V2].sha256]);
  const old = await blind.common.loadInstruction(V1);
  assert.deepEqual([old.version, old.text.toString("utf8")], [V1, v1]);
  await assert.rejects(blind.common.loadInstruction("lightweight-blind-instruction-v5"), { code: "INSTRUCTION_VERSION" });
  await assert.rejects(blind.common.loadInstruction("toString"), { code: "INSTRUCTION_VERSION" }, "a prototype key is no version");
  // A text changed without a new version is refused (a copy of the harness with one word of v2 changed).
  const root = await tempDirectory(t);
  const changed = await harnessCopy(root, "changed-v2", [["instruction-v2.txt", "do not run programs", "may run programs"]]);
  const common = await import(pathToFileURL(path.join(changed, "common.mjs")).href) as typeof blind.common;
  await assert.rejects(common.loadInstruction(V2), { code: "INSTRUCTION_CHANGED" });
  assert.equal((await common.loadInstruction(V1)).version, V1, "v1 still loads from the copy");
});

test("M11b attempt 1: a new run records the instruction new runs are made with (v2 then, v3 since M11b attempt 3, v4 since attempt 4) and writes it into its packets; a run made with v1 keeps v1 in its packets and audits; verify-author-selftest compares the run's version", async t => {
  const v1 = await fs.readFile(path.join(BLIND_DIR, "instruction-v1.txt"));
  const current = await fs.readFile(path.join(BLIND_DIR, "instruction-v4.txt"));
  const newer = await oneClaimed(t);
  const older = await oneClaimed(t, "A small request.\nSecond line.\n", { instructionVersion: V1 });
  for (const [run, version, bytes] of [[newer.run, V4, current], [older.run, V1, v1]] as const) {
    const config = await readJson(path.join(run.runDir, "run.json"));
    assert.deepEqual([config.instruction.version, config.instruction.sha256], [version, sha256(bytes)]);
    assert.ok((await fs.readFile(path.join(packetOf(run, "req-0001"), "INSTRUCTION.txt"))).equals(bytes), `${version} in the packet`);
    const manifest = await readJson(path.join(run.runDir, "state", "req-0001", "packet-manifest.json"));
    assert.equal(manifest.instruction.version, version);
  }
  // The v1 run's author reads the v1 packet; its audit and audit-final judge the instruction the run was made with.
  await cleanAuthor(older.run, "req-0001", older.prompt, "The answer of the v1 run.\n");
  assert.equal((await harness.publish(older.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const audited = await harness.audit(older.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([audited.verdict.contaminated, audited.verdict.instructionIntact], [false, true], JSON.stringify(audited.findings));
  const final = await harness.auditFinal(older.run.runDir, { write: false });
  assert.deepEqual([final.instruction.runVersion, final.instruction.usedInPackets], [V1, [`${V1} ${sha256(v1)}`]]);
  // A self-test made with the current version does not verify a run made with v1 (sameInstruction), and verifies one made with the current version.
  const selftest = await oneClaimed(t);
  await cleanAuthor(selftest.run, "req-0001", selftest.prompt, "The self-test answer.\n");
  await harness.publish(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  await harness.audit(selftest.run.runDir, { epoch: 1, req: "req-0001" });
  const againstOld = await harness.verifyAuthorSelftest(older.run.runDir, { selftest: selftest.run.runDir });
  const againstNew = await harness.verifyAuthorSelftest(newer.run.runDir, { selftest: selftest.run.runDir });
  assert.deepEqual([againstOld.checks.sameInstruction, againstNew.checks.sameInstruction], [false, true]);
});

test("M11b attempt 1: reinit-blind-run keeps the run's instruction version and programToolSelftest", async t => {
  const prepare = await import(pathToFileURL(PREPARE_CLI).href) as BlindPrepareModule;
  const root = await tempDirectory(t);
  const target = path.join(root, "instance");
  const blindRun = path.join(root, "blind-run");
  const packetsRoot = path.join(root, "bp", randomUUID().slice(0, 8));
  const claude = path.join(root, "projects");
  await fs.mkdir(path.join(target, ".lightweight-instance"), { recursive: true });
  await fs.mkdir(claude, { recursive: true });
  await harness.initRun(blindRun, { relayRuntime: path.join(target, "app-data", "live-api", "blind-relay"), relayOrigin: "http://127.0.0.1:9806", relayModel: BLIND_MODEL,
    tasksRoot: path.join(target, "app-data", "lightweight", "tasks"), transcriptRoots: [claude], rotation: 5, canaryRecord: null, packetsRoot, requireDeploymentChecks: true,
    instructionVersion: V1, programToolSelftest: true });
  await fs.writeFile(path.join(target, ".lightweight-instance", "blind-prepare-record.json"), JSON.stringify({ schemaVersion: "lightweight-blind-prepare-v1", dryRun: false, target, blindRun, packetsRoot }));
  const before = await readJson(path.join(blindRun, "run.json"));
  assert.deepEqual([before.instruction.version, before.programToolSelftest], [V1, true]);
  await prepare.reinitBlindRun({ target, reason: "M11b attempt 1 test: settings kept" });
  const after = await readJson(path.join(blindRun, "run.json"));
  assert.deepEqual([after.instruction, after.programToolSelftest], [before.instruction, true]);
  // initRun takes programToolSelftest as true or false only, and a run without it has no field.
  await assert.rejects(harness.initRun(path.join(root, "bad"), { relayRuntime: path.join(root, "r"), relayOrigin: null, relayModel: BLIND_MODEL, transcriptRoots: [claude], programToolSelftest: "yes" }),
    { code: "INVALID_OPTION" });
  const plain = await harness.initRun(path.join(root, "plain"), { relayRuntime: path.join(root, "r"), relayOrigin: null, relayModel: BLIND_MODEL, transcriptRoots: [claude] });
  assert.equal(Object.hasOwn(plain, "programToolSelftest"), false);
});

test("M11b attempt 1: prepare-run.mjs prepare makes every blind run with programToolSelftest and lists the tool-offering self-test in afterStart (M11b fix: its generation, carrying the same task, in beforeStart)", async () => {
  // prepare exports and builds an instance (too heavy for this layer); its source is read instead: the one initRun call of prepare. The
  // record a prepare with a carry writes is checked in blindCarry.test.ts (the miniature export).
  const source = await fs.readFile(PREPARE_CLI, "utf8");
  const call = /const run = await initRun\(blindRun, \{[\s\S]*?\}\);/.exec(source)?.[0] ?? "";
  assert.match(call, /\n {4}programToolSelftest: true,\n/);
  assert.match(source, /verify-author-selftest --run "\$\{blindRun\}" --selftest <new tool-offering self-test run>/);
  assert.match(source, /beforeStart: carryRecord \? \[`\(in server\/\) npx tsx tests\/lightweight\/scripts\/m11bToolSelftestPacket\.ts /);
  assert.match(source, /--carry-from "\$\{carryRecord\.earlier\.instance\}" --carry-task \$\{carryRecord\.taskId\}/);
  // M287 part B review fix: the generator requires --interpreter since flow 1.5.0 (F1); the command names the instance's own interpreter.
  assert.match(source, / --interpreter "\$\{path\.join\(target, "\.venv", "Scripts", "python\.exe"\)\}" {3}/);
});

// ---- audit rules v13: author_ran_program -------------------------------------------------------------------------------------

/** [tool, command, the programs it runs (null: none)]; the first three are the shapes of the M11b attempt 1 author's calls, with synthetic text. */
const PROGRAM_CASES: ["Bash" | "PowerShell", string, string[] | null][] = [
  ["Bash", "python - <<'PYEOF'\nimport json\nnode = {\"lines\": 3}\nprint(json.dumps(node))\nPYEOF", ["python"]],
  ["Bash", "cd /tmp 2>/dev/null; python - <<'PYEOF'\nprint(2)\nPYEOF", ["python"]],
  ["Bash", "ls -la \"E:/qa/0a1b2c3d/req-0001\"; which python python3 py 2>/dev/null; python --version", ["python"]],
  ["Bash", "python3 -c 'print(1)'", ["python3"]],
  ["Bash", "py -3 check.py", ["py"]],
  ["Bash", "\"X:\\Python314\\python.exe\" -V", ["python"]],
  ["Bash", "/usr/bin/python3.14 -V", ["python3.14"]],
  ["Bash", "node -e \"console.log(1)\"", ["node"]],
  ["Bash", "npx tsx check.ts", ["npx"]],
  ["Bash", "perl -ne 'print' request.txt", ["perl"]],
  ["Bash", "Rscript -e 1", ["rscript"]],
  ["Bash", "bash check.sh", ["bash"]],
  ["Bash", "sh -c 'echo 1'", ["sh"]],
  ["Bash", "./check.sh", ["check.sh"]],
  ["Bash", "./a.out", ["a.out"]],
  ["Bash", "cmd //c dir", ["cmd"]],
  ["Bash", "pwsh -c 'Get-Date'", ["pwsh"]],
  ["Bash", "powershell.exe -NoProfile -Command \"Get-Date\"", ["powershell"]],
  ["Bash", "cat request.txt | python -", ["python"]],
  ["Bash", "echo \"$(python -c 'print(1)')\"", ["python"]],
  ["Bash", "x=$(python3 a.py)\necho \"$x\"", ["python3"]],
  ["Bash", "diff <(node a.js) b.txt", ["node"]],
  ["Bash", "echo `python -V`", ["python"]],
  ["Bash", "env PYTHONPATH=. python3 a.py", ["python3"]],
  ["Bash", "timeout 60 python a.py", ["python"]],
  ["Bash", "for f in *.py; do python \"$f\"; done", ["python"]],
  ["Bash", "if python -c 1; then echo ok; fi", ["python"]],
  ["Bash", "sort x | xargs -I{} perl -e 1", ["perl"]],
  ["Bash", "source venv/bin/activate && python a.py", ["source activate", "python"]],
  ["Bash", "eval \"$code\"", ["eval"]],
  ["PowerShell", "python -c \"print(1)\"", ["python"]],
  ["PowerShell", "py -3 -c 1", ["py"]],
  ["PowerShell", "& 'X:\\Python314\\python.exe' a.py", ["python"]],
  ["PowerShell", "& $py a.py", ["& $py"]],
  ["PowerShell", "powershell -NoProfile -Command \"Get-Date\"", ["powershell"]],
  ["PowerShell", "pwsh -c 1", ["pwsh"]],
  ["PowerShell", "cmd /c dir", ["cmd"]],
  ["PowerShell", "Invoke-Expression $code", ["invoke-expression"]],
  ["PowerShell", "iex $code", ["iex"]],
  ["PowerShell", ". .\\setup.ps1", [". setup.ps1"]],
  ["PowerShell", ".\\run.ps1", ["run.ps1"]],
  ["PowerShell", "Start-Process -FilePath python -ArgumentList a.py", ["python"]],
  ["PowerShell", "Get-ChildItem | ForEach-Object {python $_}", ["python"]],
  ["PowerShell", "$v = $(node -v); Write-Output $v", ["node"]],
  // M11b fix (finding: missed labels): a wrapper's valued options, env -S, find -exec, awk's system() and pipes, a program looked up and
  // run, a variable assigned earlier in the command, PowerShell's assignment, bare-word subexpression and .NET starts.
  ["Bash", "xargs -a list python", ["python"]],
  ["Bash", "timeout -s KILL 5 python x.py", ["python"]],
  ["Bash", "env -u FOO python x.py", ["python"]],
  ["Bash", "sudo -u bob python x.py", ["python"]],
  ["Bash", "env -S 'python -u' x.py", ["python"]],
  ["Bash", "command python a.py", ["python"]],
  ["Bash", "find . -name '*.py' -exec python {} \\;", ["python"]],
  ["Bash", "find . -type f -execdir sh -c 'wc -l \"$1\"' _ {} +", ["sh"]],
  ["Bash", "awk 'BEGIN{system(\"python x.py\")}'", ["python"]],
  ["Bash", "awk '{ print | \"sort\" }' request.txt", ["awk pipe"]],
  ["Bash", "awk 'BEGIN{system(cmd)}'", ["awk system()"]],
  ["Bash", "$(which python) x.py", ["python"]],
  ["Bash", "`which python3` x.py", ["python3"]],
  ["Bash", "\"$(command -v python)\" x.py", ["python"]],
  ["Bash", "p=python; $p x.py", ["python"]],
  ["Bash", "export PY=python3; ${PY} -V", ["python3"]],
  ["PowerShell", "$v = node -v", ["node"]],
  ["PowerShell", "Write-Output (python -V)", ["python"]],
  ["PowerShell", "$p = 'python'; & $p x.py", ["python"]],
  ["PowerShell", "Start-Process -WorkingDirectory C:\\x python", ["python"]],
  ["PowerShell", "[System.Diagnostics.Process]::Start('python', 'x.py')", ["python"]],
  ["PowerShell", "[scriptblock]::Create('python x').Invoke()", ["[scriptblock]::create"]],
  ["PowerShell", "$ExecutionContext.InvokeCommand.InvokeScript('python x')", ["invokecommand.invokescript"]],
  // A name only mentioned is no program run.
  ["Bash", "echo python", null],
  ["Bash", "grep -n python \"E:/qa/0a1b2c3d/req-0001/request.txt\"", null],
  ["Bash", "which python python3", null],
  ["Bash", "cat <<EOF\npython a.py\nEOF", null],
  ["Bash", "ls E:/repo # then python", null],
  ["Bash", "echo $((1<<2)); ls", null],
  ["Bash", "sed -n '1p' a.py", null],
  ["Bash", "cat request.txt > out.py", null],
  ["Bash", "git status", null],
  ["PowerShell", "Get-Content 'E:\\qa\\0a1b2c3d\\req-0001\\request.txt' | Select-String python", null],
  ["PowerShell", "Get-Command python", null],
  ["PowerShell", "@'\npython a.py\n'@ | Measure-Object", null],
  // M11b fix (finding: false labels): command -v and -V only look a name up; in PowerShell a parenthesized string is an expression.
  ["Bash", "command -v python", null],
  ["Bash", "command -V python3", null],
  ["Bash", "builtin command -v python", null],
  // M11b review fix batch 3 (finding: command -v python named python): command runs the name after its options unless -v or -V looks it
  // up, alone or with -p (-pv); in a list, and in PowerShell (where command is Get-Command), a lookup too. -p alone and -- still run it.
  ["Bash", "command -v python3 && echo ok", null],
  ["Bash", "command -pv python", null],
  ["Bash", "command -p -V python3", null],
  ["PowerShell", "command -v python", null],
  ["Bash", "command -p python a.py", ["python"]],
  ["Bash", "command -- python a.py", ["python"]],
  ["Bash", "awk '{ print $1 }' request.txt", null],
  ["Bash", "$p x.py", null],
  ["PowerShell", "Select-String -Path x.txt -Pattern ('python')", null],
  ["PowerShell", "Get-Command ('python')", null],
  ["PowerShell", "Write-Output ('python')", null],
  ["PowerShell", "Get-ChildItem | Where-Object { $_ -match ('node') }", null],
  ["PowerShell", "\"X:\\Python314\\python.exe\" -V", null],
];

test("audit rules v13: shellProgramRun names the programs a Bash or PowerShell command runs (interpreters, shells run as one, code runners, the call operator, scripts), and not a name only mentioned", () => {
  const wrong = PROGRAM_CASES.map(([tool, command, expected]) => ({ tool, command, expected, got: blind.audit.shellProgramRun(command, { tool })?.programs ?? null }))
    .filter(item => JSON.stringify(item.got) !== JSON.stringify(item.expected));
  assert.deepEqual(wrong, []);
  // The command's first line: its first line that is not blank, cut at 200 characters.
  assert.deepEqual(blind.audit.shellProgramRun("\n  python - <<'PYEOF'\nprint(1)\nPYEOF\n"), { programs: ["python"], firstLine: "python - <<'PYEOF'", firstLineCut: false });
  const long = blind.audit.shellProgramRun(`python -c "${"x".repeat(400)}"`)!;
  assert.deepEqual([long.firstLine.length, long.firstLine.endsWith("…"), long.firstLineCut], [201, true, true]);
  assert.equal(blind.audit.shellProgramRun(""), null);
  assert.equal(blind.audit.shellProgramRun(undefined), null);
});

test("audit rules v13: classifyToolUse gives a program-running shell call the rule author_ran_program with its programs and first line; the verdict stays contamination; other calls keep their reasons", () => {
  const use = (name: string, command: string) => ({ name, input: { command } });
  const ran = blind.audit.classifyToolUse(use("Bash", "python - <<'PYEOF'\nprint(1)\nPYEOF"), "E:\\qa\\0a1b2c3d\\req-0001");
  assert.deepEqual([ran.clean, ran.rule, ran.programs, ran.commandFirstLine], [false, "author_ran_program", ["python"], "python - <<'PYEOF'"]);
  assert.match(ran.reason!, /^Bash is not a packet reading tool: it ran a program of its own \(python; the command's first line: "python - <<'PYEOF'"\)/);
  // A probe (no packet) is judged by the same rule.
  const probe = blind.audit.classifyToolUse(use("PowerShell", "& 'X:\\Python314\\python.exe' -c 1"), null);
  assert.deepEqual([probe.clean, probe.rule, probe.programs], [false, "author_ran_program", ["python"]]);
  // M11b fix: another tool whose input has a command (Monitor runs one) is read with Bash's grammar; one without a command keeps no rule.
  const monitor = blind.audit.classifyToolUse(use("Monitor", "python x.py"), "E:\\qa\\0a1b2c3d\\req-0001");
  assert.deepEqual([monitor.clean, monitor.rule, monitor.programs], [false, "author_ran_program", ["python"]]);
  assert.match(monitor.reason!, /^Monitor is not a packet reading tool: it ran a program of its own \(python;/);
  const fetched = blind.audit.classifyToolUse({ name: "WebFetch", input: { url: "https://example.invalid/python" } }, "E:\\qa\\0a1b2c3d\\req-0001");
  assert.deepEqual([fetched.clean, fetched.rule], [false, undefined]);
  // A shell call that runs no program keeps the general reason and no rule; Read outside the packet is unchanged.
  const outside = blind.audit.classifyToolUse(use("Bash", "ls E:/repo"), "E:\\qa\\0a1b2c3d\\req-0001");
  assert.deepEqual([outside.clean, outside.rule, outside.pathsOutsidePacket], [false, undefined, ["E:/repo"]]);
  assert.match(outside.reason!, /^Bash is not a packet reading tool \(only Read/);
  // M11b review fix batch 3: a lookup (command -v, which) runs nothing: contamination, but without the rule and its programs.
  for (const command of ["command -v python", "command -v python3 && echo ok", "which python"]) {
    const lookup = blind.audit.classifyToolUse(use("Bash", command), "E:\\qa\\0a1b2c3d\\req-0001");
    assert.deepEqual([lookup.clean, lookup.rule, lookup.programs, lookup.commandFirstLine], [false, undefined, undefined, undefined], command);
    assert.match(lookup.reason!, /^Bash is not a packet reading tool \(only Read/, command);
  }
  assert.deepEqual(blind.audit.classifyToolUse({ name: "Read", input: { file_path: "E:\\repo\\x.txt" } }, "E:\\qa\\0a1b2c3d\\req-0001"), { clean: false, reason: "Read of \"E:\\\\repo\\\\x.txt\" outside the packet" });
  assert.equal(blind.audit.AUDIT_RULES_VERSION, "lightweight-blind-audit-rules-v16");
});

/** The strict and compound packet reads a Plan author writes, with the output the registered packet gives. */
async function packetReads(run: OfflineRun): Promise<FixtureToolCall[]> {
  const packet = packetOf(run, "req-0001").split(path.sep).join("/");
  const index = await fs.readFile(path.join(packetOf(run, "req-0001"), "INDEX.txt"), "utf8");
  return [
    { name: "Bash", input: { command: `cat "${packet}/INDEX.txt"` }, result: index.trimEnd() },
    { name: "Bash", input: { command: `cd "${packet}" && wc -l request.txt` }, result: "2 request.txt" },
  ];
}

test("audit rules v13 in an offline run: the author's program runs are contamination with rule author_ran_program in audit.json and audit-final (authorRanPrograms); its packet reads stay channel differences, and without the program runs the request is clean", async t => {
  const programCalls: FixtureToolCall[] = [
    { name: "Bash", input: { command: "python - <<'PYEOF'\nprint(len(open('request.txt').read().splitlines()))\nPYEOF" }, result: "2" },
    { name: "PowerShell", input: { command: "& 'X:\\Python314\\python.exe' -c \"print(1)\"" }, result: "1" },
  ];
  const ran = await oneClaimed(t, "A small request.\nSecond line.\n", { neutralPackets: true });
  await writeTranscript({ subagents: subagentsOf(ran.run), firstUser: ran.prompt, finalText: "An answer after running programs.\n",
    tools: [...await readAllParts(packetOf(ran.run, "req-0001")), ...await packetReads(ran.run), ...programCalls] });
  assert.equal((await harness.publish(ran.run.runDir, { epoch: 1, req: "req-0001" })).published, true);
  const audited = await harness.audit(ran.run.runDir, { epoch: 1, req: "req-0001" });
  assert.equal(audited.auditRulesVersion, "lightweight-blind-audit-rules-v16");
  assert.equal(audited.verdict.contaminated, true);
  assert.deepEqual(audited.contamination.map((item: Json) => [item.tool, item.rule, item.programs, item.commandFirstLine]), [
    ["Bash", "author_ran_program", ["python"], "python - <<'PYEOF'"],
    ["PowerShell", "author_ran_program", ["python"], "& 'X:\\Python314\\python.exe' -c \"print(1)\""],
  ]);
  const kinds = audited.channelDifferences.map((item: Json) => item.kind);
  assert.ok(kinds.includes("packet_shell_read") && kinds.includes("packet_shell_read_unverified"), JSON.stringify(kinds));
  const final = await harness.auditFinal(ran.run.runDir, { write: false });
  assert.deepEqual([final.contaminated, final.passed, final.conditions.noContaminated], [["req-0001"], false, false]);
  assert.deepEqual(final.authorRanPrograms, [{ label: "req-0001", calls: audited.contamination.map((item: Json) => ({ tool: item.tool, id: item.id, programs: item.programs, commandFirstLine: item.commandFirstLine })) }]);

  // The same author without the program runs: clean (the strict and compound packet reads are not taken for program runs).
  const clean = await oneClaimed(t, "A small request.\nSecond line.\n", { neutralPackets: true });
  await writeTranscript({ subagents: subagentsOf(clean.run), firstUser: clean.prompt, finalText: "An answer from the packet's files.\n",
    tools: [...await readAllParts(packetOf(clean.run, "req-0001")), ...await packetReads(clean.run)] });
  await harness.publish(clean.run.runDir, { epoch: 1, req: "req-0001" });
  const cleanAudit = await harness.audit(clean.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([cleanAudit.verdict.contaminated, cleanAudit.contamination], [false, []], JSON.stringify(cleanAudit.contamination));
  assert.deepEqual((await harness.auditFinal(clean.run.runDir, { write: false })).authorRanPrograms, []);

  // M11b review fix batch 3: an author that only looks python up (command -v, Get-Command) runs no program: its request is contaminated
  // (neither call is a packet reading tool), but no entry has the rule and audit-final's authorRanPrograms stays empty.
  const looked = await oneClaimed(t, "A small request.\nSecond line.\n", { neutralPackets: true });
  await writeTranscript({ subagents: subagentsOf(looked.run), firstUser: looked.prompt, finalText: "An answer after looking python up.\n",
    tools: [...await readAllParts(packetOf(looked.run, "req-0001")), { name: "Bash", input: { command: "command -v python3 && echo ok" }, result: "/usr/bin/python3\nok" },
      { name: "PowerShell", input: { command: "Get-Command python" }, result: "Application python.exe" }] });
  await harness.publish(looked.run.runDir, { epoch: 1, req: "req-0001" });
  const lookedAudit = await harness.audit(looked.run.runDir, { epoch: 1, req: "req-0001" });
  assert.deepEqual([lookedAudit.verdict.contaminated, lookedAudit.contamination.map((item: Json) => [item.tool, item.rule, item.programs])],
    [true, [["Bash", undefined, undefined], ["PowerShell", undefined, undefined]]]);
  const lookedFinal = await harness.auditFinal(looked.run.runDir, { write: false });
  assert.deepEqual([lookedFinal.contaminated, lookedFinal.authorRanPrograms], [["req-0001"], []]);
});

test("audit rules v13, mutations: a copy of the harness that no longer names program runs, or that takes them for packet reads, is caught by the checks above", async t => {
  const root = await tempDirectory(t);
  const command = "python - <<'PYEOF'\nprint(1)\nPYEOF";
  const use = { name: "Bash", input: { command } };
  const packet = "E:\\qa\\0a1b2c3d\\req-0001";
  const named = (audit: BlindAuditModule) => { const verdict = audit.classifyToolUse(use, packet); return verdict.clean === false && verdict.rule === "author_ran_program" && verdict.programs?.[0] === "python"; };
  assert.equal(named(blind.audit), true, "the harness under test names it");
  const unnamed = await harnessCopy(root, "unnamed", [["audit.mjs", "const ran = shellProgramRun(input.command, { tool: use.name === \"PowerShell\" ? \"PowerShell\" : \"Bash\" });", "const ran = null;"]]);
  const mutantUnnamed = await import(pathToFileURL(path.join(unnamed, "audit.mjs")).href) as BlindAuditModule;
  assert.deepEqual([named(mutantUnnamed), mutantUnnamed.classifyToolUse(use, packet).clean], [false, false], "without the rule it is still contamination, but unnamed");
  const cleaned = await harnessCopy(root, "cleaned", [["audit.mjs", "if (ran) return { clean: false, rule: \"author_ran_program\"", "if (ran) return { clean: true, rule: \"author_ran_program\""]]);
  const mutantClean = await import(pathToFileURL(path.join(cleaned, "audit.mjs")).href) as BlindAuditModule;
  assert.equal(named(mutantClean), false, "a program run taken for clean is caught");
});

test("audit rules v13 (M11b fix), mutations: copies of the harness without the lookup rule of command -v, without PowerShell's expression rule, or without the wrappers' valued options, and (review fix batch 3) with the lookup rule narrowed to a lone -v or -V or widened to any option of command, are caught by the command matrix", async t => {
  const root = await tempDirectory(t);
  const wrongOf = (audit: BlindAuditModule) => PROGRAM_CASES.filter(([tool, command, expected]) => JSON.stringify(audit.shellProgramRun(command, { tool })?.programs ?? null) !== JSON.stringify(expected))
    .map(([tool, command]) => `${tool} ${command}`);
  assert.deepEqual(wrongOf(blind.audit), []);
  const mutants: [string, [string, string, string][], string[]][] = [
    ["no-lookup", [["audit.mjs", "    if (lookup) return [];\n", "    if (lookup && false) return [];\n"]], ["Bash command -v python", "Bash command -V python3", "Bash builtin command -v python"]],
    ["no-expression", [["audit.mjs", "(meta[at]?.quoted || /^[$@[0-9]/.test(words[at]))) return [];", "false) return [];"]],
      ["PowerShell Select-String -Path x.txt -Pattern ('python')", "PowerShell Get-Command ('python')", "PowerShell Write-Output ('python')"]],
    ["no-valued-options", [["audit.mjs", "      if (valued.has(key)) { at += 2; continue; }\n", ""]], ["Bash xargs -a list python", "Bash timeout -s KILL 5 python x.py", "Bash env -u FOO python x.py"]],
    ["lookup-lone-flag", [["audit.mjs", "if (name === \"command\" && /^-[A-Za-z]*[vV]/.test(option)) lookup = true;", "if (name === \"command\" && /^-[vV]$/.test(option)) lookup = true;"]], ["Bash command -pv python"]],
    ["lookup-any-option", [["audit.mjs", "if (name === \"command\" && /^-[A-Za-z]*[vV]/.test(option)) lookup = true;", "if (name === \"command\" && /^-/.test(option)) lookup = true;"]],
      ["Bash command -p python a.py", "Bash command -- python a.py"]],
  ];
  for (const [name, edits, caught] of mutants) {
    const copy = await harnessCopy(root, name, edits);
    const mutant = await import(pathToFileURL(path.join(copy, "audit.mjs")).href) as BlindAuditModule;
    const wrong = wrongOf(mutant);
    assert.ok(caught.every(item => wrong.includes(item)), `${name}: ${JSON.stringify(wrong)}`);
  }
});

// ---- audit-final authorRanPrograms: abandoned attempts and closed requests (M11b review fix batch 2) --------------------------------

const QUIET = 11 * 60_000;
/** A transcript unchanged for the quiet period (an abandoned attempt or a closed author that stalled). */
const settle = async (file: string) => { const past = new Date(Date.now() - QUIET); await fs.utimes(file, past, past); };
/** A Bash call that runs python (the M11b attempt 1 shape; synthetic text). */
const pythonRun = (value: number): FixtureToolCall => ({ name: "Bash", input: { command: `python - <<'PYEOF'\nprint(${value} * 2)\nPYEOF` }, result: String(value * 2) });

test("audit rules v13 (M11b review fix batch 2): audit-final's authorRanPrograms lists the program runs of an audited request's abandoned attempt, of a closed request's copied author and of a closed request's abandoned attempt; copies of the harness that drop any of these branches are caught (before: no test had such an author, and the four copies passed every test of the blind layer)", async t => {
  const run = await offlineRun(t, ["The first request (closed).\nSecond line.\n", "The second request (answered).\nSecond line.\n"]);
  await harness.beginEpoch(run.runDir, { label: "coordinator-1" });
  assert.equal((await harness.intake(run.runDir, { epoch: 1 })).queued.length, 2);
  // req-0001: an attempt that ran python and ended with an API error is abandoned; the next author runs python too and stalls; the request
  // is closed (its author copied into the chain).
  const first = await harness.claim(run.runDir, { epoch: 1, req: "req-0001" });
  const closedAttempt = await writeTranscript({ subagents: subagentsOf(run), firstUser: first.spawn.prompt, tools: [...await readAllParts(packetOf(run, "req-0001")), pythonRun(1)],
    finalText: "", apiErrorFinal: "API Error: 500 (fixture)" });
  await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0001", transcript: closedAttempt, reason: "API error (fixture)" });
  await harness.redispatch(run.runDir, { epoch: 1, req: "req-0001", reason: "a new author (fixture)" });
  const closedAuthor = await writeTranscript({ subagents: subagentsOf(run), firstUser: first.spawn.prompt, tools: [...await readAllParts(packetOf(run, "req-0001")), pythonRun(2)],
    finalText: "", noFinal: true });
  await settle(closedAuthor);
  const closed = await harness.closeRequest(run.runDir, { epoch: 1, req: "req-0001", reason: "the author stalled (fixture)" });
  assert.deepEqual(closed.authorCopies.map((copy: Json) => [path.resolve(copy.file), copy.verdictAtClose.kind]), [[path.resolve(closedAuthor), "stalled"]]);
  // req-0002: a stalled attempt that ran python is abandoned; the next author answers from the packet and is published and audited.
  const second = await harness.claim(run.runDir, { epoch: 1, req: "req-0002" });
  const auditedAttempt = await writeTranscript({ subagents: subagentsOf(run), firstUser: second.spawn.prompt, tools: [...await readAllParts(packetOf(run, "req-0002")), pythonRun(3)],
    finalText: "", noFinal: true });
  await settle(auditedAttempt);
  await harness.abandonAuthor(run.runDir, { epoch: 1, req: "req-0002", transcript: auditedAttempt, reason: "no change for 11 minutes (fixture)" });
  await harness.redispatch(run.runDir, { epoch: 1, req: "req-0002", reason: "a new author (fixture)" });
  await cleanAuthor(run, "req-0002", second.spawn.prompt, "An answer from the packet's files.\n");
  assert.equal((await harness.publish(run.runDir, { epoch: 1, req: "req-0002" })).published, true);
  const audited = await harness.audit(run.runDir, { epoch: 1, req: "req-0002" });
  assert.deepEqual(audited.contamination.map((item: Json) => [item.rule, path.resolve(item.abandonedAttempt)]), [["author_ran_program", path.resolve(auditedAttempt)]]);

  /** authorRanPrograms without the tool call ids (checked apart): label, closed, and per call its programs, first line and where it came from. */
  const listed = (report: Json) => report.authorRanPrograms.map((item: Json) => [item.label, item.closed === true, item.calls.map((call: Json) => [call.tool, call.programs, call.commandFirstLine,
    call.closedAuthor ?? null, call.abandonedAttempt ? path.resolve(call.abandonedAttempt) : null])]);
  const closedAuthorRun: Json = ["Bash", ["python"], "python - <<'PYEOF'", "state/req-0001/closed-author-1.jsonl", null];
  const expected: Json[] = [
    ["req-0002", false, [["Bash", ["python"], "python - <<'PYEOF'", null, path.resolve(auditedAttempt)]]],
    ["req-0001", true, [closedAuthorRun, ["Bash", ["python"], "python - <<'PYEOF'", null, path.resolve(closedAttempt)]]],
  ];
  const final = await harness.auditFinal(run.runDir, { write: false });
  assert.deepEqual(listed(final), expected);
  assert.ok(final.authorRanPrograms.every((item: Json) => item.calls.every((call: Json) => typeof call.id === "string" && call.id.length > 0)));
  assert.deepEqual([final.contaminated, final.closed.map((item: Json) => item.label)], [["req-0002"], ["req-0001"]], "each is contamination already; the list says which calls ran programs");
  const [closedEvidence] = final.closedRequests;
  assert.deepEqual([closedEvidence.authors.copies[0].contamination.map((item: Json) => item.rule), closedEvidence.authors.abandonedAttempts[0].ranPrograms.map((item: Json) => item.programs)],
    [["author_ran_program"], [["python"]]]);

  // Copies of the harness, each without one branch (the mutants that survived the blind layer before this test), list less.
  const copies = path.join(await tempDirectory(t), "r", "x");
  await fs.mkdir(copies, { recursive: true });
  const mutants: [string, [string, string, string][], Json][] = [
    ["closed-requests-skipped", [["run.mjs", "  for (const item of closedEvidence) {\n    const calls = [...(item.authors?.copies", "  for (const item of []) {\n    const calls = [...(item.authors?.copies"]], [expected[0]]],
    ["closed-attempts-empty", [["run.mjs", "      ranPrograms: (entry.contamination ?? []).filter(item => item.rule === \"author_ran_program\").map(programRunOf) });", "      ranPrograms: [] });"]],
      [expected[0], ["req-0001", true, [closedAuthorRun]]]],
    ["audited-attempts-dropped", [["run.mjs", "    const calls = (item.contamination ?? []).filter(entry => entry.rule === \"author_ran_program\").map(programRunOf);",
      "    const calls = (item.contamination ?? []).filter(entry => entry.rule === \"author_ran_program\" && !entry.abandonedAttempt).map(programRunOf);"]], [expected[1]]],
  ];
  for (const [name, edits, lists] of mutants) {
    const copy = await harnessCopy(copies, name, edits);
    const mutant = await import(pathToFileURL(path.join(copy, "run.mjs")).href) as typeof harness;
    const report = await mutant.auditFinal(run.runDir, { write: false });
    assert.deepEqual(listed(report), lists, `${name} lists what it keeps`);
    assert.notDeepEqual(listed(report), expected, `${name} is caught`);
  }
});
