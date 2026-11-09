// V2 layer, not in the quick layer (run with: npx tsx --test "tests/lightweight/v2/*.v2.ts"). Program execution with the real
// interpreter (implementation plan M11a item 1 and its acceptance): the interpreter the v4 execution tests name
// (AP_V4_TEST_PYTHON, else python on PATH as `python -I` reports it; every test here is skipped, saying so, when none is
// found). Checked by process id: a time limit, an output limit, a pause, a stop and a backend that dies mid-run end the
// program's whole process tree (the program and a child process it started are gone), and the operation is returned to the
// model (not started, failed, user cancelled or execution interrupted), never a pause. Nothing touches the network.
// F1 (flow 1.5.0): the listing of the interpreter's installed packages at a save of the execution configuration, with the real interpreter
// (it equals what a program of the task finds with importlib.metadata) and with a new virtual environment made --without-pip.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { LightweightEngine } from "../../../src/lightweight/engine.js";
import type { RunEvent } from "../../../src/lightweight/events.js";
import { FileRunStore } from "../../../src/lightweight/store.js";
import { LightweightService } from "../../../src/lightweight/service/service.js";
import { CompositeTools } from "../../../src/lightweight/tools/composite.js";
import {
  canonicalPackageName, ENVIRONMENT_PROBE_LIMITS, executionPaths, forgetProgramRuntime, PACKAGE_INSTALLERS, processNaming, PYTHON_ENVIRONMENT_PATH, PythonTools, type ExecutionRecord, type PythonEnvironmentRecord,
} from "../../../src/lightweight/tools/python.js";
import { toolRoundPaths, userControlAbort, type ToolOpRecord, type ToolResult } from "../../../src/lightweight/toolRounds.js";
import type { ProviderRequest } from "../../../src/lightweight/types.js";
import { readFileRegistry } from "../../../src/lightweight/userFiles.js";
import { ScriptedProvider, waitFor } from "../helpers/scriptedProvider.js";
import { structuredAnswer, toolBlock } from "../helpers/scriptedTools.js";
import { beforeRemoval, endProcessTree, newTask, processTable, readJson, readJsonLines, restart, tempDirectory } from "../helpers/taskFixture.js";

const SERVER = fileURLToPath(new URL("../../../", import.meta.url));
function findPython(): string | null {
  if (process.env.AP_V4_TEST_PYTHON) return process.env.AP_V4_TEST_PYTHON;
  try { return execFileSync(process.platform === "win32" ? "python" : "python3", ["-I", "-c", "import sys; print(sys.executable)"], { encoding: "utf8", timeout: 10_000, windowsHide: true }).trim() || null; }
  catch { return null; }
}
const PYTHON = findPython();
const skip = PYTHON ? false : "no Python interpreter found (set AP_V4_TEST_PYTHON, or put python on PATH); the real-process tests of program execution are skipped";

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== "ESRCH"; } };
async function gone(pids: number[], label: string): Promise<void> {
  for (let waited = 0; pids.some(alive); waited += 100) {
    assert.ok(waited < 10_000, `${label}: still running after 10 s: ${pids.filter(alive).join(", ")}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
/** A program that starts a child process (printing its PID), prints `lines` lines and then sleeps. */
const TREE = (lines: number) => [
  "import subprocess, sys, time",
  "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])",
  "print('child', child.pid, flush=True)",
  `for i in range(${lines}): print('line', i, flush=True)`,
  "time.sleep(120)",
].join("\n");

async function pythonTask(t: TestContext, programs: Record<string, string>, config: Record<string, unknown> = {}): Promise<string> {
  const { root } = await newTask(t);
  for (const [name, source] of Object.entries(programs)) {
    await fs.mkdir(path.dirname(path.join(root, "working", name)), { recursive: true });
    await fs.writeFile(path.join(root, "working", name), `${source}\n`);
  }
  await new FileRunStore(root).writeJson("service/execution-config.json", { schemaVersion: 1, pythonExecutable: PYTHON, workingDirectory: "working", timeoutMs: 60_000, savedAt: null, ...config });
  return root;
}
let opNumber = 0;
const operation = (root: string, params: Record<string, unknown>, signal = new AbortController().signal) => {
  opNumber++;
  const callId = "call-00000000-0000-4000-8000-0000000000f1";
  return { opId: `${callId}-op-${String(opNumber).padStart(2, "0")}`, callId, stageId: "derivation_execution" as const, position: opNumber, tool: "python" as const, params, taskRoot: root, signal, requestedBy: "model" as const };
};
const childPid = (output: string | undefined) => Number(/child (\d+)/.exec(output ?? "")?.[1]);

test("the real interpreter runs in isolated UTF-8 mode in the task's working directory, with SYSTEMROOT and WINDIR as the only values from the backend's environment; the files it writes are registered as program output linked to its record", { skip }, async t => {
  const root = await pythonTask(t, { "probe.py": [
    "import json, os, sys",
    "values = {k: v for k, v in os.environ.items() if v}",
    "print(json.dumps({'isolated': sys.flags.isolated, 'utf8': sys.flags.utf8_mode, 'bytecode': sys.flags.dont_write_bytecode, 'cwd': os.getcwd(), 'env': sorted(values), 'argv': sys.argv[1:]}))",
    "open('résultat.txt', 'w', newline='\\n').write('ünïcode ✓\\n')",
  ].join("\n") });
  const op = operation(root, { entrypoint: "working/probe.py", args: ["α β", "2"] });
  const result = await new PythonTools().execute(op);
  assert.equal(result.outcome, "completed", result.summary);
  const probe = JSON.parse(/\{.*\}/.exec(result.output ?? "")![0]) as { isolated: number; utf8: number; bytecode: number; cwd: string; env: string[]; argv: string[] };
  assert.deepEqual([probe.isolated, probe.utf8, probe.bytecode], [1, 1, 1]);
  assert.equal(await fs.realpath(probe.cwd), await fs.realpath(path.join(root, "working")));
  assert.deepEqual(probe.argv, ["α β", "2"]);
  assert.deepEqual(probe.env.filter(name => !["APPDATA", "HOME", "LOCALAPPDATA", "MPLBACKEND", "MPLCONFIGDIR", "TEMP", "TMP", "USERPROFILE"].includes(name)).sort(),
    process.platform === "win32" ? ["SYSTEMROOT", "WINDIR"] : [], "no other value of the backend's environment reaches the program (libuv's additions are given empty)");
  const file = (await readFileRegistry(new FileRunStore(root))).find(item => item.path === "working/résultat.txt");
  assert.deepEqual([file?.origin, file?.execution?.recordPath], ["program_output", executionPaths(op.opId).record]);
  assert.equal(await fs.readFile(path.join(root, "working", "résultat.txt"), "utf8"), "ünïcode ✓\n");
  const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
  assert.deepEqual([record.status, record.exitCode, record.exitMarker?.exitCode], ["completed", 0, 0]);
  if (process.platform === "win32") assert.equal(record.exitMarker?.job, 1, "the program ran in its own job object");
  await gone([record.pid!], "the program");
});

test("a program that ends by itself while a process it started still runs: that process ends with it (the wrapper's job object), none is left running (by PID)", { skip }, async t => {
  const root = await pythonTask(t, { "leave.py": [
    "import subprocess, sys",
    "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])",
    "print('child', child.pid, flush=True)",
  ].join("\n") });
  const op = operation(root, { entrypoint: "working/leave.py" });
  const result = await new PythonTools().execute(op);
  assert.equal(result.outcome, "completed", result.summary);
  const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
  await gone([record.pid!, childPid(result.output)], "the program and the process it left running");
});

test("a non-zero exit and an uncaught exception are failed results with the program's own output; a configuration that does not allow a start starts nothing; none pauses", { skip }, async t => {
  const root = await pythonTask(t, { "raise.py": "raise ValueError('synthetic failure')", "exit3.py": "import sys\nprint('partial')\nsys.exit(3)" });
  const tools = new PythonTools();
  const raised = await tools.execute(operation(root, { entrypoint: "working/raise.py" }));
  assert.equal(raised.outcome, "failed");
  assert.match(raised.summary, /exited with code 1/);
  assert.match(raised.output ?? "", /Traceback[\s\S]*ValueError: synthetic failure/);
  const three = await tools.execute(operation(root, { entrypoint: "working/exit3.py" }));
  assert.equal(three.outcome, "failed");
  assert.match(three.summary, /exited with code 3/);
  assert.match(three.output ?? "", /partial/);
  await new FileRunStore(root).writeJson("service/execution-config.json", { schemaVersion: 1, pythonExecutable: path.join(root, "missing", "python.exe"), workingDirectory: "working", timeoutMs: 60_000, savedAt: null });
  const missing = await tools.execute(operation(root, { entrypoint: "working/raise.py" }));
  assert.match(missing.summary, /^Not started: the configured interpreter .* is not an existing file\. Nothing ran\./);
});

for (const limit of ["time", "output"] as const) {
  test(`the ${limit} limit ends the program's whole process tree (the program and the child it started are gone by PID); the output up to then is returned with the limit named, never a pause`, { skip }, async t => {
    const root = await pythonTask(t, { "tree.py": TREE(limit === "output" ? 5000 : 3) }, limit === "output" ? { outputBytes: 4096 } : {});
    const op = operation(root, { entrypoint: "working/tree.py", ...(limit === "time" ? { timeoutMs: 2500 } : {}) });
    const result = await new PythonTools().execute(op);
    assert.equal(result.outcome, "failed", result.summary);
    assert.deepEqual(result.limits, ["python-output-limit"]);
    assert.match(result.summary, limit === "time" ? /reached its time limit of 2,500 ms/ : /exceeded the output limit of 4,096 bytes/);
    const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
    assert.equal(record.status, limit === "time" ? "timed_out" : "output_limit");
    const child = childPid(await fs.readFile(path.join(root, ...record.stdout.path.split("/")), "utf8"));
    assert.ok(child > 0, "the child's PID was printed");
    await gone([record.pid!, child], `the process tree after the ${limit} limit`);
  });
}

// M11a review, chunk 5 (finding idx 9): the finding's reproduction (8 MiB blocks under the 1 MiB default left 830 MB in stdout.txt)
// and a single very large string. Both writers stop by themselves after 256 MiB and 64 MiB, which bounds what the executor before
// the fix left on disk when run against it.
test("the output limit bounds what is kept on disk with the real interpreter: 8 MiB blocks and one 64 MiB string under the 1 MiB default leave exactly the limit in the files; the record says what the program wrote; the program is gone", { skip }, async t => {
  const root = await pythonTask(t, {
    "blocks.py": "import sys\nfor _ in range(32): sys.stdout.buffer.write(b'x' * (8 * 1024 * 1024))",
    "string.py": "import sys\nsys.stdout.write('y' * (64 * 1024 * 1024))",
  });
  const tools = new PythonTools();
  for (const name of ["blocks.py", "string.py"]) {
    const op = operation(root, { entrypoint: `working/${name}` });
    const result = await tools.execute(op);
    const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
    const onDisk = (await fs.stat(path.join(root, ...record.stdout.path.split("/")))).size + (await fs.stat(path.join(root, ...record.stderr.path.split("/")))).size;
    assert.equal(onDisk, 1_048_576, `${name}: the files hold the output limit, not what the program wrote (${onDisk} bytes on disk)`);
    assert.deepEqual([result.outcome, result.limits, record.status], ["failed", ["python-output-limit"], "output_limit"], result.summary);
    assert.equal(record.stdout.bytes, 1_048_576);
    assert.ok(record.stdout.receivedBytes! > 1_048_576, `${name}: the program wrote ${record.stdout.receivedBytes} bytes`);
    assert.match(result.summary, /only the first 1,048,576 bytes of the two together were kept/);
    await gone([record.pid!], name);
  }
});

// M11a review, chunk 6 (finding idx 10): a real program that writes 1 GiB to its working directory ran to "completed" (0.32 s in
// the finding's reproduction); the disk protection now ends it while it writes. The bound is lowered to 16 MiB here (test seam;
// the default is 1 GiB) so that the test writes little; before the fix the same program wrote the whole 1 GiB.
test("M11a review (chunk 6): a real program that keeps writing to its working directory is ended by the disk protection while it writes (python-output-limit, checked by PID); the file stays, far short of what the program would have written", { skip }, async t => {
  const root = await pythonTask(t, { "fill.py": "import os\nwith open('fill.bin', 'wb') as f:\n    for _ in range(128):\n        f.write(b'z' * (8 * 1024 * 1024)); f.flush()" });
  const op = operation(root, { entrypoint: "working/fill.py" });
  const result = await new PythonTools({ workingLimits: { bytes: 16 * 1024 * 1024 } }).execute(op);
  const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
  const written = await fs.stat(path.join(root, "working", "fill.bin")).then(info => info.size, () => -1);
  t.diagnostic(`fill.bin: ${written} bytes when the run ended (the program would have written 1,073,741,824)`);
  assert.deepEqual([result.outcome, result.limits, record.status], ["failed", ["python-output-limit"], "output_limit"], result.summary);
  assert.match(result.summary, /^The files the program wrote in working\/ and its local directories \([^)]+\) added more than 16,777,216 bytes, what a run may add there \(disk protection\); the program working\/fill\.py was ended/);
  assert.ok(written > 16 * 1024 * 1024 && written < 1024 * 1024 * 1024, `ended while it wrote: ${written} bytes`);
  await gone([record.pid!], "fill.py");
});

// M11a review, chunk 6 (finding idx 12): a real program that only changes a registered file's times (os.utime) made it program
// output; the file now keeps its registration.
test("M11a review (chunk 6): a real program that only changes a model-written file's times leaves its registration as it was", { skip }, async t => {
  const root = await pythonTask(t, { "touch.py": "import os\nos.utime('data.csv')" });
  await fs.writeFile(path.join(root, "working", "data.csv"), "x,y\n1,2\n");
  const store = new FileRunStore(root);
  const { registerFiles } = await import("../../../src/lightweight/provenance.js");
  const [written] = await registerFiles(store, [{ path: "working/data.csv", origin: "model_written", requestedBy: "model", bytes: Buffer.from("x,y\n1,2\n") }], new Date().toISOString());
  await new Promise(resolve => setTimeout(resolve, 50));
  const result = await new PythonTools().execute(operation(root, { entrypoint: "working/touch.py" }));
  assert.equal(result.outcome, "completed", result.summary);
  const inUse = (await readFileRegistry(store)).filter(file => file.path === "working/data.csv" && file.status === "in_use");
  assert.deepEqual(inUse.map(file => [file.fileId, file.origin]), [[written.fileId, "model_written"]], result.summary);
});

// M12a part A (implementation plan M12a item 1; design section 4, risk 7: "V2 python.real.v2.ts 实测一次重跑替换输出"): with the real
// interpreter, a second run of a rewritten script that replaces the first run's output; the first run's bytes stay in its copy with
// the sha256 of its registration, each run kept the script it started from, and the receipts name no absolute path (the record
// holds the real interpreter's path).
test("M12a part A: a real rerun of a rewritten script replaces the first run's output; the first run's bytes stay in its copy (the sha256 of its replaced registration), each run kept the script it started from, the receipts name no absolute path; records, registrations, copies and receipts correspond", { skip }, async t => {
  forgetProgramRuntime();
  const root = await pythonTask(t, { "series.py": "open('result.csv', 'w', newline='\\n').write('n,value\\n1,first\\n')\nprint('first version')" });
  const tools = new PythonTools();
  const first = operation(root, { entrypoint: "working/series.py" });
  assert.equal((await tools.execute(first)).outcome, "completed");
  await fs.writeFile(path.join(root, "working", "series.py"), "open('result.csv', 'w', newline='\\n').write('n,value\\n1,second\\n')\nprint('second version')\n");
  const second = operation(root, { entrypoint: "working/series.py" });
  const result = await tools.execute(second);
  assert.equal(result.outcome, "completed", result.summary);
  const [one, two] = [await readJson<ExecutionRecord>(root, executionPaths(first.opId).record), await readJson<ExecutionRecord>(root, executionPaths(second.opId).record)];
  const kept = one.produced.find(file => file.path === "working/result.csv")!;
  assert.ok(result.summary.includes(`those bytes are kept at ${kept.keptAt}`), result.summary);
  assert.equal(await fs.readFile(path.join(root, ...kept.keptAt!.split("/")), "utf8"), "n,value\n1,first\n");
  assert.equal(await fs.readFile(path.join(root, "working", "result.csv"), "utf8"), "n,value\n1,second\n");
  const replaced = (await readFileRegistry(new FileRunStore(root))).find(file => file.execution?.recordPath === executionPaths(first.opId).record)!;
  assert.deepEqual([replaced.status, replaced.sha256], ["unused", kept.sha256]);
  assert.match(await fs.readFile(path.join(root, ...one.entrypointCopy!.path.split("/")), "utf8"), /print\('first version'\)/);
  assert.match(await fs.readFile(path.join(root, ...two.entrypointCopy!.path.split("/")), "utf8"), /print\('second version'\)/);
  for (const record of [one, two]) {
    const receipt = await fs.readFile(path.join(root, ...record.receipt!.split("/")), "utf8");
    assert.ok(!receipt.toLowerCase().includes(record.interpreter!.path.toLowerCase()) && !receipt.toLowerCase().includes(root.toLowerCase()), receipt);
  }
  const { assertExecutionCorrespondence } = await import("../helpers/taskFixture.js");
  await assertExecutionCorrespondence(root);
});

// M12a part A review (coordinator's finding 5; the quick layer has the size bound, pythonTools.test.ts): a real program that writes one
// file more than a run registers (REGISTER_FILE_LIMIT): that file is not registered and no copy of it is kept; the others are copied.
test("M12a part A review: a real program that writes one file more than a run registers — that file is not registered and has no copy; each file registered has its copy; records, registrations and copies correspond", { skip }, async t => {
  forgetProgramRuntime();
  const { REGISTER_FILE_LIMIT } = await import("../../../src/lightweight/tools/python.js");
  const root = await pythonTask(t, { "many.py": `import os\nos.makedirs('many')\nfor i in range(${REGISTER_FILE_LIMIT + 1}): open(os.path.join('many', 'f%04d.txt' % i), 'w').write('%d\\n' % i)` });
  const op = operation(root, { entrypoint: "working/many.py" });
  const result = await new PythonTools().execute(op);
  assert.equal(result.outcome, "completed", result.summary);
  const record = await readJson<ExecutionRecord>(root, executionPaths(op.opId).record);
  assert.equal(record.produced.length, REGISTER_FILE_LIMIT + 1);
  const beyond = record.produced.filter(file => file.note === `more than ${REGISTER_FILE_LIMIT} files were produced`);
  assert.equal(beyond.length, 1, "one file beyond the number registered per run");
  assert.deepEqual([beyond[0].registered, beyond[0].keptAt, beyond[0].notKept], [false, undefined, undefined]);
  await assert.rejects(fs.stat(path.join(root, ...`${executionPaths(op.opId).outputs}/${beyond[0].path}`.split("/"))), "no copy of it");
  const registered = record.produced.filter(file => file.registered);
  assert.equal(registered.length, REGISTER_FILE_LIMIT);
  assert.ok(registered.every(file => file.keptAt === `${executionPaths(op.opId).outputs}/${file.path}`), "each file registered has its copy");
  const { assertExecutionCorrespondence } = await import("../helpers/taskFixture.js");
  await assertExecutionCorrespondence(root);
});

for (const control of ["pause", "stop"] as const) {
  test(`a ${control} while a real program runs ends its process tree (by PID), the operation is returned as user cancelled and the run waits for the user; no technical pause`, { skip }, async t => {
    forgetProgramRuntime();
    const root = await pythonTask(t, { "tree.py": TREE(2) });
    const provider = new ScriptedProvider((request: ProviderRequest) => ({ finishReason: "stop",
      text: request.requestText.includes("## Tool rounds of this stage") ? structuredAnswer({ body: "Delivered.\n" }) : toolBlock([{ tool: "python", entrypoint: "working/tree.py" }]) }));
    const tools = new PythonTools();
    const engine = await LightweightEngine.open(root, { provider, tools });
    const advancing = engine.advance();
    let stdout = "";
    await waitFor(async () => {
      const [run] = tools.running(root);
      stdout = run ? await fs.readFile(path.join(root, ...run.stdout.path.split("/")), "utf8").catch(() => "") : "";
      return /child \d+/.test(stdout);
    }, 20_000);
    const [run] = tools.running(root);
    if (control === "pause") await engine.pause(); else await engine.stop();
    const result = await advancing;
    assert.deepEqual(result.view.machine, { kind: "waiting_user", reason: control === "pause" ? "user_paused" : "user_stopped" });
    const op = await readJson<ToolOpRecord>(root, toolRoundPaths(provider.requests[0].callId).op(1));
    assert.equal(op.result?.outcome, "cancelled", op.result?.summary);
    assert.match(op.result!.summary, /\(user cancelled\)/);
    await gone([run.pid!, childPid(stdout)], `the process tree after the ${control}`);
    assert.equal((await readJsonLines<RunEvent>(root, "run/events.jsonl")).filter(event => event.kind === "technical_pause").length, 0);
  });
}

test("a backend that dies while a real program runs: the program ends with it or is ended at the restart (checked by PID), and the restarted engine returns the run as execution interrupted with its output so far; it is never started again", { skip }, async t => {
  forgetProgramRuntime();
  const root = await pythonTask(t, { "long.py": TREE(2) });
  const host = spawn(process.execPath, [path.join(SERVER, "node_modules", "tsx", "dist", "cli.mjs"), path.join(SERVER, "tests", "lightweight", "scripts", "m11aProgramHost.ts"), root],
    { cwd: SERVER, stdio: "ignore", windowsHide: true });
  t.after(() => { try { host.kill(); } catch { /* ended */ } });
  await waitFor(async () => fs.access(path.join(root, "host-ready.json")).then(() => true, () => false), 60_000);
  const ready = JSON.parse(await fs.readFile(path.join(root, "host-ready.json"), "utf8")) as { hostPid: number; programPid: number; execId: string; stdout: string };
  const grandchild = childPid(ready.stdout);
  // M11a review fix, batch 2 (a V2 run once left this task's working/long.py behind, 12 s after the program started: its tree still
  // held working/ when the directory was removed): before the directory is removed, also when an assertion below fails, the backend
  // this test started is ended (the launcher, and the backend itself by PID when its command line names the host script), and the
  // program and its child are then checked by PID: they end with the backend within a few seconds (its job object and the wrapper's).
  // One still running after that (its command line checked, so that a reused PID is never touched) is ended and named, and the test
  // fails with it.
  beforeRemoval(root, async () => {
    try { host.kill(); } catch { /* ended */ }
    const named = async (pid: number, needle: string) => pid > 0 && alive(pid) && (await processTable()).processes.some(row => row.pid === pid && row.commandLine.includes(needle));
    if (await named(ready.hostPid, "m11aProgramHost")) await endProcessTree(ready.hostPid);
    const tree = [[ready.programPid, path.basename(root)], [grandchild, "time.sleep(120)"]] as const;
    for (let waited = 0; tree.some(([pid]) => pid > 0 && alive(pid)) && waited < 5_000; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    const left: number[] = [];
    for (const [pid, needle] of tree) if (await named(pid, needle)) left.push(pid);
    for (const pid of left) await endProcessTree(pid);
    if (left.length) throw new Error(`the program's process tree was still running 5 s after the backend was gone, when the task's directory was to be removed: ${left.join(", ")} (ended now)`);
  });
  // The backend dies as in a crash: its process only (not its tree).
  if (process.platform === "win32") execFileSync(path.join(process.env.SYSTEMROOT ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(ready.hostPid), "/F"], { windowsHide: true, stdio: "ignore" });
  else process.kill(ready.hostPid, "SIGKILL");
  await gone([ready.hostPid, host.pid!], "the backend (and the tsx launcher around it)");
  await new Promise(resolve => setTimeout(resolve, 500));
  const programAliveAfterCrash = alive(ready.programPid);
  const provider = new ScriptedProvider((request: ProviderRequest) => ({ finishReason: "stop",
    text: request.requestText.includes("## Tool rounds of this stage") ? structuredAnswer({ body: "Delivered after the restart.\n" }) : toolBlock([{ tool: "python", entrypoint: "working/long.py" }]) }));
  const engine = await restart(root, { provider, tools: new PythonTools() });
  const done = await engine.advance();
  assert.ok(done.view.position?.delivered.includes("reference_intake"), JSON.stringify(done.view.machine));
  const op = await readJson<ToolOpRecord>(root, toolRoundPaths(JSON.parse(await fs.readFile(path.join(root, "run", "rounds.json"), "utf8")).byStage.reference_intake.answers[0].callId).op(1));
  assert.equal(op.result?.outcome, "interrupted", op.result?.summary);
  assert.match(op.result!.summary, /^Execution interrupted: the engine stopped/);
  assert.match(provider.requests.at(-1)!.requestText, /child \d+/, "the output so far goes back to the model");
  await gone([ready.programPid, grandchild], "the program's tree after the restart");
  const record = await readJson<ExecutionRecord>(root, executionPaths(ready.execId).record);
  assert.equal(record.status, "interrupted");
  // What ended the program is reported (the backend's job object, or the restart's reconcile, which names it). On Windows the
  // backend's job object ends the program with the backend, so this branch is not taken there (M11a review, chunk 7, finding
  // idx 31): the reconcile of a program still alive under its recorded process id is checked with real processes in the next test.
  t.diagnostic(`program alive right after the backend died: ${programAliveAfterCrash}; reconcile notes: ${record.notes.join(" | ")}`);
  if (programAliveAfterCrash) assert.match(op.result!.summary, /its process tree was ended/);
});

// M11a review, chunk 7 (finding idx 31): the reconcile of a run a stopped engine left, with real processes. Before, the real
// processNaming (Win32_Process through PowerShell, the command line base64-encoded as UTF-8, slashes and case normalized; /proc
// elsewhere) was only reached for a process already gone, and the branches "named: end its process tree" and "other: never
// touch it" ran only over the fake processes of the quick layer. Here a real program (and a child it started) is alive under
// the recorded process id with the run's exit.json path in its command line (the task lies in a directory whose name has
// non-ASCII characters and spaces), and another real process holds the process id recorded for a second run.
test("M11a review (chunk 7): reconcile with real processes — a program still alive under its recorded process id, named by its command line (non-ASCII and spaces in the path; slashes and case on Windows), has its process tree ended; a process id now used by another process is not touched", { skip }, async t => {
  const tasksRoot = path.join(await tempDirectory(t), "研究 任务 α");
  await fs.mkdir(tasksRoot);
  const root = await LightweightEngine.createTask(tasksRoot, { researchNote: "Synthetic research note for the reconcile test.\n" });
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "sleep.py"), "import time\ntime.sleep(120)\n");
  const store = new FileRunStore(root);
  const leftRunning = async (op: ReturnType<typeof operation>, pid: number) => {
    const paths = executionPaths(op.opId);
    await store.writeJson(paths.inventory, { schemaVersion: 1, complete: true, entries: [] });
    await store.writeText(paths.stdout, "started\n");
    await store.writeText(paths.stderr, "");
    const at = new Date().toISOString();
    const record: ExecutionRecord = {
      schemaVersion: 1, execId: op.opId, tool: "python", requestedBy: "model", operation: { opId: op.opId, callId: op.callId, stageId: op.stageId }, entrypoint: "working/sleep.py", args: [],
      interpreter: { path: PYTHON!, source: "configured" }, workingDirectory: "working", command: { flags: [], wrapper: "runpy", wrapperSha256: "x", shell: false },
      environment: { inherited: [], set: [], blanked: [], localDirectories: paths.env }, limits: { timeoutMs: 60_000, requestedTimeoutMs: null, configuredTimeoutMs: 60_000, outputBytes: 1_048_576 },
      status: "running", registeredAt: at, launchedAt: at, deadlineAt: new Date(Date.now() + 60_000).toISOString(), extensions: [], pid, endedAt: null,
      exitCode: null, exitSignal: null, exitMarker: null, stdout: { path: paths.stdout, bytes: null }, stderr: { path: paths.stderr, bytes: null }, inventoryPath: paths.inventory, produced: [], summary: "", notes: [],
    };
    await store.writeJson(paths.record, record);
    return path.join(root, ...paths.marker.split("/"));
  };
  const namedOp = operation(root, { entrypoint: "working/sleep.py" });
  const otherOp = operation(root, { entrypoint: "working/sleep.py" });
  const needle = path.join(root, ...executionPaths(namedOp.opId).marker.split("/"));
  const childFile = path.join(await tempDirectory(t), "child.pid");
  // The program as a stopped engine left it: its command line names the run's exit.json; it started a child and sleeps.
  const program = spawn(PYTHON!, ["-c", "import subprocess, sys, time\nchild = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(120)'])\nopen(sys.argv[2], 'w').write(str(child.pid))\ntime.sleep(120)", needle, childFile],
    { stdio: "ignore", windowsHide: true });
  // Another process that now holds the process id recorded for the second run.
  const stranger = spawn(PYTHON!, ["-c", "import time; time.sleep(120)"], { stdio: "ignore", windowsHide: true });
  // Whatever this test started and is still running when its directory is to be removed is ended (by its own handle, or for the
  // program's child by its process id with its command line checked, so that a reused process id is never touched).
  beforeRemoval(root, async () => {
    for (const started of [program, stranger]) if (started.pid && started.exitCode === null && started.signalCode === null) await endProcessTree(started.pid);
    const left = Number(await fs.readFile(childFile, "utf8").catch(() => "0"));
    if (left > 0 && alive(left) && (await processTable()).processes.some(row => row.pid === left && row.commandLine.includes("time.sleep(120)"))) await endProcessTree(left);
  });
  await waitFor(async () => fs.readFile(childFile, "utf8").then(text => Number(text) > 0, () => false), 20_000);
  const child = Number(await fs.readFile(childFile, "utf8"));
  assert.ok(alive(child) && alive(program.pid!) && alive(stranger.pid!), "the program, its child and the other process run");
  assert.equal(await leftRunning(namedOp, program.pid!), needle);
  await leftRunning(otherOp, stranger.pid!);

  // processNaming itself, through the operating system.
  const began = Date.now();
  assert.equal(await processNaming(program.pid!, needle), "named", "the program's command line names the run's exit.json");
  const checkMs = Date.now() - began;
  assert.equal(await processNaming(stranger.pid!, needle), "other", "another process's command line does not");
  assert.equal(await processNaming(program.pid!, path.join(root, ...executionPaths(otherOp.opId).marker.split("/"))), "other", "another run's exit.json is not named");
  if (process.platform === "win32") assert.equal(await processNaming(program.pid!, needle.replaceAll("\\", "/").toUpperCase()), "named", "slashes and case do not matter on Windows");

  // The reconcile: the named program's whole tree is ended; the other process is never touched.
  const tools = new PythonTools();
  const named = await tools.reconcile(namedOp);
  assert.equal(named?.outcome, "interrupted", named?.summary);
  assert.match(named!.summary, new RegExp(String.raw`Its program was still running under process id ${program.pid} after the restart; its process tree was ended\.`));
  await gone([program.pid!, child], "the named program and its child after the reconcile");
  const afterEnd = await processNaming(program.pid!, needle);
  assert.notEqual(afterEnd, "named", "an ended program is not named any more");
  const other = await tools.reconcile(otherOp);
  assert.equal(other?.outcome, "interrupted", other?.summary);
  assert.match(other!.summary, new RegExp(String.raw`Process id ${stranger.pid} is now used by another process; it was not touched\.`));
  assert.doesNotMatch(other!.summary, /its process tree was ended/);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.ok(alive(stranger.pid!) && stranger.exitCode === null, "the other process still runs");
  const records = await Promise.all([namedOp, otherOp].map(op => readJson<ExecutionRecord>(root, executionPaths(op.opId).record)));
  assert.deepEqual(records.map(record => [record.status, Boolean(record.reconciledAt)]), [["interrupted", true], ["interrupted", true]]);
  t.diagnostic(`processNaming took ${checkMs} ms for a live process; after the end it says ${afterEnd}`);
  await endProcessTree(stranger.pid!);
  await gone([stranger.pid!], "the other process, ended by the test");
});

test("the user's cancel (a pause signal) before the program starts: user cancelled, nothing starts", { skip }, async t => {
  const root = await pythonTask(t, { "main.py": "print('never')" });
  const controller = new AbortController();
  controller.abort(userControlAbort("pause"));
  const result: ToolResult = await new PythonTools().execute(operation(root, { entrypoint: "working/main.py" }, controller.signal));
  assert.equal(result.outcome, "cancelled");
  assert.match(result.summary, /the user paused the run before the program started \(user cancelled\)/);
});

test("F1: a save of the execution configuration lists the real interpreter's installed packages (LightweightService, the default probe) as a program of the task finds them with importlib.metadata, sorted by canonical name, well within the time bound; the note names them without the installers, with the interpreter's version and no absolute path", { skip }, async t => {
  const appData = await tempDirectory(t);
  const programs = new PythonTools({ detectPython: async () => null });
  const service = new LightweightService({ appDataRoot: appData, tools: new CompositeTools([programs]), programs, detectPython: async () => null, serviceLog: () => undefined });
  t.after(() => service.dispose());
  await service.start();
  const created = await service.create({});
  assert.ok(created.ok, JSON.stringify(created));
  const taskId = (created.value as { task: { taskId: string } }).task.taskId;
  const root = path.join(appData, "lightweight", "tasks", taskId);
  const started = Date.now();
  assert.ok((await service.saveExecutionConfig(taskId, { pythonExecutable: PYTHON })).ok);
  const elapsed = Date.now() - started;
  const record = await readJson<PythonEnvironmentRecord>(root, PYTHON_ENVIRONMENT_PATH);
  assert.deepEqual([record.failure, record.source, record.leftOut], [null, "configured", 0], JSON.stringify(record).slice(0, 400));
  assert.ok(elapsed < ENVIRONMENT_PROBE_LIMITS.timeoutMs, `${elapsed} ms`);
  const version = execFileSync(PYTHON!, ["-I", "-c", "import sys; print(sys.version.split()[0])"], { encoding: "utf8", windowsHide: true, timeout: 30_000 }).trim();
  assert.equal(record.python, version);
  const names = record.packages.map(item => canonicalPackageName(item.name));
  assert.deepEqual(names, [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), "code-unit order of the canonical names");
  // What a program of the task finds (the program environment, its local directories set): the same distributions, the first of each name.
  await fs.mkdir(path.join(root, "working"), { recursive: true });
  await fs.writeFile(path.join(root, "working", "installed.py"), [
    "import importlib.metadata as m, json, re",
    "seen = {}",
    "for d in m.distributions():",
    "    try: n = (d.metadata['Name'] or '').strip(); v = (d.version or '').strip()",
    "    except Exception: continue",
    "    if n: seen.setdefault(re.sub(r'[-_.]+', '-', n).lower(), [n, v])",
    "print(json.dumps([seen[k] for k in sorted(seen)]))",
  ].join("\n"));
  const ran = await programs.execute(operation(root, { entrypoint: "working/installed.py" }));
  assert.equal(ran.outcome, "completed", ran.summary);
  const found = JSON.parse(/^\[.*\]$/m.exec(ran.output ?? "")![0]) as [string, string][];
  assert.deepEqual(record.packages.map(item => [item.name, item.version]), found);
  const note = (await programs.capabilityNotes(root)).python!;
  assert.ok(note.startsWith("the configured interpreter; working directory working/; program time limit 3,600,000 ms;"), note.slice(0, 200));
  assert.ok(note.includes(`Installed in the interpreter (Python ${version}) when the execution configuration was saved: `), note.slice(0, 600));
  for (const installer of PACKAGE_INSTALLERS) assert.doesNotMatch(note, new RegExp(`[:,] ${installer} [^ ,;]+[,;]`, "i"), installer);
  assert.doesNotMatch(note, /[A-Za-z]:[\\/]|\d{4}-\d\d-\d\dT/, "no absolute path, no timestamp");
  t.diagnostic(`${record.packages.length} distributions listed; the save took ${elapsed} ms with the listing; the note has ${note.length} characters`);
});

test("F1: a new virtual environment made --without-pip holds nothing but the standard library, and the note says so", { skip }, async t => {
  const directory = path.join(await tempDirectory(t), "venv");
  try { execFileSync(PYTHON!, ["-m", "venv", "--without-pip", directory], { windowsHide: true, timeout: 120_000, stdio: "ignore" }); }
  catch (error) { t.skip(`no virtual environment could be made with ${PYTHON}: ${(error as Error).message}`); return; }
  const interpreter = process.platform === "win32" ? path.join(directory, "Scripts", "python.exe") : path.join(directory, "bin", "python");
  const root = await pythonTask(t, {}, { pythonExecutable: interpreter });
  const programs = new PythonTools();
  const record = await programs.recordEnvironment(root);
  assert.deepEqual([record?.failure, record?.packages, record?.leftOut], [null, [], 0], JSON.stringify(record));
  assert.match((await programs.capabilityNotes(root)).python!, / Installed in the interpreter \(Python [^)]+\) when the execution configuration was saved: no packages besides the standard library\. Package installers \(pip, setuptools, wheel\) are not listed: there is no automatic installation, and a program must not install packages\.$/);
});
