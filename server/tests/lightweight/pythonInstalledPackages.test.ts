// F1 of flow 1.5.0 (M287 part B; owner-approved scope of 2026-10-29): the python tool's per-task note ("In this task: ...") names the
// distributions installed in the interpreter a program runs with. They are listed once, when the execution configuration is saved
// (LightweightService.saveExecutionConfig calls PythonTools.recordEnvironment after the save, outside the task's exclusive section), with
// "<interpreter> -I -B -X utf8 -c <probe>" in the program environment without its local directories, and kept in
// service/python-environment.json; capabilityNotes only reads that file and never starts an interpreter (the blind qualification,
// codexStageBinding.mjs, recomputes the note with seams that throw on any start and must get the same text). Here with fake listings
// (helpers/fakePrograms.ts) and a fake process for the probe itself; the real interpreter is in the V2 layer (v2/python.real.v2.ts).
// The module is imported as a namespace so that, run against the sources before F1, each test fails by itself (AGENTS.md 7.3).
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { LightweightService } from "../../src/lightweight/service/service.js";
import * as python from "../../src/lightweight/tools/python.js";
import { CompositeTools } from "../../src/lightweight/tools/composite.js";
import { FakePrograms } from "./helpers/fakePrograms.js";
import { deferred, waitFor } from "./helpers/scriptedProvider.js";
import { newTask, readJson, tempDirectory } from "./helpers/taskFixture.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- the namespace is read loosely so that the old sources load */
const py = python as any;
const ENVIRONMENT = "service/python-environment.json";
const FIRST = "working directory working/; program time limit 3,600,000 ms; output limit 1,048,576 bytes (standard output and standard error together).";
const NO_INSTALL = "there is no automatic installation, and a program must not install packages";
const listing = (packages: unknown[], extra: Record<string, unknown> = {}) => ({ exitCode: 0, stdout: `${JSON.stringify({ python: "3.12.4", packages, skipped: 0, ...extra })}\n`, stderr: "", failure: null });

async function interpreterFile(t: TestContext, name = "python.exe"): Promise<string> {
  const file = path.join(await tempDirectory(t), "env", "Scripts", name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, "");
  return file;
}
const writeConfig = (root: string, pythonExecutable: string | null) => fs.mkdir(path.join(root, "service"), { recursive: true })
  .then(() => fs.writeFile(path.join(root, "service", "execution-config.json"), JSON.stringify({ schemaVersion: 1, pythonExecutable, workingDirectory: "working", timeoutMs: 3_600_000, savedAt: null })));

test("F1: the listing is kept sorted by canonical name in code-unit order (not the locale's), the first of each canonical name kept; names and versions are checked, the others counted with the entries the probe skipped; the note lists them without pip, setuptools and wheel, says once that installers are left out and that a program must not install packages, and carries no timestamp or absolute path", async t => {
  const { root } = await newTask(t);
  const interpreter = await interpreterFile(t);
  await writeConfig(root, interpreter);
  const programs = new FakePrograms();
  programs.listing = () => listing([["Zeta", "1.0"], ["alpha_pkg", "2.0"], ["Alpha-Pkg", "9.9"], ["pip", "24.0"], ["setuptools", "70.0"], ["wheel", "0.43"],
    ["bad name", "1.0"], ["ok", "not a version"], ["Beta", "1.0rc1"], ["_x", "1"], ["a0", "1"], ["A.B", "1"], [7, "1"]], { skipped: 2 });
  const tools = programs.tools();
  const record = (await tools.recordEnvironment(root))!;
  assert.deepEqual(programs.probes, [path.resolve(interpreter)], "probed once, the configured interpreter");
  const stored = await readJson<any>(root, ENVIRONMENT);
  assert.deepEqual(stored, record);
  assert.deepEqual([stored.schemaVersion, stored.interpreter, stored.source, stored.python, stored.leftOut, stored.failure], [1, path.resolve(interpreter), "configured", "3.12.4", 6, null]);
  assert.match(stored.probedAt, /^\d{4}-\d\d-\d\dT/);
  assert.match(stored.probeSha256, /^[0-9a-f]{64}$/);
  assert.equal(stored.probeSha256, py.environmentProbeSha256());
  assert.deepEqual(stored.packages.map((item: any) => `${item.name} ${item.version}`),
    ["A.B 1", "a0 1", "alpha_pkg 2.0", "Beta 1.0rc1", "pip 24.0", "setuptools 70.0", "wheel 0.43", "Zeta 1.0"], "A.B (a-b) before a0: code units, not the locale");
  const notes = await tools.capabilityNotes(root);
  assert.equal(notes.python, `the configured interpreter; ${FIRST} Installed in the interpreter (Python 3.12.4) when the execution configuration was saved: `
    + `5 packages (name version): A.B 1, a0 1, alpha_pkg 2.0, Beta 1.0rc1, Zeta 1.0; and the standard library. 6 installed entries without a readable name and version are not listed. `
    + `Package installers (pip, setuptools, wheel) are not listed: ${NO_INSTALL}.`);
  assert.doesNotMatch(notes.python!, /\d{4}-\d\d-\d\dT|[A-Za-z]:[\\/]|\\\\|probedAt/, "no timestamp or absolute path");
  assert.equal(programs.spawnCount, 0, "the listing is not a program run");
});

test("F1: the note is bounded at 150 entries and 4000 characters with \"and N more\", counting every package shown or not; an empty listing says only the standard library", async t => {
  const { root } = await newTask(t);
  const interpreter = await interpreterFile(t);
  await writeConfig(root, interpreter);
  const programs = new FakePrograms();
  const tools = programs.tools();
  programs.listing = () => listing(Array.from({ length: 200 }, (_, index) => [`p${String(index).padStart(3, "0")}`, "1.0"]));
  await tools.recordEnvironment(root);
  let note = (await tools.capabilityNotes(root)).python!;
  assert.ok(note.includes("200 packages (name version): p000 1.0, p001 1.0,"), note.slice(0, 400));
  assert.ok(note.includes("p149 1.0, and 50 more; and the standard library."), "150 entries shown");
  assert.ok(!note.includes("p150 1.0"));
  assert.deepEqual([py.ENVIRONMENT_PROBE_LIMITS.noteEntries, py.ENVIRONMENT_PROBE_LIMITS.noteCharacters], [150, 4000]);
  // Long names: the 4000 characters bound the list first.
  programs.listing = () => listing(Array.from({ length: 60 }, (_, index) => [`n${String(index).padStart(2, "0")}${"x".repeat(96)}`, "1.0"]));
  await tools.recordEnvironment(root);
  note = (await tools.capabilityNotes(root)).python!;
  const list = /\(name version\): (.*), and (\d+) more; and the standard library\./.exec(note);
  assert.ok(list, note.slice(0, 300));
  assert.ok(list[1].length <= 4000 && list[1].split(", ").length + Number(list[2]) === 60, `${list[1].length} characters, ${list[2]} more`);
  assert.ok(list[1].length > 4000 - 110, "filled up to the bound");
  programs.listing = () => listing([["pip", "24.0"]]);
  await tools.recordEnvironment(root);
  assert.equal((await tools.capabilityNotes(root)).python, `the configured interpreter; ${FIRST} Installed in the interpreter (Python 3.12.4) when the execution configuration was saved: `
    + `no packages besides the standard library. Package installers (pip, setuptools, wheel) are not listed: ${NO_INSTALL}.`);
});

test("F1: a listing that failed is recorded as failed, without absolute paths, and the note says so and that a program can list the packages with importlib.metadata; a missing record, another interpreter's, an older probe's or an unreadable one is \"not recorded\"; no interpreter, no package sentence", async t => {
  const { root } = await newTask(t);
  const interpreter = await interpreterFile(t);
  await writeConfig(root, interpreter);
  const programs = new FakePrograms();
  const tools = programs.tools();
  const failed = (reason: string) => `the configured interpreter; ${FIRST} The packages installed in the interpreter could not be listed when the execution configuration was saved (${reason}); `
    + "a program can list them with importlib.metadata. There is no automatic installation, and a program must not install packages.";
  const notRecorded = `the configured interpreter; ${FIRST} The packages installed in the interpreter are not recorded for this task; a program can list them with importlib.metadata. `
    + "There is no automatic installation, and a program must not install packages.";
  assert.equal((await tools.capabilityNotes(root)).python, notRecorded, "nothing recorded yet");
  const cases: [unknown, string][] = [
    [{ exitCode: null, stdout: "", stderr: "", failure: "the interpreter could not be started (spawn EFTYPE)" }, "the interpreter could not be started (spawn EFTYPE)"],
    [{ exitCode: 1, stdout: "", stderr: `Traceback\n  File "${path.join(root, "service", "x.py")}"\nImportError: ${interpreter} is broken\n`, failure: null },
      "it ended with exit code 1: ImportError: <the interpreter> is broken"],
    [{ exitCode: 0, stdout: "hello\n", stderr: "", failure: null }, "its output was not the list of installed packages"],
    [{ exitCode: 0, stdout: `${JSON.stringify({ python: "3.12.4", packages: "none", skipped: 0 })}\n`, stderr: "", failure: null }, "its output was not the list of installed packages"],
  ];
  for (const [output, reason] of cases) {
    programs.listing = () => output as any;
    await tools.recordEnvironment(root);
    const stored = await readJson<any>(root, ENVIRONMENT);
    assert.deepEqual([stored.failure, stored.packages, stored.python], [reason, [], null]);
    assert.equal((await tools.capabilityNotes(root)).python, failed(reason));
  }
  // Recorded for this interpreter: listed. Then each mismatch is "not recorded".
  programs.listing = () => listing([["numpy", "2.0.1"]]);
  const good = (await tools.recordEnvironment(root))!;
  assert.match((await tools.capabilityNotes(root)).python!, /1 package \(name version\): numpy 2\.0\.1; and the standard library\./);
  const write = (value: unknown) => fs.writeFile(path.join(root, "service", "python-environment.json"), typeof value === "string" ? value : JSON.stringify(value));
  if (process.platform === "win32") {
    await write({ ...good, interpreter: good.interpreter.toUpperCase() });
    assert.match((await tools.capabilityNotes(root)).python!, /numpy 2\.0\.1/, "the same path in another case on Windows");
  }
  for (const changed of [{ ...good, interpreter: path.join(path.dirname(good.interpreter), "other", "python.exe") }, { ...good, probeSha256: "0".repeat(64) }, { ...good, schemaVersion: 2 },
    { ...good, packages: [{ name: "bad name", version: "1" }] }, { ...good, leftOut: -1 }, "{ not json"]) {
    await write(changed);
    assert.equal((await tools.capabilityNotes(root)).python, notRecorded, JSON.stringify(changed).slice(0, 120));
  }
  // No interpreter at all: the first sentence only.
  const none = new FakePrograms().tools({ detectPython: async () => null });
  await writeConfig(root, null);
  assert.equal((await none.capabilityNotes(root)).python, `no interpreter (none is configured or detected; a run is not started); ${FIRST}`);
});

test("F1: a detected interpreter (none configured) is listed at the save too and matched by its path; another detection later is \"not recorded\"", async t => {
  const { root } = await newTask(t);
  const detected = await interpreterFile(t);
  await writeConfig(root, null);
  let current: string | null = detected;
  const programs = new FakePrograms();
  const tools = programs.tools({ detectPython: async () => current });
  programs.listing = () => listing([["mpmath", "1.3.0"]]);
  const record = (await tools.recordEnvironment(root))!;
  assert.deepEqual([record.interpreter, record.source], [path.resolve(detected), "detected"]);
  assert.equal((await tools.capabilityNotes(root)).python, `the interpreter detected in the settings (none is configured for this task); ${FIRST} Installed in the interpreter (Python 3.12.4) when the execution configuration was saved: `
    + `1 package (name version): mpmath 1.3.0; and the standard library. Package installers (pip, setuptools, wheel) are not listed: ${NO_INSTALL}.`);
  current = await interpreterFile(t);
  assert.match((await tools.capabilityNotes(root)).python!, /are not recorded for this task/);
  // An interpreter that is not an existing file is recorded as such (nothing is started).
  await writeConfig(root, path.join(path.dirname(detected), "gone", "python.exe"));
  const missing = (await tools.recordEnvironment(root))!;
  assert.equal(missing.failure, "the configured interpreter is not an existing file");
  assert.equal(programs.probes.length, 1, "no listing of a missing file");
});

test("F1: capabilityNotes never starts an interpreter — recomputed as the blind qualification does (detectPython, spawnProcess and probeEnvironment all throw), the note is the engine's, byte for byte, and nothing is started or listed by any number of notes", async t => {
  const { root } = await newTask(t);
  const interpreter = await interpreterFile(t);
  await writeConfig(root, interpreter);
  const programs = new FakePrograms();
  programs.listing = () => listing([["numpy", "2.0.1"], ["scipy", "1.14.0"], ["pip", "24.0"]]);
  const engineTools = programs.tools();
  await engineTools.recordEnvironment(root);
  const engineNote = await engineTools.capabilityNotes(root);
  for (let index = 0; index < 5; index++) assert.deepEqual(await engineTools.capabilityNotes(root), engineNote);
  assert.deepEqual([programs.spawnCount, programs.probes.length], [0, 1]);
  const started: string[] = [];
  const qualification = new python.PythonTools({
    detectPython: async () => { started.push("detect"); throw new Error("Implicit interpreter detection is not allowed in qualification."); },
    spawnProcess: () => { started.push("spawn"); throw new Error("Qualification never starts an interpreter."); },
    probeEnvironment: async () => { started.push("probe"); throw new Error("Qualification never lists an interpreter."); },
  } as any);
  assert.deepEqual(await qualification.capabilityNotes(root), engineNote);
  assert.deepEqual(started, []);
  assert.match(engineNote.python!, /numpy 2\.0\.1, scipy 1\.14\.0; and the standard library/);
});

test("F1: the probe is \"<interpreter> -I -B -X utf8 -c <probe>\" (importlib.metadata, no -S, no -u) in the program environment without its local directories, shell false; its output is bounded at 256 KiB and its time at 20 s, either ending its process tree; a start that throws is a failure, not an exception", async t => {
  const directory = await tempDirectory(t);
  class Child extends EventEmitter { readonly stdout = new PassThrough(); readonly stderr = new PassThrough(); constructor(readonly pid: number) { super(); } kill() { return true; } unref() { /* nothing */ } }
  const calls: { command: string; args: readonly string[]; options: any }[] = [];
  const terminated: number[] = [];
  let behaviour: (child: Child) => void = () => undefined;
  const seams = {
    spawnProcess: (command: string, args: readonly string[], options: any) => { calls.push({ command, args, options }); const child = new Child(5_000_000 + calls.length); setImmediate(() => { child.emit("spawn"); behaviour(child); }); return child as any; },
    terminateTree: async (pid: number) => { terminated.push(pid); },
  };
  assert.deepEqual(py.ENVIRONMENT_PROBE_FLAGS, ["-I", "-B", "-X", "utf8"]);
  assert.match(py.ENVIRONMENT_PROBE, /importlib\.metadata/);
  assert.deepEqual([py.ENVIRONMENT_PROBE_LIMITS.timeoutMs, py.ENVIRONMENT_PROBE_LIMITS.stdoutBytes], [20_000, 256 * 1024]);
  const json = `${JSON.stringify({ python: "3.12.4", packages: [["numpy", "2.0.1"]], skipped: 0 })}\n`;
  behaviour = child => { child.stdout.end(json); child.stderr.end(); setImmediate(() => child.emit("close", 0, null)); };
  const ok = await py.probeInterpreterEnvironment("C:\\py\\python.exe", directory, seams);
  assert.deepEqual(ok, { exitCode: 0, stdout: json, stderr: "", failure: null });
  const [call] = calls;
  assert.deepEqual([call.command, call.args], ["C:\\py\\python.exe", ["-I", "-B", "-X", "utf8", "-c", py.ENVIRONMENT_PROBE]]);
  assert.deepEqual([call.options.cwd, call.options.shell, call.options.windowsHide], [directory, false, true]);
  const expected: Record<string, string | undefined> = { MPLBACKEND: "Agg" };
  if (process.platform === "win32") for (const name of python.BLANKED_ON_WINDOWS) expected[name] = "";
  for (const name of python.INHERITED_ENVIRONMENT) if (process.env[name] !== undefined) expected[name] = process.env[name];
  assert.deepEqual(call.options.env, expected, "no local directory variable, nothing else from the backend");
  // Output over 256 KiB: the process tree is ended.
  behaviour = child => { child.stdout.write("x".repeat(200 * 1024)); child.stdout.write("x".repeat(100 * 1024)); };
  const terminateAndClose = { ...seams, terminateTree: async (pid: number) => { terminated.push(pid); } };
  const big = py.probeInterpreterEnvironment("C:\\py\\python.exe", directory, { ...terminateAndClose, endWaitMs: 50 });
  const bigResult = await big;
  assert.equal(bigResult.failure, "its output exceeded 262,144 bytes, and its process tree was ended");
  assert.ok(Buffer.byteLength(bigResult.stdout) <= 256 * 1024);
  assert.deepEqual(terminated, [5_000_002]);
  // Over its time limit: the process tree is ended.
  behaviour = () => undefined;
  const slow = await py.probeInterpreterEnvironment("C:\\py\\python.exe", directory, { ...seams, timeoutMs: 30, endWaitMs: 50 });
  assert.equal(slow.failure, "it did not end within 0.03 s, and its process tree was ended");
  assert.deepEqual(terminated, [5_000_002, 5_000_003]);
  // A long standard error: its last 4 KiB are kept (a traceback ends with its reason).
  behaviour = child => { child.stdout.end(); child.stderr.write(`${"Traceback line\n".repeat(700)}`); child.stderr.end("ValueError: the reason\n"); setImmediate(() => child.emit("close", 1, null)); };
  const failed = await py.probeInterpreterEnvironment("C:\\py\\python.exe", directory, seams);
  assert.equal(failed.exitCode, 1);
  assert.ok(Buffer.byteLength(failed.stderr) <= 4096 && failed.stderr.endsWith("ValueError: the reason\n"), failed.stderr.slice(-80));
  // A start that throws (an empty file, say: spawn EFTYPE).
  const thrown = await py.probeInterpreterEnvironment("C:\\py\\python.exe", directory, { spawnProcess: () => { throw new Error("spawn EFTYPE"); } });
  assert.deepEqual(thrown, { exitCode: null, stdout: "", stderr: "", failure: "the interpreter could not be started (spawn EFTYPE)" });
});

test("F1: LightweightService.saveExecutionConfig lists the packages after each successful save (none for a rejected one), outside the task's exclusive section; a listing whose interpreter the configuration no longer names is not written; a record that cannot be written is reported and the save still answers", async t => {
  const appData = await tempDirectory(t);
  const programs = new FakePrograms();
  const reports: string[] = [];
  const failWrite = { on: false };
  const tools = programs.tools({ store: { beforeWrite: relative => { if (failWrite.on && relative === ENVIRONMENT) throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } } });
  const service = new LightweightService({ appDataRoot: appData, tools: new CompositeTools([tools]), programs: tools, detectPython: async () => null, serviceLog: line => reports.push(line) });
  t.after(() => service.dispose());
  await service.start();
  const created = await service.create({});
  assert.ok(created.ok);
  const taskId = (created.value as any).task.taskId as string;
  const root = path.join(appData, "lightweight", "tasks", taskId);
  const first = await interpreterFile(t), second = await interpreterFile(t, "python3.exe");
  programs.listing = interpreter => listing([[interpreter === path.resolve(first) ? "first_pkg" : "second_pkg", "1.0"]]);

  const saved = await service.saveExecutionConfig(taskId, { pythonExecutable: first });
  assert.ok(saved.ok, JSON.stringify(saved));
  assert.deepEqual(Object.keys(saved.value as object).sort(), Object.keys((await service.executionConfig(taskId)) as object).sort(), "the answer is the configuration, as before");
  assert.deepEqual(programs.probes, [path.resolve(first)]);
  assert.equal((await readJson<any>(root, ENVIRONMENT)).packages[0].name, "first_pkg");
  const rejected = await service.saveExecutionConfig(taskId, { timeoutMs: 5 });
  assert.equal(rejected.ok, false);
  assert.equal(programs.probes.length, 1, "a rejected save lists nothing");

  // While the first interpreter's listing is pending, the task's exclusive section is free: a save of the second interpreter completes, and
  // the pending listing, whose interpreter the configuration no longer names, is not written.
  const pending = deferred<unknown>();
  programs.listing = interpreter => (interpreter === path.resolve(first) ? pending.promise as any : listing([["second_pkg", "2.0"]]));
  const slow = service.saveExecutionConfig(taskId, { pythonExecutable: first });
  await waitFor(() => programs.probes.length === 2);
  const fast = await service.saveExecutionConfig(taskId, { pythonExecutable: second });
  assert.ok(fast.ok);
  assert.deepEqual(programs.probes.slice(2), [path.resolve(second)]);
  pending.resolve(listing([["first_pkg", "3.0"]]));
  assert.ok((await slow).ok);
  const stored = await readJson<any>(root, ENVIRONMENT);
  assert.deepEqual([stored.interpreter, stored.packages], [path.resolve(second), [{ name: "second_pkg", version: "2.0" }]]);
  assert.match((await tools.capabilityNotes(root)).python!, /second_pkg 2\.0/);

  // A record that cannot be written: the save answers as saved; the failure is reported (task activity) and the note says "not recorded"
  // only if the configuration now names another interpreter than the record on disk.
  failWrite.on = true;
  const unwritten = await service.saveExecutionConfig(taskId, { pythonExecutable: first });
  assert.ok(unwritten.ok, JSON.stringify(unwritten));
  const activity = await fs.readFile(path.join(root, "run", "activity.jsonl"), "utf8");
  assert.match(activity, /service_error[^\n]*installed packages/);
  assert.match((await tools.capabilityNotes(root)).python!, /are not recorded for this task/);
  assert.equal(programs.spawnCount, 0);
});
